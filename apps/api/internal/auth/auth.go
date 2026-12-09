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
	"html/template"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/oauth2"

	"github.com/hafidzzakky/patok/apps/api/internal/config"
)

const (
	sessionCookie = "patok_session"
	stateCookie   = "patok_oauth_state"
	nextCookie    = "patok_next"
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
	// OnLogin runs after a successful sign-in, e.g. to remember the profile and store the
	// GitLab token (nil in dev mode). A failure is logged but does not block the sign-in.
	OnLogin func(ctx context.Context, u User, tok *oauth2.Token) error
}

func New(cfg *config.Config) *Auth {
	a := &Auth{cfg: cfg, secret: []byte(cfg.SessionSecret), secure: strings.HasPrefix(cfg.PublicURL, "https://")}
	if cfg.AuthMode == "gitlab" {
		a.oauth = &oauth2.Config{
			ClientID:     cfg.GitLabClientID,
			ClientSecret: cfg.GitLabClientSecret,
			RedirectURL:  cfg.PublicURL + "/auth/callback",
			// read_api lets Patok search users and branches as the signed-in user.
			Scopes: []string{"read_user", "read_api"},
			Endpoint: oauth2.Endpoint{
				AuthURL:  cfg.GitLabURL + "/oauth/authorize",
				TokenURL: cfg.GitLabURL + "/oauth/token",
			},
		}
	}
	return a
}

// OAuthConfig is the GitLab OAuth configuration (nil in dev mode), shared with the GitLab client.
func (a *Auth) OAuthConfig() *oauth2.Config { return a.oauth }

func (a *Auth) IsAdmin(username string) bool { return a.cfg.AdminUsers[strings.ToLower(username)] }

func (a *Auth) Routes(app *fiber.App) {
	app.Get("/auth/mode", func(c *fiber.Ctx) error { return c.JSON(fiber.Map{"mode": a.cfg.AuthMode}) })
	app.Get("/auth/login", a.login)
	app.Get("/auth/callback", a.callback)
	app.Post("/auth/logout", a.logout)
}

var devUserRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)

// safeNext keeps a post-login destination only if it is a path on this site ("/env/dev-002"),
// never another host ("//evil.example", "https://...").
func safeNext(p string) string {
	if strings.HasPrefix(p, "/") && !strings.HasPrefix(p, "//") && !strings.HasPrefix(p, "/\\") && !strings.HasPrefix(p, "/auth/") {
		return p
	}
	return "/"
}

func (a *Auth) login(c *fiber.Ctx) error {
	next := safeNext(c.Query("next"))
	if a.cfg.AuthMode == "dev" {
		u := c.Query("user")
		if !devUserRe.MatchString(u) {
			return renderPage(c, http.StatusBadRequest, page{
				Title: "Username tidak valid", Message: "Mode dev: masuk dengan username GitLab, mis. andi.",
				Action: "/", ActionLabel: "Kembali ke halaman masuk"})
		}
		if err := a.setSession(c, User{Username: u, Name: u}); err != nil {
			return err
		}
		if a.OnLogin != nil {
			_ = a.OnLogin(c.Context(), User{Username: u, Name: u}, nil)
		}
		return c.Redirect(next)
	}
	c.Cookie(&fiber.Cookie{Name: nextCookie, Value: next, Path: "/auth", HTTPOnly: true, Secure: a.secure,
		SameSite: "Lax", Expires: time.Now().Add(10 * time.Minute)})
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
	if e := c.Query("error"); e != "" {
		title, msg := "Login dibatalkan", "Kamu membatalkan izin di GitLab, jadi Patok belum bisa tahu siapa kamu."
		if e != "access_denied" {
			title, msg = "GitLab menolak login", "GitLab mengembalikan error saat login."
		}
		return renderPage(c, http.StatusBadRequest, page{Title: title, Message: msg,
			Hint: template.HTML("Detail dari GitLab: <code>" + template.HTMLEscapeString(e+" "+c.Query("error_description")) + "</code>")})
	}
	want := c.Cookies(stateCookie)
	got := c.Query("state")
	if want == "" || subtle.ConstantTimeCompare([]byte(want), []byte(got)) != 1 {
		return renderPage(c, http.StatusBadRequest, page{
			Title:   "Sesi login kedaluwarsa",
			Message: "Halaman login dibuka terlalu lama, atau dibuka di tab lain. Coba masuk sekali lagi.",
		})
	}
	c.ClearCookie(stateCookie)
	next := safeNext(c.Cookies(nextCookie))
	c.ClearCookie(nextCookie)

	ctx, cancel := context.WithTimeout(c.Context(), 15*time.Second)
	defer cancel()
	tok, err := a.oauth.Exchange(ctx, c.Query("code"))
	if err != nil {
		slog.Warn("gitlab token exchange failed", "err", err)
		return renderPage(c, http.StatusBadGateway, page{
			Title:   "Tidak bisa menyelesaikan login",
			Message: "GitLab menolak permintaan token dari Patok.",
			Hint: template.HTML("Untuk admin: cek <b>Client ID/Secret</b> aplikasi OAuth di GitLab, dan pastikan Redirect URI-nya persis <code>" +
				template.HTMLEscapeString(a.oauth.RedirectURL) + "</code>."),
		})
	}
	gu, err := a.fetchGitLabUser(ctx, tok)
	if err != nil {
		slog.Warn("gitlab user lookup failed", "err", err)
		return renderPage(c, http.StatusBadGateway, page{
			Title:   "Profil GitLab tidak bisa dibaca",
			Message: "Login berhasil, tapi Patok tidak bisa membaca profil GitLab-mu, atau akunnya tidak aktif.",
			Hint:    template.HTML("Untuk admin: aplikasi OAuth di GitLab perlu scope <b>read_user</b> dan <b>read_api</b>."),
		})
	}
	u := User{Username: gu.Username, Name: gu.Name, AvatarURL: gu.AvatarURL}
	if err := a.setSession(c, u); err != nil {
		return err
	}
	if a.OnLogin != nil {
		if err := a.OnLogin(ctx, u, tok); err != nil {
			slog.Warn("after-login hook failed", "user", u.Username, "err", err)
		}
	}
	return c.Redirect(next)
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

// logout deletes the session cookie. The deleting cookie must carry the same Path (and the other
// attributes) as the one set at login: without Path the browser scopes it to /auth and the real
// session cookie on / survives, so the user stays signed in.
func (a *Auth) logout(c *fiber.Ctx) error {
	c.Cookie(&fiber.Cookie{Name: sessionCookie, Value: "", Path: "/", HTTPOnly: true, Secure: a.secure,
		SameSite: "Lax", Expires: time.Unix(0, 0), MaxAge: -1})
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
