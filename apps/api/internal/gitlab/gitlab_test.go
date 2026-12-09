package gitlab_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"

	"github.com/hafidzzakky/patok/apps/api/internal/db"
	"github.com/hafidzzakky/patok/apps/api/internal/gitlab"
)

// Old accounts (stored before avatars, or only seen through CI) get their GitLab profile filled in,
// stale ones are refreshed, and people already checked today are not asked for again.
func TestRefreshProfiles(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	// Fake GitLab: knows gita and budi; checks the viewer's token.
	var calls atomic.Int32
	profiles := map[string]map[string]string{
		"gita": {"username": "Gita", "name": "Gita Permata", "avatar_url": "https://gitlab.test/uploads/gita-new.png"},
		"budi": {"username": "budi", "name": "Budi Santoso", "avatar_url": "https://gitlab.test/uploads/budi.png"},
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer viewer-token" || r.URL.Path != "/api/v4/users" {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		calls.Add(1)
		out := []map[string]string{}
		if p, ok := profiles[strings.ToLower(r.URL.Query().Get("username"))]; ok {
			out = append(out, p)
		}
		_ = json.NewEncoder(w).Encode(out)
	}))
	t.Cleanup(srv.Close)

	gl, err := gitlab.New(srv.URL, &oauth2.Config{Endpoint: oauth2.Endpoint{TokenURL: srv.URL + "/oauth/token"}}, pool, "secret")
	if err != nil {
		t.Fatal(err)
	}
	if err := gl.SaveToken(ctx, "hana", &oauth2.Token{AccessToken: "viewer-token", TokenType: "Bearer", Expiry: time.Now().Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	// gita signed in long ago with an old avatar; budi only ever deployed through CI; ghost left GitLab.
	if err := gitlab.RememberUsers(ctx, pool, gitlab.User{Username: "gita", Name: "gita", AvatarURL: "https://gitlab.test/uploads/gita-old.png"}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET checked_at = NULL WHERE username = 'gita'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO claims (environment_id, whole_env, username, source, lane, expires_at)
		SELECT id, true, 'ghost', 'web', '', now() - interval '1 day' FROM environments WHERE name = 'dev-002';
		INSERT INTO deployments (environment_id, username, ref, sha, project, status)
		SELECT id, 'budi', 'main', 'abc', 'minerva/backend/cart-svc', 'success' FROM environments WHERE name = 'dev-001';`); err != nil {
		t.Fatal(err)
	}

	n, err := gl.RefreshProfiles(ctx, "hana", 40)
	if err != nil || n != 2 {
		t.Fatalf("refresh: n=%d err=%v", n, err)
	}
	users, err := gitlab.KnownUsers(ctx, pool, "", 100)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]gitlab.User{}
	for _, u := range users {
		got[strings.ToLower(u.Username)] = u
	}
	if g := got["gita"]; g.AvatarURL != "https://gitlab.test/uploads/gita-new.png" || g.Name != "Gita Permata" {
		t.Fatalf("gita should get the new avatar: %+v", g)
	}
	if b := got["budi"]; b.AvatarURL != "https://gitlab.test/uploads/budi.png" {
		t.Fatalf("budi (CI only) should get an avatar: %+v", b)
	}
	if g := got["ghost"]; g.AvatarURL != "" {
		t.Fatalf("unknown user keeps no avatar: %+v", g)
	}

	// Everyone was checked just now: a second run asks GitLab nothing.
	before := calls.Load()
	if n, err := gl.RefreshProfiles(ctx, "hana", 40); err != nil || n != 0 || calls.Load() != before {
		t.Fatalf("second run: n=%d err=%v calls=%d→%d", n, err, before, calls.Load())
	}
	// A viewer without a GitLab token cannot refresh.
	if _, err := pool.Exec(ctx, `UPDATE users SET checked_at = NULL`); err != nil {
		t.Fatal(err)
	}
	if _, err := gl.RefreshProfiles(ctx, "nobody", 40); err != gitlab.ErrNoToken {
		t.Fatalf("no token: %v", err)
	}
}
