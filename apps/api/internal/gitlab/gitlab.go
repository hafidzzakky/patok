// Package gitlab keeps each signed-in user's GitLab OAuth token (encrypted at rest) and uses it
// to search GitLab users and project branches as that user, so results follow their own access.
package gitlab

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"
)

// ErrNoToken means the user has no usable GitLab token (dev mode, or signed in before Patok
// asked for API access); they need to sign in with GitLab again.
var ErrNoToken = errors.New("gitlab: no token for user")

type User struct {
	Username  string `json:"username"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
}

type Client struct {
	baseURL string
	oauth   *oauth2.Config
	db      *pgxpool.Pool
	aead    cipher.AEAD
}

// New returns a client; oauth may be nil (dev mode), in which case every lookup returns ErrNoToken.
func New(baseURL string, oauth *oauth2.Config, db *pgxpool.Pool, secret string) (*Client, error) {
	key := sha256.Sum256([]byte("patok/gitlab-token/" + secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Client{baseURL: strings.TrimRight(baseURL, "/"), oauth: oauth, db: db, aead: aead}, nil
}

// ---------------------------------------------------------------- token store

func (c *Client) SaveToken(ctx context.Context, username string, tok *oauth2.Token) error {
	raw, err := json.Marshal(tok)
	if err != nil {
		return err
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	sealed := c.aead.Seal(nonce, nonce, raw, []byte(strings.ToLower(username)))
	_, err = c.db.Exec(ctx, `
		INSERT INTO gitlab_tokens (username, sealed, updated_at) VALUES (lower($1), $2, now())
		ON CONFLICT (username) DO UPDATE SET sealed = EXCLUDED.sealed, updated_at = now()`, username, sealed)
	return err
}

func (c *Client) loadToken(ctx context.Context, username string) (*oauth2.Token, error) {
	var sealed []byte
	err := c.db.QueryRow(ctx, `SELECT sealed FROM gitlab_tokens WHERE username = lower($1)`, username).Scan(&sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoToken
	}
	if err != nil {
		return nil, err
	}
	n := c.aead.NonceSize()
	if len(sealed) < n {
		return nil, ErrNoToken
	}
	raw, err := c.aead.Open(nil, sealed[:n], sealed[n:], []byte(strings.ToLower(username)))
	if err != nil {
		return nil, ErrNoToken // e.g. SESSION_SECRET changed
	}
	var tok oauth2.Token
	if err := json.Unmarshal(raw, &tok); err != nil {
		return nil, ErrNoToken
	}
	return &tok, nil
}

// get calls the GitLab API as username, refreshing (and re-saving) the token when it expired.
func (c *Client) get(ctx context.Context, username, path string, q url.Values, out any) error {
	if c.oauth == nil {
		return ErrNoToken
	}
	tok, err := c.loadToken(ctx, username)
	if err != nil {
		return err
	}
	src := c.oauth.TokenSource(ctx, tok)
	fresh, err := src.Token()
	if err != nil {
		return ErrNoToken // refresh token revoked or expired
	}
	if fresh.AccessToken != tok.AccessToken {
		_ = c.SaveToken(ctx, username, fresh)
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/api/v4"+path+"?"+q.Encode(), nil)
	if err != nil {
		return err
	}
	resp, err := oauth2.NewClient(ctx, oauth2.StaticTokenSource(fresh)).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return ErrNoToken
	case resp.StatusCode == http.StatusNotFound:
		return nil // project the user cannot see: no results
	case resp.StatusCode >= 300:
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("gitlab %s: %s %s", path, resp.Status, b)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// SearchUsers finds active GitLab users by username or name.
func (c *Client) SearchUsers(ctx context.Context, asUser, query string) ([]User, error) {
	var raw []struct {
		Username  string `json:"username"`
		Name      string `json:"name"`
		State     string `json:"state"`
		AvatarURL string `json:"avatar_url"`
		Bot       bool   `json:"bot"`
	}
	q := url.Values{"search": {query}, "per_page": {"12"}, "active": {"true"}}
	if err := c.get(ctx, asUser, "/users", q, &raw); err != nil {
		return nil, err
	}
	out := []User{}
	for _, u := range raw {
		if u.State == "active" && !u.Bot {
			out = append(out, User{Username: u.Username, Name: u.Name, AvatarURL: u.AvatarURL})
		}
	}
	return out, nil
}

// SearchBranches lists branches of a project (path like group/sub/project) matching query.
func (c *Client) SearchBranches(ctx context.Context, asUser, project, query string) ([]string, error) {
	var raw []struct {
		Name string `json:"name"`
	}
	q := url.Values{"search": {query}, "per_page": {"20"}}
	if err := c.get(ctx, asUser, "/projects/"+url.PathEscape(project)+"/repository/branches", q, &raw); err != nil {
		return nil, err
	}
	out := make([]string, len(raw))
	for i, b := range raw {
		out[i] = b.Name
	}
	return out, nil
}

// ---------------------------------------------------------------- known users (names, avatars)

// RememberUsers stores names and avatars of people seen at sign-in or in a search.
func RememberUsers(ctx context.Context, db *pgxpool.Pool, users ...User) error {
	for _, u := range users {
		if u.Username == "" {
			continue
		}
		if _, err := db.Exec(ctx, `
			INSERT INTO users (username, display, name, avatar_url, updated_at, checked_at) VALUES (lower($1), $1, $2, $3, now(), now())
			ON CONFLICT (username) DO UPDATE SET display = EXCLUDED.display, checked_at = now(),
			  name = COALESCE(NULLIF(EXCLUDED.name, ''), users.name),
			  avatar_url = COALESCE(NULLIF(EXCLUDED.avatar_url, ''), users.avatar_url), updated_at = now()`,
			u.Username, u.Name, u.AvatarURL); err != nil {
			return err
		}
	}
	return nil
}

// KnownUsers returns everyone Patok has seen, optionally filtered by a search string.
func KnownUsers(ctx context.Context, db *pgxpool.Pool, query string, limit int) ([]User, error) {
	rows, err := db.Query(ctx, `
		SELECT display, name, avatar_url FROM users
		WHERE $1 = '' OR username LIKE '%' || lower($1) || '%' OR lower(name) LIKE '%' || lower($1) || '%'
		ORDER BY display LIMIT $2`, query, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (User, error) {
		var u User
		err := r.Scan(&u.Username, &u.Name, &u.AvatarURL)
		return u, err
	})
}

// RecentBranches suggests refs recently claimed or deployed for a project, from Patok's own history.
func RecentBranches(ctx context.Context, db *pgxpool.Pool, project, query string) ([]string, error) {
	rows, err := db.Query(ctx, `
		SELECT ref FROM (
		  SELECT d.ref, max(d.deployed_at) AS at FROM deployments d
		  WHERE d.project = $1 AND d.ref <> '' AND ($2 = '' OR d.ref ILIKE '%' || $2 || '%') GROUP BY d.ref
		  UNION ALL
		  SELECT c.branch, max(c.started_at) FROM claims c JOIN services s ON s.id = c.service_id
		  WHERE s.gitlab_project = $1 AND c.branch <> '' AND ($2 = '' OR c.branch ILIKE '%' || $2 || '%') GROUP BY c.branch
		) x GROUP BY ref ORDER BY max(at) DESC LIMIT 10`, project, query)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ---------------------------------------------------------------- profile refresh

// profileTTL is how long a stored name/avatar is trusted before it is looked up again, so a new
// GitLab avatar shows up within a day.
const profileTTL = 24 * time.Hour

// RefreshProfiles looks up, as asUser, the GitLab profile of people Patok shows (claim holders,
// team members, people queued or deploying, recent sign-ins) whose name and avatar were never
// stored or are older than profileTTL. Old accounts need this: profiles used to be stored only at
// sign-in, so someone who has not signed in since (or only ever deployed through CI) had none.
// Lookups run a few at a time; people GitLab does not know are marked as checked too, so they are
// not asked for again before profileTTL. Returns how many profiles were stored.
func (c *Client) RefreshProfiles(ctx context.Context, asUser string, limit int) (int, error) {
	if c.oauth == nil {
		return 0, ErrNoToken
	}
	rows, err := c.db.Query(ctx, `
		WITH seen AS (
			SELECT lower(username) AS u FROM claims WHERE started_at > now() - interval '90 days'
			UNION SELECT lower(m) FROM claims, unnest(members) m WHERE started_at > now() - interval '90 days'
			UNION SELECT lower(username) FROM queue WHERE created_at > now() - interval '90 days'
			UNION SELECT lower(username) FROM deployments WHERE deployed_at > now() - interval '90 days'
			UNION SELECT username FROM users
			UNION SELECT lower($1)
		)
		SELECT s.u FROM seen s LEFT JOIN users k ON k.username = s.u
		WHERE s.u <> '' AND (k.username IS NULL OR k.checked_at IS NULL OR k.checked_at < $2)
		ORDER BY k.checked_at NULLS FIRST LIMIT $3`, asUser, time.Now().Add(-profileTTL), limit)
	if err != nil {
		return 0, err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(names) == 0 {
		return 0, err
	}

	type result struct {
		name  string
		found *User
		err   error
	}
	out := make(chan result, len(names))
	sem := make(chan struct{}, 4)
	for _, n := range names {
		go func(n string) {
			sem <- struct{}{}
			defer func() { <-sem }()
			var raw []struct {
				Username  string `json:"username"`
				Name      string `json:"name"`
				AvatarURL string `json:"avatar_url"`
			}
			err := c.get(ctx, asUser, "/users", url.Values{"username": {n}}, &raw)
			r := result{name: n, err: err}
			for _, u := range raw {
				if strings.EqualFold(u.Username, n) {
					r.found = &User{Username: u.Username, Name: u.Name, AvatarURL: u.AvatarURL}
				}
			}
			out <- r
		}(n)
	}
	stored := 0
	for range names {
		r := <-out
		if errors.Is(r.err, ErrNoToken) {
			return stored, ErrNoToken // asUser cannot call GitLab; nobody else is tried with it
		}
		if r.err != nil {
			continue // try again next time
		}
		u := User{Username: r.name}
		if r.found != nil {
			u = *r.found
		}
		// GitLab is the source of truth here: a removed avatar is cleared too.
		if _, err := c.db.Exec(ctx, `
			INSERT INTO users (username, display, name, avatar_url, updated_at, checked_at)
			VALUES (lower($1), $1, $2, $3, now(), now())
			ON CONFLICT (username) DO UPDATE SET checked_at = now(),
			  display = CASE WHEN $4 THEN EXCLUDED.display ELSE users.display END,
			  name = CASE WHEN $4 AND EXCLUDED.name <> '' THEN EXCLUDED.name ELSE users.name END,
			  avatar_url = CASE WHEN $4 THEN EXCLUDED.avatar_url ELSE users.avatar_url END,
			  updated_at = CASE WHEN $4 THEN now() ELSE users.updated_at END`,
			u.Username, u.Name, u.AvatarURL, r.found != nil); err != nil {
			return stored, err
		}
		if r.found != nil {
			stored++
		}
	}
	return stored, nil
}
