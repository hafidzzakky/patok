// Package httpapi wires the HTTP routes onto the patok service.
package httpapi

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hafidzzakky/patok/apps/api/internal/auth"
	"github.com/hafidzzakky/patok/apps/api/internal/gitlab"
	"github.com/hafidzzakky/patok/apps/api/internal/patok"
)

type Server struct {
	svc  *patok.Service
	auth *auth.Auth
	gl   *gitlab.Client
	db   *pgxpool.Pool
	// webhookSecret is GitLab's "Secret token" for /webhooks/gitlab; empty disables the route.
	webhookSecret string
	// profileMu guards profileRun, the last time names and avatars were refreshed from GitLab.
	profileMu  sync.Mutex
	profileRun time.Time
}

func New(svc *patok.Service, a *auth.Auth, gl *gitlab.Client, db *pgxpool.Pool, webDir, webhookSecret string) *fiber.App {
	app := fiber.New(fiber.Config{ErrorHandler: errorHandler, DisableStartupMessage: true})
	app.Use(recover.New())
	app.Use(logger.New(logger.Config{Next: func(c *fiber.Ctx) bool { return c.Path() == "/healthz" }}))

	s := &Server{svc: svc, auth: a, gl: gl, db: db, webhookSecret: webhookSecret}
	app.Get("/healthz", func(c *fiber.Ctx) error { return c.SendString("ok") })
	a.Routes(app)

	api := app.Group("/api", a.RequireUser, auth.RequireCSRF)
	api.Get("/me", s.me)
	api.Get("/groups", s.listGroups)
	api.Get("/environments", s.listEnvs)
	api.Get("/environments/:name", s.getEnv)
	api.Get("/environments/:name/history", s.history)
	api.Post("/environments/:name/claim", s.claim)
	api.Post("/claims/:id/extend", s.extend)
	api.Post("/claims/:id/release", s.release)
	api.Put("/claims/:id/members", s.members)
	// A session is everything one person holds in an env (several services, usually).
	api.Post("/environments/:name/session/extend", s.sessionExtend)
	api.Post("/environments/:name/session/release", s.sessionRelease)
	api.Post("/environments/:name/session/transfer", s.sessionTransfer)
	api.Put("/environments/:name/session/members", s.sessionMembers)
	api.Put("/environments/:name/session/ticket", s.sessionTicket)
	api.Post("/environments/:name/queue", s.joinQueue)
	api.Delete("/queue/:id", s.leaveQueue)
	api.Get("/services", s.listServices)
	api.Get("/users", s.listUsers)
	api.Get("/gitlab/users", s.searchUsers)
	api.Get("/gitlab/branches", s.searchBranches)

	admin := api.Group("/admin", a.RequireAdmin)
	admin.Post("/services", s.createService)
	admin.Post("/services/import", s.importServices)
	admin.Delete("/services/:id", s.deleteService)
	admin.Patch("/services/:id", s.updateService)
	admin.Put("/groups/:slug", s.upsertGroup)
	admin.Post("/environments", s.createEnv)
	admin.Patch("/environments/:name", s.updateEnv)

	// GitLab webhooks authenticate with the webhook's secret token.
	app.Post("/webhooks/gitlab", s.gitlabWebhook)

	// CI routes authenticate with the CI token instead of a browser session.
	ci := app.Group("/ci", a.RequireCI)
	ci.Post("/check", s.ciCheck)
	ci.Post("/deployments", s.ciDeployment)

	if webDir != "" {
		serveSPA(app, webDir)
	}
	return app
}

// serveSPA serves the built web app and falls back to index.html for client-side routes.
func serveSPA(app *fiber.App, dir string) {
	app.Static("/", dir, fiber.Static{Index: "index.html"})
	index := filepath.Join(dir, "index.html")
	app.Get("/*", func(c *fiber.Ctx) error {
		if _, err := os.Stat(index); err != nil {
			return fiber.ErrNotFound
		}
		return c.SendFile(index)
	})
}

