// Package auth handles dashboard login (GitLab OAuth, or a dev shortcut) and
// session cookies. The GitLab username is the identity everywhere, which is what
// lets CI compare GITLAB_USER_LOGIN against the claim holder.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/oauth2"

	"github.com/hafidzzakky/hantam/apps/api/internal/config"
)

const (
	sessionCookie = "patok_session"
	stateCookie   = "patok_oauth_state"
	sessionTTL    = 7 * 24 * time.Hour
	userKey       = "user"
)

type User struct {
	Username  string `json:"username"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
	IsAdmin   bool   `json:"isAdmin"`
}

type Auth struct {
	cfg    *config.Config
	oauth  *oauth2.Config
	secret []byte
	secure bool
}

func New(cfg *config.Config) *Auth {
	a := &Auth{cfg: cfg, secret: []byte(cfg.SessionSecret), secure: strings.HasPrefix(cfg.PublicURL, "https://")}
	if cfg.AuthMode == "gitlab" {
		a.oauth = &oauth2.Config{
			ClientID:     cfg.GitLabClientID,
			ClientSecret: cfg.GitLabClientSecret,
			RedirectURL:  cfg.PublicURL + "/auth/callback",
			Scopes:       []string{"read_user"},
			Endpoint: oauth2.Endpoint{
				AuthURL:  cfg.GitLabURL + "/oauth/authorize",
				TokenURL: cfg.GitLabURL + "/oauth/token",
			},
		}
	}
	return a
}

func (a *Auth) IsAdmin(username string) bool { return a.cfg.AdminUsers[strings.ToLower(username)] }

func (a *Auth) Routes(app *fiber.App) {
	app.Get("/auth/mode", func(c *fiber.Ctx) error { return c.JSON(fiber.Map{"mode": a.cfg.AuthMode}) })
	app.Get("/auth/login", a.login)
	app.Get("/auth/callback", a.callback)
	app.Post("/auth/logout", a.logout)
}

var devUserRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)

func (a *Auth) login(c *fiber.Ctx) error {
	if a.cfg.AuthMode == "dev" {
		u := c.Query("user")
		if !devUserRe.MatchString(u) {
			return c.Status(http.StatusBadRequest).SendString("dev login: pass ?user=<gitlab-username>")
		}
		if err := a.setSession(c, User{Username: u, Name: u}); err != nil {
			return err
		}
		return c.Redirect("/")
	}
	state, err := randomString()
	if err != nil {
		return err
	}
	c.Cookie(&fiber.Cookie{Name: stateCookie, Value: state, Path: "/auth", HTTPOnly: true, Secure: a.secure,
		SameSite: "Lax", Expires: time.Now().Add(10 * time.Minute)})
	return c.Redirect(a.oauth.AuthCodeURL(state))
}

func (a *Auth) callback(c *fiber.Ctx) error {
	if a.cfg.AuthMode != "gitlab" {
		return fiber.ErrNotFound
	}
	want := c.Cookies(stateCookie)
	got := c.Query("state")
	if want == "" || subtle.ConstantTimeCompare([]byte(want), []byte(got)) != 1 {
		return c.Status(http.StatusBadRequest).SendString("invalid oauth state, coba login lagi")
	}
	c.ClearCookie(stateCookie)

	ctx, cancel := context.WithTimeout(c.Context(), 15*time.Second)
	defer cancel()
	tok, err := a.oauth.Exchange(ctx, c.Query("code"))
	if err != nil {
		return c.Status(http.StatusBadGateway).SendString("gitlab token exchange failed")
	}
	gu, err := a.fetchGitLabUser(ctx, tok)
	if err != nil {
		return c.Status(http.StatusBadGateway).SendString("gitlab user lookup failed")
	}
	if err := a.setSession(c, User{Username: gu.Username, Name: gu.Name, AvatarURL: gu.AvatarURL}); err != nil {
		return err
	}
	return c.Redirect("/")
}

func (a *Auth) fetchGitLabUser(ctx context.Context, tok *oauth2.Token) (*User, error) {
	resp, err := a.oauth.Client(ctx, tok).Get(a.cfg.GitLabURL + "/api/v4/user")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("gitlab /user: %s", resp.Status)
	}
	var u struct {
		Username  string `json:"username"`
		Name      string `json:"name"`
		AvatarURL string `json:"avatar_url"`
		State     string `json:"state"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&u); err != nil {
		return nil, err
	}
	if u.State != "active" || u.Username == "" {
		return nil, fmt.Errorf("gitlab user not active")
	}
	return &User{Username: u.Username, Name: u.Name, AvatarURL: u.AvatarURL}, nil
}

