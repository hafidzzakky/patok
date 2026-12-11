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
		ReminderBefore: 30 * time.Minute, AllowIndefinite: true, IndefiniteReminder: 24 * time.Hour,
	}, nil, "")

	claim := func(user, env string, in patok.ClaimInput) error {
		_, err := svc.Claim(ctx, user, env, in)
		return err
	}
	claimMany := func(user, env string, in patok.ClaimInput) error {
		_, err := svc.ClaimMany(ctx, user, env, in)
		return err
	}
	merged := func(project, branch string) error {
		_, err := svc.ReleaseMerged(ctx, patok.MergeInput{Project: project, Branch: branch, MergedBy: "lead",
			URL: "https://gitlab.example/" + project + "/-/merge_requests/42", Ref: "!42"})
		return err
	}
	queue := func(user, env string, serviceID int) error {
		_, err := svc.JoinQueue(ctx, user, env, serviceID, serviceID == 0, "")
		return err
	}
	deploy := func(user, env, ref, project, status string) error {
		_, err := svc.RecordDeployment(ctx, patok.DeploymentInput{
			Env: env, User: user, Ref: ref, SHA: fmt.Sprintf("%x", time.Now().UnixNano())[:12],
			Project: project, Status: status,
		})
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
		deploy("citra", "dev-001", "feat/onboarding-v2", "minerva/frontend/web-portal", "success"),
		// A BE feature across two services: one claim, one session. BE has one holder per env
		// (shared database, migrations), so dimas holds dev-003's backend.
		claimMany("dimas", "dev-003", patok.ClaimInput{
			ServiceIDs: []int{services["minerva/backend/payment-svc"], services["minerva/backend/order-svc"]},
			Duration:   20 * time.Minute, Branch: "fix/refund-timeout", Members: []string{"irfan"},
			Ticket: "ITSM-1188"}),
		deploy("dimas", "dev-003", "fix/refund-timeout", "minerva/backend/payment-svc", "success"),
		deploy("citra", "dev-003", "main", "minerva/frontend/web-portal", "success"),
		// Frontend is one per env: gita holds dev-003's FE next to the BE claims.
		claimMany("gita", "dev-003", patok.ClaimInput{Lane: patok.LaneFE, Duration: 3 * time.Hour,
			Branch: "feat/checkout-ui", Ticket: "ITSM-1250"}),
		// dev-002 is free, but payment-svc still runs someone's old feature branch.
		deploy("andi", "dev-002", "main", "minerva/frontend/web-portal", "success"),
		deploy("andi", "dev-002", "develop", "minerva/backend/cart-svc", "success"),
		deploy("hana", "dev-002", "feat/coupon-v1", "minerva/backend/payment-svc", "success"),
		deploy("fajar", "dev-005", "v2.3.0", "minerva/backend/cart-svc", "success"),
		// A CI auto-claim: budi deployed cart-svc to dev-005 without claiming first.
		claim("budi", "dev-005", patok.ClaimInput{ServiceID: services["minerva/backend/cart-svc"],
			Branch: "feat/promo-banner", Purpose: "auto-claim dari pipeline", Source: "ci"}),
		deploy("budi", "dev-005", "feat/promo-banner", "minerva/backend/cart-svc", "failed"),
		deploy("budi", "dev-005", "feat/promo-banner", "minerva/backend/cart-svc", "success"),
		// A finished feature: its MR was merged, so the claim was released automatically.
		claim("fajar", "dev-004", patok.ClaimInput{ServiceID: services["minerva/backend/cart-svc"],
			Branch: "feat/coupon-v2", Purpose: "auto-claim dari pipeline", Source: "ci"}),
		deploy("fajar", "dev-004", "feat/coupon-v2", "minerva/backend/cart-svc", "success"),
		merged("minerva/backend/cart-svc", "feat/coupon-v2"),
		// People waiting: budi for citra's whole dev-001, hana for dev-003's backend (held by dimas).
		queue("budi", "dev-001", 0),
		queue("hana", "dev-003", services["minerva/backend/payment-svc"]),
		claim("lead", "dev-eva-001", patok.ClaimInput{WholeEnv: true, Duration: 8 * time.Hour, Branch: "release/2.14",
			Purpose: "Regression test sebelum rilis"}),
		claim("eka", "dev-eva-002", patok.ClaimInput{ServiceID: services["eva/backend/ledger-service"], Indefinite: true,
			Branch: "feat/eva-ledger", Purpose: "Sprint integrasi ledger EVA", Ticket: "EVA-88", Members: []string{"fajar", "gita"}}),
		deploy("gita", "dev-eva-002", "feat/eva-ledger", "eva/backend/ledger-service", "success"),
	}
	if err := errors.Join(steps...); err != nil {
		return err
	}
	fmt.Println("devseed: sample claims and deployments created")
	fmt.Println("devseed: dev-002, dev-004 and dev-eva-003..005 are free; dev-003 has dimas on the backend (two services) and gita on the frontend; dev-005 has budi's CI auto-claim; dev-002 has a leftover feature branch; log in as any username, e.g. andi")
	return nil
}
