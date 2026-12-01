// Command devseed fills a local database with sample claims and deployments, so the dashboard
// has something to show in dev mode. It only runs against a database with no claims yet, so it
// is safe to run on every `make dev`. Never point it at a shared database.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"github.com/hafidzzakky/patok/apps/api/internal/db"
	"github.com/hafidzzakky/patok/apps/api/internal/patok"
)

func main() {
	if err := run(); err != nil {
		slog.Error("devseed", "err", err)
		os.Exit(1)
	}
}

func run() error {
	ctx := context.Background()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		url = "postgres://patok:patok@localhost:5432/patok?sslmode=disable"
	}
	pool, err := db.Open(ctx, url)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	var claims int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM claims`).Scan(&claims); err != nil {
		return err
	}
	if claims > 0 {
		fmt.Println("devseed: database already has claims, nothing to do (make reset-db to start over)")
		return nil
	}

	svc := patok.NewService(pool, patok.Policy{
		DefaultClaim: 4 * time.Hour, MaxClaim: 12 * time.Hour, MaxClaimsPerGroup: 2,
		ReminderBefore: 30 * time.Minute, AllowIndefinite: true, IndefiniteReminder: 24 * time.Hour,
	}, nil, "")

	claim := func(user, env string, in patok.ClaimInput) error {
		_, err := svc.Claim(ctx, user, env, in)
		return err
	}
	deploy := func(user, env, ref, project, status string) error {
		_, err := svc.RecordDeployment(ctx, patok.DeploymentInput{
			Env: env, User: user, Ref: ref, SHA: fmt.Sprintf("%x", time.Now().UnixNano())[:12],
			Project: project, PipelineURL: "", Status: status,
		})
		return err
	}
	url2 := func(env, u string) error {
		_, err := svc.UpdateEnvironment(ctx, "devseed", env, patok.EnvironmentInput{URL: &u})
		return err
	}

	steps := []error{
		url2("dev-001", "https://dev-001.example.internal"),
		url2("dev-002", "https://dev-002.example.internal"),
		claim("citra", "dev-001", patok.ClaimInput{Duration: 2 * time.Hour, Branch: "feat/onboarding-v2", Purpose: "UAT dengan PM"}),
		deploy("citra", "dev-001", "feat/onboarding-v2", "minerva/web-portal", "success"),
		claim("dimas", "dev-004", patok.ClaimInput{Duration: 20 * time.Minute, Branch: "fix/login-timeout"}),
		claim("budi", "dev-005", patok.ClaimInput{Branch: "feat/promo-banner", Purpose: "auto-claim dari pipeline", Source: "ci"}),
		deploy("budi", "dev-005", "feat/promo-banner", "minerva/promo-svc", "failed"),
		deploy("budi", "dev-005", "feat/promo-banner", "minerva/promo-svc", "success"),
		claim("lead", "dev-eva-001", patok.ClaimInput{Duration: 8 * time.Hour, Branch: "release/2.14", Purpose: "Regression test sebelum rilis"}),
		claim("eka", "dev-eva-002", patok.ClaimInput{Indefinite: true, Branch: "feat/eva-ledger",
			Purpose: "Sprint integrasi ledger EVA", Members: []string{"fajar", "gita"}}),
		deploy("gita", "dev-eva-002", "feat/eva-ledger", "eva/ledger-service", "success"),
	}
	if err := errors.Join(steps...); err != nil {
		return err
	}
	fmt.Println("devseed: sample claims and deployments created")
	fmt.Println("devseed: free envs: dev-002, dev-003, dev-eva-003..005; log in as any username, e.g. andi")
	return nil
}
