// Package httpapi wires the HTTP routes onto the envlock service.
package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"

	"github.com/hafidzzakky/hantam/apps/api/internal/auth"
	"github.com/hafidzzakky/hantam/apps/api/internal/envlock"
)

type Server struct {
	svc  *envlock.Service
	auth *auth.Auth
}

func New(svc *envlock.Service, a *auth.Auth, webDir string) *fiber.App {
	app := fiber.New(fiber.Config{ErrorHandler: errorHandler, DisableStartupMessage: true})
	app.Use(recover.New())
	app.Use(logger.New(logger.Config{Next: func(c *fiber.Ctx) bool { return c.Path() == "/healthz" }}))

	s := &Server{svc: svc, auth: a}
	app.Get("/healthz", func(c *fiber.Ctx) error { return c.SendString("ok") })
	a.Routes(app)

	api := app.Group("/api", a.RequireUser, auth.RequireCSRF)
	api.Get("/me", s.me)
	api.Get("/groups", s.listGroups)
	api.Get("/environments", s.listEnvs)
	api.Get("/environments/:name", s.getEnv)
	api.Get("/environments/:name/history", s.history)
	api.Post("/environments/:name/claim", s.claim)
	api.Post("/environments/:name/extend", s.extend)
	api.Post("/environments/:name/release", s.release)
	api.Put("/environments/:name/members", s.members)

	admin := api.Group("/admin", a.RequireAdmin)
	admin.Put("/groups/:slug", s.upsertGroup)
	admin.Post("/environments", s.createEnv)
	admin.Patch("/environments/:name", s.updateEnv)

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
	var de *envlock.Error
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
	return &envlock.Error{Status: http.StatusBadRequest, Code: "invalid", Message: msg}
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
	Branch          string   `json:"branch"`
	Purpose         string   `json:"purpose"`
	Members         []string `json:"members"`
}

func (s *Server) claim(c *fiber.Ctx) error {
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	cl, err := s.svc.Claim(c.Context(), auth.CurrentUser(c).Username, c.Params("name"), envlock.ClaimInput{
		Duration: time.Duration(b.DurationMinutes) * time.Minute, Indefinite: b.Indefinite,
		Branch: b.Branch, Purpose: b.Purpose, Members: b.Members, Source: "web",
	})
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(cl)
}

func (s *Server) extend(c *fiber.Ctx) error {
	var b claimBody
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.Extend(c.Context(), u.Username, c.Params("name"), time.Duration(b.DurationMinutes)*time.Minute, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

func (s *Server) release(c *fiber.Ctx) error {
	u := auth.CurrentUser(c)
	if err := s.svc.Release(c.Context(), u.Username, c.Params("name"), u.IsAdmin); err != nil {
		return err
	}
	return c.SendStatus(http.StatusNoContent)
}

func (s *Server) members(c *fiber.Ctx) error {
	var b struct {
		Members []string `json:"members"`
	}
	if err := c.BodyParser(&b); err != nil {
		return bad("body tidak valid")
	}
	u := auth.CurrentUser(c)
	cl, err := s.svc.UpdateMembers(c.Context(), u.Username, c.Params("name"), b.Members, u.IsAdmin)
	if err != nil {
		return err
	}
	return c.JSON(cl)
}

// ---------------------------------------------------------------- admin routes

func (s *Server) upsertGroup(c *fiber.Ctx) error {
	var in envlock.GroupInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	in.Slug = c.Params("slug")
	if err := s.svc.UpsertGroup(c.Context(), auth.CurrentUser(c).Username, in); err != nil {
		return err
	}
	return c.SendStatus(http.StatusNoContent)
}

func (s *Server) createEnv(c *fiber.Ctx) error {
	var in envlock.EnvironmentInput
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
	var in envlock.EnvironmentInput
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
	var in envlock.CICheckInput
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
	var in envlock.DeploymentInput
	if err := c.BodyParser(&in); err != nil {
		return bad("body tidak valid")
	}
	d, err := s.svc.RecordDeployment(c.Context(), in)
	if err != nil {
		return err
	}
	return c.Status(http.StatusCreated).JSON(d)
}