func errorHandler(c *fiber.Ctx, err error) error {
	var de *patok.Error
	if errors.As(err, &de) {
		return c.Status(de.Status).JSON(de)
	}
	var fe *fiber.Error
	if errors.As(err, &fe) {
		return c.Status(fe.Code).JSON(fiber.Map{"code": "http_error", "message": fe.Message})
	}
	slog.Error("request failed", "path", c.Path(), "err", err)
	return c.Status(http.StatusInternalServerError).JSON(fiber.Map{"code": "internal", "message": "internal error"})
}

func bad(msg string) error {
	return &patok.Error{Status: http.StatusBadRequest, Code: "invalid", Message: msg}
}

// ---------------------------------------------------------------- user routes

func (s *Server) me(c *fiber.Ctx) error {
	p := s.svc.Policy()
	return c.JSON(fiber.Map{
		"user": auth.CurrentUser(c),
		"policy": fiber.Map{
			"defaultClaimMinutes":      int(p.DefaultClaim.Minutes()),
			"maxClaimMinutes":          int(p.MaxClaim.Minutes()),
			"maxClaimsPerUserPerGroup": p.MaxClaimsPerGroup,
			"allowIndefinite":          p.AllowIndefinite,
			"indefiniteReminderHours":  int(p.IndefiniteReminder.Hours()),
			"baseBranches":             sortedKeys(p.BaseBranches),
			"ticketUrlTemplate":        p.TicketURLTemplate,
		},
	})
}

func (s *Server) listGroups(c *fiber.Ctx) error {
	gs, err := s.svc.ListGroups(c.Context())
	if err != nil {
		return err
	}
	return c.JSON(gs)
}

func (s *Server) listEnvs(c *fiber.Ctx) error {
	envs, err := s.svc.ListEnvironments(c.Context(), c.Query("group"), c.QueryBool("includeInactive"))
	if err != nil {
		return err
	}
	return c.JSON(envs)
}

func (s *Server) getEnv(c *fiber.Ctx) error {
	e, err := s.svc.GetEnvironment(c.Context(), c.Params("name"))
	if err != nil {
		return err
	}
	return c.JSON(e)
}

func (s *Server) history(c *fiber.Ctx) error {
	limit, _ := strconv.Atoi(c.Query("limit", "50"))
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	h, err := s.svc.History(c.Context(), c.Params("name"), limit)
	if err != nil {
		return err
	}
	return c.JSON(h)
}

type claimBody struct {
	DurationMinutes int      `json:"durationMinutes"`
	Indefinite      bool     `json:"indefinite"`
	ServiceID       int      `json:"serviceId"`
	ServiceIDs      []int    `json:"serviceIds"`
	Holder          string   `json:"holder"` // session routes: whose session (default: me)
	WholeEnv        bool     `json:"wholeEnv"`
	Lane            string   `json:"lane"` // be | fe (claims and queue)
	Branch          string   `json:"branch"`
	Purpose         string   `json:"purpose"`
	Ticket          string   `json:"ticket"`
	TicketURL       string   `json:"ticketUrl"`
	Members         []string `json:"members"`
}

func (s *Server) claim(c *fiber.Ctx) error {
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	cl, err := s.svc.ClaimMany(c.Context(), auth.CurrentUser(c).Username, c.Params("name"), patok.ClaimInput{
		Duration: time.Duration(b.DurationMinutes) * time.Minute, Indefinite: b.Indefinite,
		ServiceID: b.ServiceID, ServiceIDs: b.ServiceIDs, WholeEnv: b.WholeEnv, Lane: b.Lane,
		Branch: b.Branch, Purpose: b.Purpose, Ticket: b.Ticket, TicketURL: b.TicketURL, Members: b.Members, Source: "web",
	})
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(cl)
}

