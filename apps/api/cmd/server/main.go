package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // lets TZ=Asia/Jakarta work in a minimal container image

	"golang.org/x/oauth2"

	"github.com/hafidzzakky/patok/apps/api/internal/auth"
	"github.com/hafidzzakky/patok/apps/api/internal/config"
	"github.com/hafidzzakky/patok/apps/api/internal/db"
	"github.com/hafidzzakky/patok/apps/api/internal/gitlab"
	"github.com/hafidzzakky/patok/apps/api/internal/httpapi"
	"github.com/hafidzzakky/patok/apps/api/internal/notify"
	"github.com/hafidzzakky/patok/apps/api/internal/patok"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	svc := patok.NewService(pool, patok.Policy{
		DefaultClaim:       cfg.DefaultClaim,
		MaxClaim:           cfg.MaxClaim,
		MaxClaimsPerGroup:  cfg.MaxClaimsPerGroup,
		ReminderBefore:     cfg.ReminderBefore,
		AllowIndefinite:    cfg.AllowIndefinite,
		IndefiniteReminder: cfg.IndefiniteReminder,
		BaseBranches:       cfg.BaseBranches,
		TicketURLTemplate:  cfg.TicketURLTemplate,
	}, notify.NewTeams(cfg.PublicURL, cfg.TicketURLTemplate), cfg.TeamsWebhookURL)
	go svc.RunSweeper(ctx, time.Minute)

	authn := auth.New(cfg)
	gl, err := gitlab.New(cfg.GitLabURL, authn.OAuthConfig(), pool, cfg.SessionSecret)
	if err != nil {
		return err
	}
	// Remember who signed in (name, GitLab avatar) and keep their token for user/branch search.
	authn.OnLogin = func(ctx context.Context, u auth.User, tok *oauth2.Token) error {
		if err := gitlab.RememberUsers(ctx, pool, gitlab.User{Username: u.Username, Name: u.Name, AvatarURL: u.AvatarURL}); err != nil {
			return err
		}
		if tok == nil {
			return nil
		}
		return gl.SaveToken(ctx, u.Username, tok)
	}
	app := httpapi.New(svc, authn, gl, pool, cfg.WebDir, cfg.GitLabWebhookSecret)
	go func() {
		<-ctx.Done()
		_ = app.ShutdownWithTimeout(10 * time.Second)
	}()

	slog.Info("patok listening", "port", cfg.Port, "auth", cfg.AuthMode)
	return app.Listen(":" + cfg.Port)
}
