// Command devseed fills a local database with sample services and claims, so the dashboard
// has something to show in dev mode. It only runs against a database with no claims yet, so it
// is safe to run on every `make dev`. Never point it at a shared database.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/hafidzzakky/patok/apps/api/internal/db"
	"github.com/hafidzzakky/patok/apps/api/internal/gitlab"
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
		AllowIndefinite: true,
	})

	claim := func(user, env string, in patok.ClaimInput) error {
		_, err := svc.Claim(ctx, user, env, in)
		return err
	}
	claimMany := func(user, env string, in patok.ClaimInput) error {
		_, err := svc.ClaimMany(ctx, user, env, in)
		return err
	}
	queue := func(user, env string, serviceID int) error {
		_, err := svc.JoinQueue(ctx, user, env, serviceID, serviceID == 0, "")
		return err
	}
	url2 := func(env, u string) error {
		_, err := svc.UpdateEnvironment(ctx, "devseed", env, patok.EnvironmentInput{URL: &u})
		return err
	}
	services := map[string]int{}
	service := func(group, project string) error {
		sv, err := svc.CreateService(ctx, "devseed", patok.ServiceInput{Group: group, Project: project})
		if err == nil {
			services[project] = sv.ID
		}
		return err
	}
	people := []gitlab.User{}
	for _, u := range []string{"andi", "budi", "citra", "dimas", "eka", "fajar", "gita", "lead", "hana", "irfan"} {
		people = append(people, gitlab.User{Username: u, Name: strings.ToUpper(u[:1]) + u[1:]})
	}

	steps := []error{
		gitlab.RememberUsers(ctx, pool, people...),
		service("minerva", "minerva/backend/payment-svc"),
		service("minerva", "minerva/backend/cart-svc"),
		service("minerva", "minerva/frontend/web-portal"),
		service("minerva", "minerva/backend/order-svc"),
		service("eva", "eva/backend/ledger-service"),
		service("eva", "eva/frontend/eva-web"),
		url2("dev-001", "https://dev-001.example.internal"),
		url2("dev-002", "https://dev-002.example.internal"),
		// FE locks a whole env.
		claim("citra", "dev-001", patok.ClaimInput{WholeEnv: true, ServiceID: services["minerva/frontend/web-portal"],
			Duration: 2 * time.Hour, Branch: "feat/onboarding-v2", Purpose: "UAT dengan PM",
			Ticket: "ITSM-1201", TicketURL: "https://planner.cloud.microsoft/webui/plan/minerva-sprint/view/board/task/onboarding-v2"}),
		// A BE feature across two services: one claim, one session. BE has one holder per env
		// (shared database, migrations), so dimas holds dev-003's backend.
		claimMany("dimas", "dev-003", patok.ClaimInput{
			ServiceIDs: []int{services["minerva/backend/payment-svc"], services["minerva/backend/order-svc"]},
			Duration:   20 * time.Minute, Branch: "fix/refund-timeout", Members: []string{"irfan"},
			Ticket: "ITSM-1188"}),
		// Frontend is one per env: gita holds dev-003's FE next to the BE claims.
		claimMany("gita", "dev-003", patok.ClaimInput{Lane: patok.LaneFE, Duration: 3 * time.Hour,
			Branch: "feat/checkout-ui", Ticket: "ITSM-1250"}),
		// A Backend claim that names no service: it holds every BE service of dev-005.
		claim("budi", "dev-005", patok.ClaimInput{Lane: patok.LaneBE, Branch: "feat/promo-banner",
			Purpose: "Promo banner lintas service"}),
		// People waiting: budi for citra's whole dev-001, hana for dev-003's backend (held by dimas).
		queue("budi", "dev-001", 0),
		queue("hana", "dev-003", services["minerva/backend/payment-svc"]),
		claim("lead", "dev-eva-001", patok.ClaimInput{WholeEnv: true, Duration: 8 * time.Hour, Branch: "release/2.14",
			Purpose: "Regression test sebelum rilis"}),
		claim("eka", "dev-eva-002", patok.ClaimInput{ServiceID: services["eva/backend/ledger-service"], Indefinite: true,
			Branch: "feat/eva-ledger", Purpose: "Sprint integrasi ledger EVA", Ticket: "EVA-88", Members: []string{"fajar", "gita"}}),
	}
	if err := errors.Join(steps...); err != nil {
		return err
	}
	fmt.Println("devseed: sample services and claims created")
	fmt.Println("devseed: dev-002, dev-004 and dev-eva-003..005 are free; dev-003 has dimas on the backend (two services) and gita on the frontend; dev-005 has budi on the whole backend; log in as any username, e.g. andi")
	return nil
}