func claimID(c *fiber.Ctx) (int64, error) {
	id, err := strconv.ParseInt(c.Params("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, bad("id claim tidak valid")
	}
	return id, nil
}

func (s *Server) extend(c *fiber.Ctx) error {
	id, err := claimID(c)
	if err != nil {
		return err
	}
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.Extend(c.Context(), u.Username, id, time.Duration(b.DurationMinutes)*time.Minute, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) release(c *fiber.Ctx) error {
	id, err := claimID(c)
	if err != nil {
		return err
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.Release(c.Context(), u.Username, id, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) members(c *fiber.Ctx) error {
	id, err := claimID(c)
	if err != nil {
		return err
	}
	var b struct {
		Members []string `json:"members"`
	}
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.UpdateMembers(c.Context(), u.Username, id, b.Members, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) sessionExtend(c *fiber.Ctx) error {
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.ExtendSession(c.Context(), u.Username, c.Params("name"), b.Holder,
		time.Duration(b.DurationMinutes)*time.Minute, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) sessionRelease(c *fiber.Ctx) error {
	var b claimBody
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&b); err != nil {
			return bad("body tidak valid")
		}
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.ReleaseSession(c.Context(), u.Username, c.Params("name"), b.Holder, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

// sessionTransfer hands the holder's claims in env (all, or claimIds) to another person.
func (s *Server) sessionTransfer(c *fiber.Ctx) error {
	var b struct {
		Holder          string  `json:"holder"`
		To              string  `json:"to"`
		ClaimIDs        []int64 `json:"claimIds"`
		DurationMinutes int     `json:"durationMinutes"` // 0 = keep the remaining time
	}
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.TransferSession(c.Context(), u.Username, c.Params("name"), patok.TransferInput{
		Holder: b.Holder, To: b.To, ClaimIDs: b.ClaimIDs, Duration: time.Duration(b.DurationMinutes) * time.Minute,
	}, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) sessionMembers(c *fiber.Ctx) error {
	var b struct {
		Holder  string   `json:"holder"`
		Members []string `json:"members"`
	}
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.UpdateSessionMembers(c.Context(), u.Username, c.Params("name"), b.Holder, b.Members, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) sessionTicket(c *fiber.Ctx) error {
	var b struct {
		Holder    string `json:"holder"`
		Ticket    string `json:"ticket"`
		TicketURL string `json:"ticketUrl"`
	}
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.UpdateSessionTicket(c.Context(), u.Username, c.Params("name"), b.Holder, b.Ticket, b.TicketURL, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

// ---------------------------------------------------------------- queue

func (s *Server) joinQueue(c *fiber.Ctx) error {
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	q, err := s.svc.JoinQueue(c.Context(), auth.CurrentUser(c).Username, c.Params("name"), b.ServiceID, b.WholeEnv, b.Lane)
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(q)
}

func (s *Server) leaveQueue(c *fiber.Ctx) error {
	id, err := claimID(c)
	if err != nil {
		return err
	}
	u := auth.CurrentUser(c)
	if err := s.svc.LeaveQueue(c.Context(), u.Username, id, u.IsAdmin); err != nil {
		return err
	}
	return c.SendStatus(http.StatusNoContent)
}

// gitlabWebhook handles GitLab "Merge request events": when an MR is merged, claims on that
// project's service held for the MR's source branch are released. Other events are ignored.
func (s *Server) gitlabWebhook(c *fiber.Ctx) error {
	if s.webhookSecret == "" {
		return fiber.ErrNotFound
	}
	if subtle.ConstantTimeCompare([]byte(c.Get("X-Gitlab-Token")), []byte(s.webhookSecret)) != 1 {
		return c.Status(http.StatusUnauthorized).JSON(fiber.Map{"code": "unauthorized", "message": "X-Gitlab-Token salah"})
	}
	var ev struct {
		ObjectKind string `json:"object_kind"`
		User       struct {
			Username string `json:"username"`
		} `json:"user"`
		Project struct {
			PathWithNamespace string `json:"path_with_namespace"`
		} `json:"project"`
		Attrs struct {
			Action       string `json:"action"`
			State        string `json:"state"`
			SourceBranch string `json:"source_branch"`
			IID          int    `json:"iid"`
			URL          string `json:"url"`
		} `json:"object_attributes"`
	}
	if err := c.BodyParser(&ev); err != nil {
		return bad("payload webhook tidak valid")
	}
	if ev.ObjectKind != "merge_request" || ev.Attrs.Action != "merge" {
		return c.JSON(fiber.Map{"ignored": true})
	}
	released, err := s.svc.ReleaseMerged(c.Context(), patok.MergeInput{
		Project: ev.Project.PathWithNamespace, Branch: ev.Attrs.SourceBranch, MergedBy: ev.User.Username,
		URL: ev.Attrs.URL, Ref: "!" + strconv.Itoa(ev.Attrs.IID),
	})
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"released": len(released)})
}

// ---------------------------------------------------------------- services & people

func (s *Server) listServices(c *fiber.Ctx) error {
	list, err := s.svc.ListServices(c.Context(), c.Query("group"))
	if err != nil {
		return err
	}
	return c.JSON(list)
}

func (s *Server) createService(c *fiber.Ctx) error {
	var in patok.ServiceInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	sv, err := s.svc.CreateService(c.Context(), auth.CurrentUser(c).Username, in)
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(sv)
}

func (s *Server) updateService(c *fiber.Ctx) error {
	id, err := strconv.Atoi(c.Params("id"))
	if err != nil {
		return bad("id service tidak valid")
	}
	var in patok.ServiceUpdate
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	sv, err := s.svc.UpdateService(c.Context(), auth.CurrentUser(c).Username, id, in)
	if err != nil {
		return err
	}
	return c.JSON(sv)
}

func (s *Server) deleteService(c *fiber.Ctx) error {
	id, err := strconv.Atoi(c.Params("id"))
	if err != nil {
		return bad("id service tidak valid")
	}
	if err := s.svc.DeleteService(c.Context(), auth.CurrentUser(c).Username, id); err != nil {
		return err
	}
	return c.SendStatus(http.StatusNoContent)
}

// listUsers returns everyone Patok knows (names and GitLab avatars), for showing people.
func (s *Server) listUsers(c *fiber.Ctx) error {
	s.refreshProfiles(c.Context(), auth.CurrentUser(c).Username)
	users, err := gitlab.KnownUsers(c.Context(), s.db, "", 2000)
	if err != nil {
		return err
	}
	return c.JSON(users)
}

// refreshProfiles brings missing or day-old names and avatars up to date from GitLab, as the
// viewer, before the people list is sent. It runs at most once a minute across all viewers and
// gives up after a few seconds, so the list is never held up for long.
func (s *Server) refreshProfiles(ctx context.Context, viewer string) {
	s.profileMu.Lock()
	if time.Since(s.profileRun) < time.Minute {
		s.profileMu.Unlock()
		return
	}
	s.profileRun = time.Now()
	s.profileMu.Unlock()

	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	n, err := s.gl.RefreshProfiles(ctx, viewer, 40)
	switch {
	case errors.Is(err, gitlab.ErrNoToken):
		// This viewer cannot call GitLab (dev mode, or signed in before API access); let the next one try.
		s.profileMu.Lock()
		s.profileRun = time.Time{}
		s.profileMu.Unlock()
	case err != nil:
		slog.Warn("profile refresh failed", "err", err)
	case n > 0:
		slog.Info("profiles refreshed from gitlab", "count", n)
	}
}

// lookupResult tells the UI where results came from: "gitlab" (live search as the user) or
// "patok" (people/branches Patok has already seen), and whether signing in again would enable GitLab.
type lookupResult[T any] struct {
	Items        []T    `json:"items"`
	Source       string `json:"source"`
	NeedsRelogin bool   `json:"needsRelogin"`
}

func (s *Server) searchUsers(c *fiber.Ctx) error {
	q := strings.TrimSpace(c.Query("search"))
	u := auth.CurrentUser(c)
	if len(q) >= 2 {
		found, err := s.gl.SearchUsers(c.Context(), u.Username, q)
		if err == nil {
			_ = gitlab.RememberUsers(c.Context(), s.db, found...)
			return c.JSON(lookupResult[gitlab.User]{Items: found, Source: "gitlab"})
		}
		if !errors.Is(err, gitlab.ErrNoToken) {
			slog.Warn("gitlab user search failed", "err", err)
		}
	}
	known, err := gitlab.KnownUsers(c.Context(), s.db, q, 12)
	if err != nil {
		return err
	}
	return c.JSON(lookupResult[gitlab.User]{Items: known, Source: "patok", NeedsRelogin: s.auth.OAuthConfig() != nil})
}

func (s *Server) searchBranches(c *fiber.Ctx) error {
	project := strings.Trim(c.Query("project"), "/")
	q := strings.TrimSpace(c.Query("search"))
	if project == "" {
		return bad("project wajib diisi")
	}
	found, err := s.gl.SearchBranches(c.Context(), auth.CurrentUser(c).Username, project, q)
	if err == nil {
		return c.JSON(lookupResult[string]{Items: found, Source: "gitlab"})
	}
	if !errors.Is(err, gitlab.ErrNoToken) {
		slog.Warn("gitlab branch search failed", "project", project, "err", err)
	}
	recent, err := gitlab.RecentBranches(c.Context(), s.db, project, q)
	if err != nil {
		return err
	}
	return c.JSON(lookupResult[string]{Items: recent, Source: "patok", NeedsRelogin: s.auth.OAuthConfig() != nil})
}

// ---------------------------------------------------------------- admin routes

func (s *Server) upsertGroup(c *fiber.Ctx) error {
	var in patok.GroupInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	in.Slug = c.Params("slug")
	if err := s.svc.UpsertGroup(c.Context(), auth.CurrentUser(c).Username, in); err != nil {
		return err
	}
	return c.SendStatus(http.StatusNoContent)
}

// importServices takes {"<group slug>": ["path/to/project", {"project": ..., "kind": "be"}], ...}.
func (s *Server) importServices(c *fiber.Ctx) error {
	var in map[string][]patok.ServiceItem
	if err := json.Unmarshal(c.Body(), &in); err != nil {
		var pe *patok.Error
		if errors.As(err, &pe) {
			return pe
		}
		return bad(`JSON tidak valid: harus berbentuk {"<group>": ["group/path/project", ...]}`)
	}
	res, err := s.svc.ImportServices(c.Context(), auth.CurrentUser(c).Username, in)
	if err != nil {
		return err
	}
	return c.JSON(res)
}

func (s *Server) createEnv(c *fiber.Ctx) error {
	var in patok.EnvironmentInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	e, err := s.svc.CreateEnvironment(c.Context(), auth.CurrentUser(c).Username, in)
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(e)
}

func (s *Server) updateEnv(c *fiber.Ctx) error {
	var in patok.EnvironmentInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	e, err := s.svc.UpdateEnvironment(c.Context(), auth.CurrentUser(c).Username, c.Params("name"), in)
	if err != nil {
		return err
	}
	return c.JSON(e)
}

// ---------------------------------------------------------------- CI routes

func (s *Server) ciCheck(c *fiber.Ctx) error {
	var in patok.CICheckInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	res, err := s.svc.CICheck(c.Context(), in, s.auth.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(res)
}

func (s *Server) ciDeployment(c *fiber.Ctx) error {
	var in patok.DeploymentInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	d, err := s.svc.RecordDeployment(c.Context(), in)
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(d)
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
