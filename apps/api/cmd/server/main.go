package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // lets TZ=Asia/Jakarta work in a minimal container image

	"github.com/hafidzzakky/hantam/apps/api/internal/auth"
	"github.com/hafidzzakky/hantam/apps/api/internal/config"
	"github.com/hafidzzakky/hantam/apps/api/internal/db"
	"github.com/hafidzzakky/hantam/apps/api/internal/envlock"
	"github.com/hafidzzakky/hantam/apps/api/internal/httpapi"
	"github.com/hafidzzakky/hantam/apps/api/internal/notify"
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

	svc := envlock.NewService(pool, envlock.Policy{
		DefaultClaim:       cfg.DefaultClaim,
		MaxClaim:           cfg.MaxClaim,
		MaxClaimsPerGroup:  cfg.MaxClaimsPerGroup,
		ReminderBefore:     cfg.ReminderBefore,
		AllowIndefinite:    cfg.AllowIndefinite,
		IndefiniteReminder: cfg.IndefiniteReminder,
	}, notify.NewTeams(cfg.PublicURL), cfg.TeamsWebhookURL)
	go svc.RunSweeper(ctx, time.Minute)

	app := httpapi.New(svc, auth.New(cfg), cfg.WebDir)
	go func() {
		<-ctx.Done()
		_ = app.ShutdownWithTimeout(10 * time.Second)
	}()

	slog.Info("envlock listening", "port", cfg.Port, "auth", cfg.AuthMode)
	return app.Listen(":" + cfg.Port)
}