func (a *Auth) logout(c *fiber.Ctx) error {
	c.ClearCookie(sessionCookie)
	return c.SendStatus(http.StatusNoContent)
}

type claims struct {
	User
	jwt.RegisteredClaims
}

func (a *Auth) setSession(c *fiber.Ctx, u User) error {
	u.IsAdmin = false // derived on every request from ADMIN_USERS, never trusted from the cookie
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims{User: u, RegisteredClaims: jwt.RegisteredClaims{
		Subject: u.Username, ExpiresAt: jwt.NewNumericDate(time.Now().Add(sessionTTL)),
	}}).SignedString(a.secret)
	if err != nil {
		return err
	}
	c.Cookie(&fiber.Cookie{Name: sessionCookie, Value: tok, Path: "/", HTTPOnly: true, Secure: a.secure,
		SameSite: "Lax", Expires: time.Now().Add(sessionTTL)})
	return nil
}

// RequireUser rejects requests without a valid session and stores the user in Locals.
func (a *Auth) RequireUser(c *fiber.Ctx) error {
	raw := c.Cookies(sessionCookie)
	if raw == "" {
		return unauthorized(c)
	}
	var cl claims
	_, err := jwt.ParseWithClaims(raw, &cl, func(t *jwt.Token) (any, error) { return a.secret, nil },
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if err != nil {
		return unauthorized(c)
	}
	u := cl.User
	u.IsAdmin = a.IsAdmin(u.Username)
	c.Locals(userKey, u)
	return c.Next()
}

// RequireCSRF blocks cross-site state-changing requests: browsers always send this
// custom header only from same-origin JS (fetch adds it in apps/web/src/api/client.ts).
func RequireCSRF(c *fiber.Ctx) error {
	// "envlock" is still accepted for tabs left open from before the rename to Patok.
	if h := c.Get("X-Requested-With"); c.Method() != fiber.MethodGet && h != "patok" && h != "envlock" {
		return c.Status(http.StatusForbidden).JSON(fiber.Map{"code": "csrf", "message": "missing X-Requested-With: patok header"})
	}
	return c.Next()
}

func (a *Auth) RequireAdmin(c *fiber.Ctx) error {
	if !CurrentUser(c).IsAdmin {
		return c.Status(http.StatusForbidden).JSON(fiber.Map{"code": "forbidden", "message": "khusus admin"})
	}
	return c.Next()
}

// RequireCI checks the shared CI token sent by the GitLab CI template.
func (a *Auth) RequireCI(c *fiber.Ctx) error {
	got := strings.TrimPrefix(c.Get("Authorization"), "Bearer ")
	if a.cfg.CIToken == "" || subtle.ConstantTimeCompare([]byte(got), []byte(a.cfg.CIToken)) != 1 {
		return c.Status(http.StatusUnauthorized).JSON(fiber.Map{"code": "unauthorized", "message": "invalid CI token"})
	}
	return c.Next()
}

func CurrentUser(c *fiber.Ctx) User {
	u, _ := c.Locals(userKey).(User)
	return u
}

func unauthorized(c *fiber.Ctx) error {
	return c.Status(http.StatusUnauthorized).JSON(fiber.Map{"code": "unauthorized", "message": "silakan login"})
}

func randomString() (string, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
