package patok_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hafidzzakky/patok/apps/api/internal/db"
	"github.com/hafidzzakky/patok/apps/api/internal/patok"
)

// These are integration tests against a real Postgres. Set TEST_DATABASE_URL to run them, e.g.
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/patok_test?sslmode=disable go test ./...
// The database is wiped for every test.

type recorder struct {
	mu     sync.Mutex
	events []patok.Event
}

func (r *recorder) Notify(_ context.Context, _ string, ev patok.Event) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, ev)
}

type clock struct{ t time.Time }

func (c *clock) now() time.Time      { return c.t }
func (c *clock) add(d time.Duration) { c.t = c.t.Add(d) }

func setup(t *testing.T) (*patok.Service, *clock, *recorder) {
	t.Helper()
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
	rec := &recorder{}
	svc := patok.NewService(pool, patok.Policy{
		DefaultClaim: 4 * time.Hour, MaxClaim: 12 * time.Hour, MaxClaimsPerGroup: 2, ReminderBefore: 30 * time.Minute,
		AllowIndefinite: true, IndefiniteReminder: 24 * time.Hour,
		BaseBranches: map[string]bool{"main": true, "develop": true},
	}, rec, "https://example.invalid/webhook")
	clk := &clock{t: time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)}
	svc.Now = clk.now
	return svc, clk, rec
}

func code(err error) string {
	var de *patok.Error
	if errors.As(err, &de) {
		return de.Code
	}
	if err != nil {
		return "other:" + err.Error()
	}
	return ""
}

func TestSeededEnvironments(t *testing.T) {
	svc, _, _ := setup(t)
	envs, err := svc.ListEnvironments(context.Background(), "", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(envs) != 10 {
		t.Fatalf("want 10 seeded envs, got %d", len(envs))
	}
	eva, _ := svc.ListEnvironments(context.Background(), "eva", false)
	if len(eva) != 5 || eva[0].Name != "dev-eva-001" {
		t.Fatalf("unexpected eva envs: %+v", eva)
	}
}

func TestClaimConflictReleaseFlow(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()

	c, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{WholeEnv: true, Branch: "feat/payment"})
	if err != nil {
		t.Fatal(err)
	}
	if got := c.ExpiresAt.Sub(c.StartedAt); got != 4*time.Hour {
		t.Fatalf("default duration: got %v", got)
	}

	if _, err := svc.Claim(ctx, "budi", "dev-001", patok.ClaimInput{WholeEnv: true}); code(err) != "env_held" {
		t.Fatalf("budi claim: want env_held, got %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{WholeEnv: true}); code(err) != "already_yours" {
		t.Fatalf("andi re-claim: want already_yours, got %v", err)
	}
	if err := releaseEnv(ctx, svc, "budi", "dev-001", false); code(err) != "forbidden" {
		t.Fatalf("budi release: want forbidden, got %v", err)
	}
	if err := releaseEnv(ctx, svc, "andi", "dev-001", false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", patok.ClaimInput{WholeEnv: true}); err != nil {
		t.Fatalf("budi claim after release: %v", err)
	}
	// Admin can release someone else's claim.
	if err := releaseEnv(ctx, svc, "lead", "dev-001", true); err != nil {
		t.Fatal(err)
	}
	h, _ := svc.History(ctx, "dev-001", 10)
	if len(h.Claims) != 2 || *h.Claims[0].ReleaseReason != "admin" || *h.Claims[1].ReleaseReason != "released" {
		t.Fatalf("history: %+v", h.Claims)
	}
}

func TestExpiryFreesEnvAndSweepNotifies(t *testing.T) {
	svc, clk, rec := setup(t)
	ctx := context.Background()

	if _, err := svc.Claim(ctx, "andi", "dev-002", patok.ClaimInput{WholeEnv: true, Duration: time.Hour}); err != nil {
		t.Fatal(err)
	}
	clk.add(40 * time.Minute)
	if err := svc.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	clk.add(time.Minute)
	if err := svc.Sweep(ctx); err != nil { // reminder must fire only once
		t.Fatal(err)
	}
	clk.add(30 * time.Minute)

	// Even before the sweeper runs, an expired claim no longer blocks anyone.
	e, _ := svc.GetEnvironment(ctx, "dev-002")
	if len(e.Claims) != 0 {
		t.Fatalf("expired claim still shown: %+v", e.Claims)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-002", patok.ClaimInput{WholeEnv: true}); err != nil {
		t.Fatalf("claim after expiry: %v", err)
	}

	time.Sleep(50 * time.Millisecond) // notifications are async
	rec.mu.Lock()
	defer rec.mu.Unlock()
	var reminders int
	for _, ev := range rec.events {
		if ev.Kind == patok.EventExpiring {
			reminders++
		}
	}
	if reminders != 1 {
		t.Fatalf("want exactly 1 reminder, got %d (%+v)", reminders, rec.events)
	}
}

func TestExtendIsCapped(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	c, _ := svc.Claim(ctx, "andi", "dev-003", patok.ClaimInput{WholeEnv: true, Duration: 10 * time.Hour})
	ext, err := svc.Extend(ctx, "andi", heldID(ctx, svc, "dev-003"), 10*time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	if want := c.StartedAt.Add(12 * time.Hour); !ext.ExpiresAt.Equal(want) {
		t.Fatalf("extend cap: got %v want %v", ext.ExpiresAt, want)
	}
	if _, err := svc.Extend(ctx, "budi", heldID(ctx, svc, "dev-003"), time.Hour, false); code(err) != "forbidden" {
		t.Fatalf("budi extend: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-004", patok.ClaimInput{WholeEnv: true, Duration: 13 * time.Hour}); code(err) != "invalid" {
		t.Fatalf("over max: %v", err)
	}
}

func TestPerUserLimitIsPerGroup(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	for _, env := range []string{"dev-001", "dev-002"} {
		if _, err := svc.Claim(ctx, "andi", env, patok.ClaimInput{WholeEnv: true}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.Claim(ctx, "andi", "dev-003", patok.ClaimInput{WholeEnv: true}); code(err) != "limit_reached" {
		t.Fatalf("third minerva claim: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-eva-001", patok.ClaimInput{WholeEnv: true}); err != nil {
		t.Fatalf("eva claim should be allowed: %v", err)
	}
}

func TestCICheck(t *testing.T) {
	svc, _, rec := setup(t)
	ctx := context.Background()
	isAdmin := func(u string) bool { return u == "lead" }

	// Free env → auto-claimed for the deployer.
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-005", User: "andi", Ref: "feat/x"}, isAdmin)
	if err != nil || res.Action != "auto_claimed" || res.Claim.Source != "ci" || res.Claim.Branch != "feat/x" {
		t.Fatalf("auto claim: %+v %v", res, err)
	}
	// Same user → allowed.
	res, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-005", User: "Andi"}, isAdmin)
	if err != nil || res.Action != "owned" {
		t.Fatalf("owner: %+v %v", res, err)
	}
	// Someone else → denied, with the holder in the message.
	_, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-005", User: "budi"}, isAdmin)
	var de *patok.Error
	if !errors.As(err, &de) || de.Code != "env_held" || de.Claim.Username != "andi" {
		t.Fatalf("other user: %v", err)
	}
	// Force by a non-admin → denied.
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-005", User: "budi", Force: true}, isAdmin); code(err) != "forbidden" {
		t.Fatalf("non-admin force: %v", err)
	}
	// Force by admin → allowed, claim untouched, Teams warned.
	res, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-005", User: "lead", Force: true}, isAdmin)
	if err != nil || res.Action != "forced" || res.Claim.Username != "andi" {
		t.Fatalf("admin force: %+v %v", res, err)
	}
	// Unknown env.
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-999", User: "andi"}, isAdmin); code(err) != "not_found" {
		t.Fatalf("unknown env: %v", err)
	}

	if _, err := svc.RecordDeployment(ctx, patok.DeploymentInput{Env: "dev-005", User: "andi", Ref: "feat/x", SHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	e, _ := svc.GetEnvironment(ctx, "dev-005")
	if e.LastDeployment == nil || e.LastDeployment.SHA != "abc" {
		t.Fatalf("last deployment: %+v", e.LastDeployment)
	}

	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	defer rec.mu.Unlock()
	var forced bool
	for _, ev := range rec.events {
		forced = forced || ev.Kind == patok.EventForced
	}
	if !forced {
		t.Fatal("expected a forced-deploy notification")
	}
}

func TestConcurrentClaimsOnlyOneWins(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	users := []string{"u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"}
	var wg sync.WaitGroup
	var mu sync.Mutex
	wins := 0
	for _, u := range users {
		wg.Add(1)
		go func(u string) {
			defer wg.Done()
			if _, err := svc.Claim(ctx, u, "dev-eva-002", patok.ClaimInput{WholeEnv: true}); err == nil {
				mu.Lock()
				wins++
				mu.Unlock()
			} else if c := code(err); c != "env_held" {
				t.Errorf("%s: unexpected error %v", u, err)
			}
		}(u)
	}
	wg.Wait()
	if wins != 1 {
		t.Fatalf("want exactly 1 winner, got %d", wins)
	}
}

func TestAdminManageEnvironments(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	if err := svc.UpsertGroup(ctx, "lead", patok.GroupInput{Slug: "athena", Name: "Athena"}); err != nil {
		t.Fatal(err)
	}
	g := "athena"
	e, err := svc.CreateEnvironment(ctx, "lead", patok.EnvironmentInput{Name: "dev-athena-001", Group: &g})
	if err != nil || e.Namespace != "dev-athena-001" || e.Group != "athena" {
		t.Fatalf("create: %+v %v", e, err)
	}
	if _, err := svc.CreateEnvironment(ctx, "lead", patok.EnvironmentInput{Name: "dev-athena-001", Group: &g}); code(err) != "exists" {
		t.Fatalf("duplicate: %v", err)
	}
	off := false
	if _, err := svc.UpdateEnvironment(ctx, "lead", "dev-athena-001", patok.EnvironmentInput{Active: &off}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-athena-001", patok.ClaimInput{WholeEnv: true}); code(err) != "forbidden" {
		t.Fatalf("claim inactive: %v", err)
	}
	active, _ := svc.ListEnvironments(ctx, "athena", false)
	all, _ := svc.ListEnvironments(ctx, "athena", true)
	if len(active) != 0 || len(all) != 1 {
		t.Fatalf("inactive filtering: %d %d", len(active), len(all))
	}
}

func TestIndefiniteClaim(t *testing.T) {
	svc, clk, rec := setup(t)
	ctx := context.Background()

	if _, err := svc.Claim(ctx, "andi", "dev-003", patok.ClaimInput{WholeEnv: true, Indefinite: true}); code(err) != "invalid" {
		t.Fatalf("indefinite without purpose: %v", err)
	}
	c, err := svc.Claim(ctx, "andi", "dev-003", patok.ClaimInput{WholeEnv: true, Indefinite: true, Purpose: "integrasi payment gateway",
		Members: []string{"@budi", "Budi", " citra ", "andi", ""}})
	if err != nil {
		t.Fatal(err)
	}
	if c.ExpiresAt != nil || !c.Indefinite {
		t.Fatalf("expected no expiry: %+v", c)
	}
	if len(c.Members) != 2 || c.Members[0] != "budi" || c.Members[1] != "citra" {
		t.Fatalf("members not cleaned: %v", c.Members)
	}
	if _, err := svc.Extend(ctx, "andi", heldID(ctx, svc, "dev-003"), time.Hour, false); code(err) != "invalid" {
		t.Fatalf("extend indefinite: %v", err)
	}

	// A week later it is still held, and the holder got one reminder per day.
	for i := 0; i < 7*24; i++ {
		clk.add(time.Hour)
		if err := svc.Sweep(ctx); err != nil {
			t.Fatal(err)
		}
	}
	e, _ := svc.GetEnvironment(ctx, "dev-003")
	if len(e.Claims) != 1 || e.Claims[0].Username != "andi" {
		t.Fatalf("indefinite claim disappeared: %+v", e.Claims)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	var still int
	for _, ev := range rec.events {
		if ev.Kind == patok.EventStillHeld {
			still++
		}
	}
	rec.mu.Unlock()
	if still != 7 {
		t.Fatalf("want 7 daily reminders, got %d", still)
	}

	// Counts toward the per-user limit like any other claim.
	if _, err := svc.Claim(ctx, "andi", "dev-004", patok.ClaimInput{WholeEnv: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-005", patok.ClaimInput{WholeEnv: true}); code(err) != "limit_reached" {
		t.Fatalf("limit with indefinite: %v", err)
	}

	// Only manual release frees it.
	if err := releaseEnv(ctx, svc, "andi", "dev-003", false); err != nil {
		t.Fatal(err)
	}
	if e, _ := svc.GetEnvironment(ctx, "dev-003"); len(e.Claims) != 0 {
		t.Fatal("still held after release")
	}
}

func TestIndefiniteDisabledByPolicy(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	svc, _, _ := setup(t)
	pool, _ := pgxpool.New(context.Background(), url)
	defer pool.Close()
	off := patok.NewService(pool, patok.Policy{DefaultClaim: time.Hour, MaxClaim: 2 * time.Hour, MaxClaimsPerGroup: 2}, nil, "")
	_ = svc
	if _, err := off.Claim(context.Background(), "andi", "dev-001", patok.ClaimInput{WholeEnv: true, Indefinite: true, Purpose: "x"}); code(err) != "forbidden" {
		t.Fatalf("want forbidden, got %v", err)
	}
}

func TestMembersCanDeploy(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	isAdmin := func(string) bool { return false }

	if _, err := svc.Claim(ctx, "andi", "dev-eva-002", patok.ClaimInput{WholeEnv: true, Indefinite: true, Purpose: "sprint EVA",
		Members: []string{"budi"}}); err != nil {
		t.Fatal(err)
	}
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-eva-002", User: "BUDI"}, isAdmin)
	if err != nil || res.Action != "owned" {
		t.Fatalf("member deploy: %+v %v", res, err)
	}
	_, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-eva-002", User: "citra"}, isAdmin)
	var de *patok.Error
	if !errors.As(err, &de) || de.Code != "env_held" {
		t.Fatalf("non-member: %v", err)
	}
	for _, want := range []string{"tanpa batas waktu", "sprint EVA", "@budi"} {
		if !strings.Contains(de.Message, want) {
			t.Fatalf("message %q missing %q", de.Message, want)
		}
	}

	// Only the holder (or admin) edits members.
	if _, err := svc.UpdateMembers(ctx, "budi", heldID(ctx, svc, "dev-eva-002"), []string{"budi", "citra"}, false); code(err) != "forbidden" {
		t.Fatalf("member editing members: %v", err)
	}
	if _, err := svc.UpdateMembers(ctx, "andi", heldID(ctx, svc, "dev-eva-002"), []string{"budi", "citra"}, false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-eva-002", User: "citra"}, isAdmin); err != nil {
		t.Fatalf("citra after being added: %v", err)
	}
	if _, err := svc.UpdateMembers(ctx, "andi", heldID(ctx, svc, "dev-eva-002"), []string{"bad user!"}, false); code(err) != "invalid" {
		t.Fatalf("invalid member: %v", err)
	}
}

// heldID returns the id of the first open claim on env (0 when there is none).
func heldID(ctx context.Context, svc *patok.Service, env string) int64 {
	e, err := svc.GetEnvironment(ctx, env)
	if err != nil || len(e.Claims) == 0 {
		return 0
	}
	return e.Claims[0].ID
}

func releaseEnv(ctx context.Context, svc *patok.Service, actor, env string, isAdmin bool) error {
	_, err := svc.Release(ctx, actor, heldID(ctx, svc, env), isAdmin)
	return err
}

func TestServiceClaims(t *testing.T) {
	svc, _, rec := setup(t)
	ctx := context.Background()
	isAdmin := func(u string) bool { return u == "lead" }

	pay, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	if err != nil || pay.Name != "payment-svc" {
		t.Fatalf("create service: %+v %v", pay, err)
	}
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})
	if _, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"}); code(err) != "exists" {
		t.Fatalf("duplicate service: %v", err)
	}
	if _, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "no-slash"}); code(err) != "invalid" {
		t.Fatalf("bad project path: %v", err)
	}

	// One BE holder per env (shared database, migrations): andi may add services, budi may not.
	a, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{ServiceID: pay.ID, Branch: "feat/refund"})
	if err != nil || a.WholeEnv || a.Service == nil || a.Service.Name != "payment-svc" {
		t.Fatalf("service claim: %+v %v", a, err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", patok.ClaimInput{ServiceID: cart.ID}); code(err) != "env_held" ||
		!strings.Contains(err.Error(), "backend dev-001") || !strings.Contains(err.Error(), "migrasi") {
		t.Fatalf("second BE holder on same env: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{ServiceID: cart.ID}); err != nil {
		t.Fatalf("holder adds a BE service: %v", err)
	}
	// Same service is held; whole env cannot be taken while services are held.
	if _, err := svc.Claim(ctx, "citra", "dev-001", patok.ClaimInput{ServiceID: pay.ID}); code(err) != "env_held" {
		t.Fatalf("same service: %v", err)
	}
	if _, err := svc.Claim(ctx, "citra", "dev-001", patok.ClaimInput{WholeEnv: true}); code(err) != "env_held" {
		t.Fatalf("whole env over services: %v", err)
	}
	if _, err := svc.Claim(ctx, "citra", "dev-001", patok.ClaimInput{}); code(err) != "invalid" {
		t.Fatalf("no scope: %v", err)
	}
	e, _ := svc.GetEnvironment(ctx, "dev-001")
	if len(e.Claims) != 2 {
		t.Fatalf("want 2 open claims, got %+v", e.Claims)
	}

	// CI: deploying payment-svc is the holder's; another BE project by someone else is denied;
	// a new FE project is registered and auto-claimed as its own service.
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Project: "minerva/backend/payment-svc"}, isAdmin)
	if err != nil || res.Action != "owned" {
		t.Fatalf("owner deploy: %+v %v", res, err)
	}
	_, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "budi", Project: "minerva/backend/order-svc"}, isAdmin)
	var de *patok.Error
	if !errors.As(err, &de) || de.Code != "env_held" || !strings.Contains(de.Message, "@andi") {
		t.Fatalf("other BE project while andi holds the BE lane: %v", err)
	}
	res, err = svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "citra", Project: "minerva/frontend/portal", Ref: "feat/x"}, isAdmin)
	if err != nil || res.Action != "auto_claimed" || res.Claim.WholeEnv || res.Claim.Service.Name != "portal" {
		t.Fatalf("auto-claim new service: %+v %v", res, err)
	}
	list, _ := svc.ListServices(ctx, "minerva")
	ci := 0
	for _, sv := range list {
		if sv.Source == "ci" {
			ci++
		}
	}
	// order-svc (denied, but registered on first sight) and portal came from CI.
	if len(list) != 4 || ci != 2 {
		t.Fatalf("auto-registered service: %+v", list)
	}

	// A whole-env claim blocks every service, and CI for any project.
	if _, err := svc.Release(ctx, "andi", a.ID, false); err != nil {
		t.Fatal(err)
	}
	for _, c := range func() []patok.Claim { e, _ := svc.GetEnvironment(ctx, "dev-001"); return e.Claims }() {
		if _, err := svc.Release(ctx, "lead", c.ID, true); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.Claim(ctx, "eka", "dev-001", patok.ClaimInput{WholeEnv: true, ServiceID: pay.ID}); err != nil {
		t.Fatalf("whole env with service context: %v", err)
	}
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Project: "minerva/backend/cart-svc"}, isAdmin); code(err) != "env_held" {
		t.Fatalf("CI under whole-env claim: %v", err)
	}
	if err := svc.DeleteService(ctx, "lead", pay.ID); code(err) != "in_use" {
		t.Fatalf("delete in-use service: %v", err)
	}

	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	defer rec.mu.Unlock()
	found := false
	for _, ev := range rec.events {
		found = found || (ev.Kind == patok.EventClaimed && ev.Claim != nil && ev.Claim.Scope(ev.Env) == "dev-001 (payment-svc)")
	}
	if !found {
		t.Fatal("expected a claimed event scoped to dev-001 (payment-svc)")
	}
}

func TestLimitCountsEnvsNotServices(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	var ids []int
	for _, p := range []string{"minerva/a/one", "minerva/a/two", "minerva/a/three"} {
		sv, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: p})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, sv.ID)
	}
	// Three services in dev-001 and one in dev-002 = 2 envs, within the limit of 2.
	for _, id := range ids {
		if _, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{ServiceID: id}); err != nil {
			t.Fatalf("service %d: %v", id, err)
		}
	}
	if _, err := svc.Claim(ctx, "andi", "dev-002", patok.ClaimInput{ServiceID: ids[0]}); err != nil {
		t.Fatalf("second env: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-003", patok.ClaimInput{ServiceID: ids[0]}); code(err) != "limit_reached" {
		t.Fatalf("third env: %v", err)
	}
}

func TestMultiServiceSession(t *testing.T) {
	svc, clk, rec := setup(t)
	ctx := context.Background()
	isAdmin := func(u string) bool { return u == "lead" }
	mk := func(p string) *patok.AppService {
		sv, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: p})
		if err != nil {
			t.Fatal(err)
		}
		return sv
	}
	pay, cart, order := mk("minerva/backend/payment-svc"), mk("minerva/backend/cart-svc"), mk("minerva/backend/order-svc")

	// One claim, two services, one Teams message naming both.
	list, err := svc.ClaimMany(ctx, "andi", "dev-001", patok.ClaimInput{ServiceIDs: []int{pay.ID, cart.ID, pay.ID},
		Duration: time.Hour, Branch: "feat/refund", Members: []string{"hana"}})
	if err != nil || len(list) != 2 {
		t.Fatalf("multi claim: %+v %v", list, err)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	last := rec.events[len(rec.events)-1]
	rec.mu.Unlock()
	if last.Kind != patok.EventClaimed || last.Scope() != "dev-001 (payment-svc, cart-svc)" {
		t.Fatalf("combined event: %+v scope=%q", last.Kind, last.Scope())
	}
	// A taken service in the list fails the whole claim.
	if _, err := svc.ClaimMany(ctx, "budi", "dev-001", patok.ClaimInput{ServiceIDs: []int{order.ID, cart.ID}}); code(err) != "env_held" {
		t.Fatalf("partly taken: %v", err)
	}
	if e, _ := svc.GetEnvironment(ctx, "dev-001"); len(e.Claims) != 2 {
		t.Fatalf("nothing of budi's should be created: %d claims", len(e.Claims))
	}

	// CI deploy of a third service joins the session: same end time (the later one) and members.
	clk.add(30 * time.Minute)
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Project: "minerva/backend/order-svc", Ref: "feat/refund"}, isAdmin)
	if err != nil || res.Action != "auto_claimed" {
		t.Fatalf("ci join: %+v %v", res, err)
	}
	e, _ := svc.GetEnvironment(ctx, "dev-001")
	want := clk.t.Add(4 * time.Hour) // default 4h from now is later than the 1h web claim
	for _, c := range e.Claims {
		if !c.ExpiresAt.Equal(want) || len(c.Members) != 1 || c.Members[0] != "hana" {
			t.Fatalf("session not aligned: %s until %v members %v (want %v)", c.Service.Name, c.ExpiresAt, c.Members, want)
		}
	}
	// hana (member) may deploy the auto-claimed service too.
	if res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "hana", Project: "minerva/backend/order-svc"}, isAdmin); err != nil || res.Action != "owned" {
		t.Fatalf("member on joined service: %+v %v", res, err)
	}

	// Session actions: only holder or admin; extend moves all together; members on all.
	if _, err := svc.ExtendSession(ctx, "budi", "dev-001", "andi", time.Hour, false); code(err) != "forbidden" {
		t.Fatalf("budi extends andi: %v", err)
	}
	ext, err := svc.ExtendSession(ctx, "andi", "dev-001", "", time.Hour, false)
	if err != nil || len(ext) != 3 || !ext[0].ExpiresAt.Equal(want.Add(time.Hour)) {
		t.Fatalf("extend session: %+v %v", ext, err)
	}
	if _, err := svc.UpdateSessionMembers(ctx, "andi", "dev-001", "", []string{"irfan"}, false); err != nil {
		t.Fatal(err)
	}
	e, _ = svc.GetEnvironment(ctx, "dev-001")
	for _, c := range e.Claims {
		if len(c.Members) != 1 || c.Members[0] != "irfan" {
			t.Fatalf("members not set on all: %v", c.Members)
		}
	}
	rel, err := svc.ReleaseSession(ctx, "lead", "dev-001", "andi", true)
	if err != nil || len(rel) != 3 {
		t.Fatalf("admin release session: %d %v", len(rel), err)
	}
	if e, _ := svc.GetEnvironment(ctx, "dev-001"); len(e.Claims) != 0 {
		t.Fatalf("env should be free: %+v", e.Claims)
	}
	if _, err := svc.ReleaseSession(ctx, "andi", "dev-001", "", false); code(err) != "not_held" {
		t.Fatalf("nothing left: %v", err)
	}
	if _, err := svc.ClaimMany(ctx, "andi", "dev-001", patok.ClaimInput{WholeEnv: true, ServiceIDs: []int{pay.ID, cart.ID}}); code(err) != "invalid" {
		t.Fatalf("whole env with two services: %v", err)
	}
}

func TestRunningVersions(t *testing.T) {
	svc, clk, _ := setup(t)
	ctx := context.Background()
	isAdmin := func(string) bool { return false }
	deploy := func(user, project, ref, status string) {
		t.Helper()
		if _, err := svc.RecordDeployment(ctx, patok.DeploymentInput{Env: "dev-002", User: user, Project: project, Ref: ref, SHA: "abc", Status: status}); err != nil {
			t.Fatal(err)
		}
		clk.add(time.Minute)
	}
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-002", User: "budi", Project: "minerva/backend/payment-svc", Ref: "feat/refund"}, isAdmin); err != nil {
		t.Fatal(err)
	}
	deploy("budi", "minerva/backend/payment-svc", "feat/refund", "success")
	deploy("budi", "minerva/backend/payment-svc", "feat/broken", "failed") // failed deploys don't change what runs
	deploy("citra", "minerva/frontend/web-portal", "main", "success")
	deploy("dimas", "minerva/backend/cart-svc", "v2.3.0", "success")

	e, err := svc.GetEnvironment(ctx, "dev-002")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]patok.Running{}
	for _, r := range e.Running {
		got[r.Name] = r
	}
	if len(got) != 3 || got["payment-svc"].Deploy.Ref != "feat/refund" || got["payment-svc"].Service == nil {
		t.Fatalf("running: %+v", e.Running)
	}
	if !got["payment-svc"].FeatureBranch || got["payment-svc"].Dirty {
		t.Fatalf("held feature branch should not be dirty: %+v", got["payment-svc"])
	}
	if got["web-portal"].FeatureBranch || got["cart-svc"].FeatureBranch {
		t.Fatalf("main and release tags are base: %+v", e.Running)
	}
	if _, err := svc.ReleaseSession(ctx, "budi", "dev-002", "", false); err != nil {
		t.Fatal(err)
	}
	e, _ = svc.GetEnvironment(ctx, "dev-002")
	for _, r := range e.Running {
		if r.Name == "payment-svc" && !r.Dirty {
			t.Fatalf("released feature branch should be dirty: %+v", r)
		}
	}
}

func TestServiceKind(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	cases := map[string]string{
		"minerva/backend/payment-svc": "be", "minerva/frontend/web-portal": "fe",
		"eva/eva-web": "fe", "eva/ledger-service": "be", "eva/tools/migrator": "other",
	}
	for project, want := range cases {
		sv, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: project})
		if err != nil || sv.Kind != want {
			t.Fatalf("%s: kind %q, want %q (%v)", project, sv.Kind, want, err)
		}
	}
	// CI-registered services are guessed too; admins can correct the guess.
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Project: "minerva/frontend/admin-console"}, func(string) bool { return false })
	if err != nil || res.Claim.Service.Kind != "fe" {
		t.Fatalf("ci service kind: %+v %v", res, err)
	}
	be := "be"
	up, err := svc.UpdateService(ctx, "lead", res.Claim.Service.ID, patok.ServiceUpdate{Kind: &be})
	if err != nil || up.Kind != "be" {
		t.Fatalf("update kind: %+v %v", up, err)
	}
	bad := "mobile"
	if _, err := svc.UpdateService(ctx, "lead", up.ID, patok.ServiceUpdate{Kind: &bad}); code(err) != "invalid" {
		t.Fatalf("bad kind: %v", err)
	}
}

func TestQueue(t *testing.T) {
	svc, clk, rec := setup(t)
	ctx := context.Background()
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})

	if _, err := svc.JoinQueue(ctx, "budi", "dev-001", pay.ID, false, ""); code(err) != "free" {
		t.Fatalf("queue for a free service: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{ServiceID: pay.ID, Duration: time.Hour, Members: []string{"hana"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinQueue(ctx, "hana", "dev-001", pay.ID, false, ""); code(err) != "already_yours" {
		t.Fatalf("member queues: %v", err)
	}
	b, err := svc.JoinQueue(ctx, "budi", "dev-001", pay.ID, false, "")
	if err != nil || b.Position != 1 {
		t.Fatalf("budi joins: %+v %v", b, err)
	}
	if _, err := svc.JoinQueue(ctx, "budi", "dev-001", pay.ID, false, ""); code(err) != "already_queued" {
		t.Fatalf("double join: %v", err)
	}
	c, _ := svc.JoinQueue(ctx, "citra", "dev-001", pay.ID, false, "")
	d, _ := svc.JoinQueue(ctx, "dimas", "dev-001", 0, true, "") // waits for the whole env
	if c.Position != 2 || d.Position != 1 {
		t.Fatalf("positions: citra %d, dimas %d", c.Position, d.Position)
	}
	// Queuing for a BE service waits for the BE lane (one holder per env).
	if b.Scope() != "dev-001 (Backend)" || !b.BE {
		t.Fatalf("budi waits for the BE lane: %+v", b)
	}
	if _, err := svc.JoinQueue(ctx, "budi", "dev-001", cart.ID, false, ""); code(err) != "already_queued" {
		t.Fatalf("another BE service is the same lane: %v", err)
	}
	// Someone else's claim on the FE lane doesn't help dimas (whole env).
	if _, err := svc.Claim(ctx, "eka", "dev-001", patok.ClaimInput{Lane: patok.LaneFE}); err != nil {
		t.Fatal(err)
	}
	e, _ := svc.GetEnvironment(ctx, "dev-001")
	if len(e.Queue) != 3 || e.Queue[0].Username != "budi" {
		t.Fatalf("env queue: %+v", e.Queue)
	}

	turns := func() []string {
		time.Sleep(50 * time.Millisecond)
		rec.mu.Lock()
		defer rec.mu.Unlock()
		var out []string
		for _, ev := range rec.events {
			if ev.Kind == patok.EventQueueTurn {
				out = append(out, ev.Actor+" "+ev.Ref)
			}
		}
		return out
	}
	// andi releases payment-svc: only budi (first) is told; citra waits for her turn.
	if err := releaseEnvService(ctx, svc, "andi", "dev-001"); err != nil {
		t.Fatal(err)
	}
	if got := turns(); len(got) != 1 || got[0] != "budi dev-001 (Backend)" {
		t.Fatalf("turns after release: %v", got)
	}
	if err := svc.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	if got := turns(); len(got) != 1 {
		t.Fatalf("citra told during budi's turn: %v", got)
	}
	// budi didn't claim in time: after the turn, citra is told.
	clk.add(patok.QueueTurn + time.Minute)
	if err := svc.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	if got := turns(); len(got) != 2 || got[1] != "citra dev-001 (Backend)" {
		t.Fatalf("turns after budi's turn: %v", got)
	}
	// Claiming closes your own entry; leaving works for its owner only.
	if _, err := svc.Claim(ctx, "citra", "dev-001", patok.ClaimInput{ServiceID: pay.ID}); err != nil {
		t.Fatal(err)
	}
	if err := svc.LeaveQueue(ctx, "budi", d.ID, false); code(err) != "not_found" {
		t.Fatalf("budi removes dimas: %v", err)
	}
	if err := svc.LeaveQueue(ctx, "dimas", d.ID, false); err != nil {
		t.Fatal(err)
	}
	if e, _ := svc.GetEnvironment(ctx, "dev-001"); len(e.Queue) != 0 {
		t.Fatalf("queue should be empty: %+v", e.Queue)
	}
}

func releaseEnvService(ctx context.Context, svc *patok.Service, holder, env string) error {
	_, err := svc.ReleaseSession(ctx, holder, env, "", false)
	return err
}

func TestReleaseMerged(t *testing.T) {
	svc, _, rec := setup(t)
	ctx := context.Background()
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})
	must := func(_ any, err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	// feat/refund on payment-svc in two envs, plus cart-svc on the same branch and payment-svc on another.
	must(svc.ClaimMany(ctx, "andi", "dev-001", patok.ClaimInput{ServiceIDs: []int{pay.ID, cart.ID}, Branch: "feat/refund", Indefinite: true, Purpose: "x"}))
	must(svc.Claim(ctx, "andi", "dev-002", patok.ClaimInput{ServiceID: pay.ID, Branch: "feat/refund"}))
	must(svc.Claim(ctx, "budi", "dev-003", patok.ClaimInput{ServiceID: pay.ID, Branch: "feat/other"}))
	must(svc.JoinQueue(ctx, "citra", "dev-002", pay.ID, false, ""))

	got, err := svc.ReleaseMerged(ctx, patok.MergeInput{Project: "minerva/backend/payment-svc", Branch: "feat/refund",
		MergedBy: "lead", URL: "https://gitlab.example/mr/7", Ref: "!7"})
	if err != nil || len(got) != 2 {
		t.Fatalf("released %d (%v), want payment-svc on dev-001 and dev-002", len(got), err)
	}
	for _, env := range []string{"dev-001", "dev-003"} {
		if e, _ := svc.GetEnvironment(ctx, env); len(e.Claims) != 1 {
			t.Fatalf("%s should keep one claim: %+v", env, e.Claims)
		}
	}
	h, _ := svc.History(ctx, "dev-002", 10)
	if h.Claims[0].ReleaseReason == nil || *h.Claims[0].ReleaseReason != "merged" {
		t.Fatalf("reason: %+v", h.Claims[0])
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	var merged, turn int
	for _, ev := range rec.events {
		switch ev.Kind {
		case patok.EventMerged:
			merged++
			if ev.LinkURL == "" {
				t.Errorf("merged event without MR link")
			}
		case patok.EventQueueTurn:
			turn++
		}
	}
	rec.mu.Unlock()
	if merged != 2 || turn != 1 {
		t.Fatalf("events: merged %d (want 2, one per env), queue turns %d (want 1)", merged, turn)
	}
	if got, _ := svc.ReleaseMerged(ctx, patok.MergeInput{Project: "minerva/backend/payment-svc", Branch: "feat/refund"}); len(got) != 0 {
		t.Fatalf("second merge event should be a no-op: %d", len(got))
	}
}

func TestTicket(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})
	const planner = "https://planner.cloud.microsoft/webui/plan/abc/view/board/task/T1?tid=x"

	for _, bad := range []patok.ClaimInput{
		{Ticket: "javascript:alert(1)"}, {Ticket: "two words"}, {TicketURL: "ftp://x/y"}, {Ticket: "ITSM-1", TicketURL: "https://"},
	} {
		bad.ServiceID = pay.ID
		if _, err := svc.Claim(ctx, "andi", "dev-001", bad); code(err) != "invalid" {
			t.Fatalf("ticket %+v: want invalid, got %v", bad, err)
		}
	}
	// Code and link; the code is upper-cased.
	c, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{ServiceID: pay.ID, Ticket: " itsm-1234 ", TicketURL: planner})
	if err != nil || c.Ticket != "ITSM-1234" || c.TicketURL != planner {
		t.Fatalf("claim with ticket: %+v %v", c, err)
	}
	// A CI auto-claim joining the session inherits the ticket.
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Ref: "feat/x", Project: cart.Project},
		func(string) bool { return false }); err != nil {
		t.Fatal(err)
	}
	e, _ := svc.GetEnvironment(ctx, "dev-001")
	if len(e.Claims) != 2 || e.Claims[1].Ticket != "ITSM-1234" || e.Claims[1].TicketURL != planner {
		t.Fatalf("session should share the ticket: %+v", e.Claims)
	}
	// Edit: only the holder (or an admin) can change it, for the whole session.
	if _, err := svc.UpdateSessionTicket(ctx, "budi", "dev-001", "andi", "MIN-1", "", false); code(err) != "forbidden" {
		t.Fatalf("other user: %v", err)
	}
	out, err := svc.UpdateSessionTicket(ctx, "andi", "dev-001", "", "ITSM-42", "", false)
	if err != nil || len(out) != 2 || out[1].Ticket != "ITSM-42" || out[1].TicketURL != "" {
		t.Fatalf("update: %+v %v", out, err)
	}
	// A link pasted in the code field moves to the link, and a code in it is picked up.
	out, err = svc.UpdateSessionTicket(ctx, "andi", "dev-001", "", "https://itsm.example/browse/ITSM-77", "", false)
	if err != nil || out[0].Ticket != "ITSM-77" || out[0].TicketURL != "https://itsm.example/browse/ITSM-77" {
		t.Fatalf("link in code field: %+v %v", out, err)
	}
	// A CI auto-claim outside a session has no ticket; its holder adds one afterwards.
	c2, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-002", User: "budi", Ref: "feat/y", Project: cart.Project},
		func(string) bool { return false })
	if err != nil || c2.Claim.Ticket != "" {
		t.Fatalf("ci claim: %+v %v", c2, err)
	}
	if out, err := svc.UpdateSessionTicket(ctx, "budi", "dev-002", "", "ITSM-9", "", false); err != nil || out[0].Ticket != "ITSM-9" {
		t.Fatalf("holder adds ticket later: %+v %v", out, err)
	}

	if !patok.IsPlannerURL(planner) || patok.IsPlannerURL("https://jira.example/browse/MIN-1") {
		t.Fatal("IsPlannerURL")
	}
	if l := patok.TicketLabel("", planner); l != "Task Planner" {
		t.Fatalf("label without code: %q", l)
	}
	if h := patok.TicketHref("ITSM-1", "", "https://itsm.example/browse/{code}"); h != "https://itsm.example/browse/ITSM-1" {
		t.Fatalf("href from template: %q", h)
	}
	if h := patok.TicketHref("ITSM-1", planner, "https://itsm.example/browse/{code}"); h != planner {
		t.Fatalf("own link wins: %q", h)
	}
}

func TestLanes(t *testing.T) {
	svc, _, rec := setup(t)
	ctx := context.Background()
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})
	web, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/frontend/web-portal"})
	admin, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/frontend/admin-web"})
	if web.Kind != "fe" || admin.Kind != "fe" || pay.Kind != "be" {
		t.Fatalf("kinds: %s %s %s", web.Kind, admin.Kind, pay.Kind)
	}
	fe := func(ids ...int) patok.ClaimInput { return patok.ClaimInput{Lane: patok.LaneFE, ServiceIDs: ids} }
	be := func(ids ...int) patok.ClaimInput { return patok.ClaimInput{Lane: patok.LaneBE, ServiceIDs: ids} }

	// Wrong lane for a service, two FEs at once, and no lane at all are refused.
	for name, in := range map[string]patok.ClaimInput{
		"fe service as be": be(web.ID), "be service as fe": fe(pay.ID), "two fe": fe(web.ID, admin.ID), "nothing": {},
	} {
		if _, err := svc.ClaimMany(ctx, "andi", "dev-001", in); code(err) != "invalid" {
			t.Fatalf("%s: want invalid, got %v", name, err)
		}
	}

	// One FE per env: another FE project is refused too. BE services are shared by service.
	c, err := svc.Claim(ctx, "andi", "dev-001", fe(web.ID))
	if err != nil || c.Lane != patok.LaneFE {
		t.Fatalf("fe claim: %+v %v", c, err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", fe(admin.ID)); code(err) != "env_held" || !strings.Contains(err.Error(), "frontend") {
		t.Fatalf("second fe: %v", err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", fe()); code(err) != "env_held" {
		t.Fatalf("second fe without service: %v", err)
	}
	if c, err := svc.Claim(ctx, "budi", "dev-001", be(pay.ID)); err != nil || c.Lane != patok.LaneBE {
		t.Fatalf("be next to fe: %+v %v", c, err)
	}
	// BE: one holder per env. budi adds cart-svc; citra can't take any BE service, even a free one.
	if _, err := svc.Claim(ctx, "citra", "dev-001", be(cart.ID)); code(err) != "env_held" || !strings.Contains(err.Error(), "backend") {
		t.Fatalf("second be holder: %v", err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", be(cart.ID)); err != nil {
		t.Fatalf("be holder adds a service: %v", err)
	}
	if _, err := svc.Claim(ctx, "citra", "dev-001", be(pay.ID)); code(err) != "env_held" {
		t.Fatalf("same be service: %v", err)
	}
	// The BE lane can be queued for; budi's team member may deploy budi's services.
	if q, err := svc.JoinQueue(ctx, "citra", "dev-001", 0, false, patok.LaneBE); err != nil || q.Scope() != "dev-001 (Backend)" {
		t.Fatalf("be queue: %+v %v", q, err)
	}
	if _, err := svc.Claim(ctx, "dimas", "dev-001", patok.ClaimInput{WholeEnv: true}); code(err) != "env_held" {
		t.Fatalf("whole env over lanes: %v", err)
	}
	// CI deploying another FE project is refused while the FE lane is held.
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "dimas", Ref: "feat/a", Project: admin.Project},
		func(string) bool { return false }); code(err) != "env_held" {
		t.Fatalf("ci fe: %v", err)
	}

	// Queue for the FE lane; queuing for an FE service means the same lane.
	q, err := svc.JoinQueue(ctx, "budi", "dev-001", 0, false, patok.LaneFE)
	if err != nil || !q.FE || q.Scope() != "dev-001 (Frontend)" {
		t.Fatalf("fe queue: %+v %v", q, err)
	}
	if _, err := svc.JoinQueue(ctx, "budi", "dev-001", admin.ID, false, ""); code(err) != "already_queued" {
		t.Fatalf("fe service queue is the lane: %v", err)
	}
	if err := releaseEnvService(ctx, svc, "andi", "dev-001"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	var told bool
	for _, ev := range rec.events {
		if ev.Kind == patok.EventQueueTurn && ev.Actor == "budi" && ev.Ref == "dev-001 (Frontend)" {
			told = true
		}
	}
	rec.mu.Unlock()
	if !told {
		t.Fatal("budi should be told the frontend is free")
	}
	// budi takes it (a different FE project now) and leaves the queue.
	if c, err := svc.Claim(ctx, "budi", "dev-001", fe(admin.ID)); err != nil || c.Service.ID != admin.ID {
		t.Fatalf("fe after release: %+v %v", c, err)
	}

	// No FE service registered (EVA): an FE claim names none; with exactly one, it is picked.
	c, err = svc.Claim(ctx, "eka", "dev-eva-001", fe())
	if err != nil || c.Service != nil || c.Scope("dev-eva-001") != "dev-eva-001 (Frontend)" {
		t.Fatalf("fe without service: %+v %v", c, err)
	}
	if _, err := svc.Claim(ctx, "fajar", "dev-eva-001", fe()); code(err) != "env_held" {
		t.Fatalf("second fe on eva: %v", err)
	}
	evaWeb, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "eva", Project: "eva/frontend/eva-web"})
	c, err = svc.Claim(ctx, "fajar", "dev-eva-002", fe())
	if err != nil || c.Service == nil || c.Service.ID != evaWeb.ID {
		t.Fatalf("single fe service picked: %+v %v", c, err)
	}
}

func TestTransfer(t *testing.T) {
	svc, clk, rec := setup(t)
	ctx := context.Background()
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	cart, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/cart-svc"})
	web, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/frontend/web-portal"})
	notAdmin := false

	// gita holds FE + payment-svc on dev-001 (2h left), budi waits for the FE lane.
	mine, err := svc.ClaimMany(ctx, "gita", "dev-001", patok.ClaimInput{Lane: patok.LaneBE, ServiceIDs: []int{pay.ID},
		Duration: 2 * time.Hour, Branch: "feat/a", Ticket: "ITSM-9", Members: []string{"hana"}})
	if err != nil {
		t.Fatal(err)
	}
	feC, err := svc.Claim(ctx, "gita", "dev-001", patok.ClaimInput{Lane: patok.LaneFE, ServiceIDs: []int{web.ID}, Duration: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinQueue(ctx, "budi", "dev-001", 0, false, patok.LaneFE); err != nil {
		t.Fatal(err)
	}
	until := *mine[0].ExpiresAt

	// Only the holder (or an admin) can hand over; not to themselves; not someone else's claims.
	if _, err := svc.TransferSession(ctx, "citra", "dev-001", patok.TransferInput{Holder: "gita", To: "citra"}, notAdmin); code(err) != "forbidden" {
		t.Fatalf("stranger: %v", err)
	}
	if _, err := svc.TransferSession(ctx, "gita", "dev-001", patok.TransferInput{To: "@gita"}, notAdmin); code(err) != "invalid" {
		t.Fatalf("self: %v", err)
	}
	if _, err := svc.TransferSession(ctx, "gita", "dev-001", patok.TransferInput{To: "budi", ClaimIDs: []int64{999}}, notAdmin); code(err) != "invalid" {
		t.Fatalf("unknown claim: %v", err)
	}

	// Hand only the FE claim to budi, keeping the remaining time.
	clk.add(10 * time.Minute)
	got, err := svc.TransferSession(ctx, "gita", "dev-001", patok.TransferInput{To: "@budi", ClaimIDs: []int64{feC.ID}}, notAdmin)
	if err != nil || len(got) != 1 {
		t.Fatalf("transfer fe: %+v %v", got, err)
	}
	c := got[0]
	if c.Username != "budi" || c.Lane != patok.LaneFE || c.Service.ID != web.ID || c.TransferredFrom != "gita" ||
		c.Branch != "" || c.Ticket != "ITSM-9" || !c.ExpiresAt.Equal(until) || c.Source != "transfer" {
		t.Fatalf("new fe claim: %+v (until %v)", c, until)
	}
	// Lane still locked for others; gita keeps payment-svc; budi's queue entry is closed.
	if _, err := svc.Claim(ctx, "citra", "dev-001", patok.ClaimInput{Lane: patok.LaneFE}); code(err) != "env_held" {
		t.Fatalf("fe after transfer: %v", err)
	}
	env, _ := svc.GetEnvironment(ctx, "dev-001")
	if len(env.Claims) != 2 || len(env.Queue) != 0 {
		t.Fatalf("after fe transfer: claims=%+v queue=%+v", env.Claims, env.Queue)
	}
	h, _ := svc.History(ctx, "dev-001", 50)
	var closed bool
	for _, x := range h.Claims {
		if x.ID == feC.ID && x.ReleaseReason != nil && *x.ReleaseReason == "transferred" && x.TransferredTo == "budi" {
			closed = true
		}
	}
	if !closed {
		t.Fatalf("old claim should be closed as transferred: %+v", h.Claims)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	var told, queueTurn bool
	for _, ev := range rec.events {
		if ev.Kind == patok.EventTransfer && ev.From == "gita" && ev.Actor == "budi" && ev.By == "" {
			told = true
		}
		if ev.Kind == patok.EventQueueTurn {
			queueTurn = true
		}
	}
	rec.mu.Unlock()
	if !told || queueTurn {
		t.Fatalf("want one transfer event and no queue turn: told=%v queueTurn=%v", told, queueTurn)
	}

	// The rest of the session with a fresh 3 hours joins budi's session (one end time).
	got, err = svc.TransferSession(ctx, "gita", "dev-001", patok.TransferInput{To: "budi", Duration: 3 * time.Hour}, notAdmin)
	if err != nil || len(got) != 1 || got[0].Service.ID != pay.ID {
		t.Fatalf("transfer rest: %+v %v", got, err)
	}
	env, _ = svc.GetEnvironment(ctx, "dev-001")
	want := clk.now().Add(3 * time.Hour)
	for _, x := range env.Claims {
		if x.Username != "budi" || !x.ExpiresAt.Equal(want) {
			t.Fatalf("budi's session should end together: %+v", env.Claims)
		}
	}

	// The recipient's per-group limit applies: citra already holds two envs.
	for _, e := range []string{"dev-002", "dev-003"} {
		if _, err := svc.Claim(ctx, "citra", e, patok.ClaimInput{Lane: patok.LaneBE, ServiceIDs: []int{cart.ID}}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.TransferSession(ctx, "budi", "dev-001", patok.TransferInput{To: "citra"}, notAdmin); code(err) != "limit_reached" {
		t.Fatalf("limit: %v", err)
	}

	// An admin can hand over anyone's session; the event names the admin.
	if _, err := svc.TransferSession(ctx, "lead", "dev-001", patok.TransferInput{Holder: "budi", To: "dimas"}, true); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	defer rec.mu.Unlock()
	last := rec.events[len(rec.events)-1]
	if last.Kind != patok.EventTransfer || last.By != "lead" || last.From != "budi" || len(last.Claims) != 2 {
		t.Fatalf("admin transfer event: %+v", last)
	}
	rec.mu.Unlock()

	// One BE holder per env: handing over only part of the backend is refused; all of it works.
	if _, err := svc.Claim(ctx, "dimas", "dev-001", patok.ClaimInput{Lane: patok.LaneBE, ServiceIDs: []int{cart.ID}}); err != nil {
		t.Fatal(err)
	}
	env, _ = svc.GetEnvironment(ctx, "dev-001")
	var payID int64
	var beIDs []int64
	for _, x := range env.Claims {
		if x.Lane == patok.LaneBE {
			beIDs = append(beIDs, x.ID)
			if x.Service.ID == pay.ID {
				payID = x.ID
			}
		}
	}
	if _, err := svc.TransferSession(ctx, "dimas", "dev-001", patok.TransferInput{To: "eka", ClaimIDs: []int64{payID}}, notAdmin); code(err) != "invalid" ||
		!strings.Contains(err.Error(), "sekaligus") {
		t.Fatalf("partial be transfer: %v", err)
	}
	if got, err := svc.TransferSession(ctx, "dimas", "dev-001", patok.TransferInput{To: "eka", ClaimIDs: beIDs}, notAdmin); err != nil || len(got) != 2 {
		t.Fatalf("whole be transfer: %+v %v", got, err)
	}
	rec.mu.Lock()
}

// Teams with many BE services that nobody registered can claim the env's Backend without
// naming a service: it locks every BE service for one holder, as a named BE claim does.
func TestBackendWithoutServices(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	no := func(string) bool { return false }
	c, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{Lane: patok.LaneBE, Members: []string{"eka"}})
	if err != nil || c.Lane != patok.LaneBE || c.Service != nil || c.Scope("dev-001") != "dev-001 (Backend)" {
		t.Fatalf("be claim without service: %+v %v", c, err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-001", patok.ClaimInput{Lane: patok.LaneBE}); code(err) != "already_yours" {
		t.Fatalf("second backend claim: %v", err)
	}
	// Someone else is refused, whether they name no service or one, and so is their CI.
	if _, err := svc.Claim(ctx, "budi", "dev-001", patok.ClaimInput{Lane: patok.LaneBE}); code(err) != "env_held" ||
		!strings.Contains(err.Error(), "@andi (Backend)") {
		t.Fatalf("other backend holder: %v", err)
	}
	if _, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "budi", Ref: "feat/x", Project: "minerva/backend/new-svc"}, no); code(err) != "env_held" {
		t.Fatalf("other's ci: %v", err)
	}
	// The holder's team deploys any BE service; the holder's own deploy records the service in the session.
	if res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "eka", Ref: "feat/x", Project: "minerva/backend/new-svc"}, no); err != nil || res.Action != "owned" {
		t.Fatalf("member ci: %+v %v", res, err)
	}
	res, err := svc.CICheck(ctx, patok.CICheckInput{Env: "dev-001", User: "andi", Ref: "feat/x", Project: "minerva/backend/other-svc"}, no)
	if err != nil || res.Action != "auto_claimed" || res.Claim.Service == nil || res.Claim.Lane != patok.LaneBE {
		t.Fatalf("holder ci: %+v %v", res, err)
	}
	// Frontend stays free for others.
	if _, err := svc.Claim(ctx, "budi", "dev-001", patok.ClaimInput{Lane: patok.LaneFE}); err != nil {
		t.Fatalf("fe next to backend: %v", err)
	}
	// Holding named BE services already, a Backend claim without one adds nothing.
	pay, _ := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"})
	if _, err := svc.Claim(ctx, "citra", "dev-002", patok.ClaimInput{Lane: patok.LaneBE, ServiceID: pay.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "citra", "dev-002", patok.ClaimInput{Lane: patok.LaneBE}); code(err) != "already_yours" {
		t.Fatalf("backend over named services: %v", err)
	}
}

func TestImportServices(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	if _, err := svc.CreateService(ctx, "lead", patok.ServiceInput{Group: "minerva", Project: "minerva/backend/payment-svc"}); err != nil {
		t.Fatal(err)
	}
	var in map[string][]patok.ServiceItem
	if err := json.Unmarshal([]byte(`{
		"minerva": ["minerva/backend/cart-svc", "minerva/backend/payment-svc", "minerva/backend/cart-svc",
			{"project": "minerva/core/ledger", "kind": "be", "name": "Ledger"}],
		"eva": [{"project": "/eva/frontend/eva-web/"}]
	}`), &in); err != nil {
		t.Fatal(err)
	}
	res, err := svc.ImportServices(ctx, "lead", in)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, r := range res {
		got[r.Project] = r.Status + " " + r.Kind + " " + r.Name
	}
	want := map[string]string{
		"minerva/backend/cart-svc":    "created be cart-svc",
		"minerva/backend/payment-svc": "unchanged be payment-svc",
		"minerva/core/ledger":         "created be Ledger",
		"eva/frontend/eva-web":        "created fe eva-web",
	}
	if len(res) != len(want) {
		t.Fatalf("results: %+v", res)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: got %q want %q", k, got[k], v)
		}
	}
	// Re-importing with a kind updates; an unknown group or a bad path rejects the whole import.
	res, err = svc.ImportServices(ctx, "lead", map[string][]patok.ServiceItem{"minerva": {{Project: "minerva/backend/cart-svc", Kind: "other"}}})
	if err != nil || res[0].Status != "updated" || res[0].Kind != "other" {
		t.Fatalf("update: %+v %v", res, err)
	}
	if _, err := svc.ImportServices(ctx, "lead", map[string][]patok.ServiceItem{"minerva": {{Project: "minerva/x/new-svc"}}, "nope": {{Project: "a/b"}}}); code(err) != "not_found" {
		t.Fatalf("unknown group: %v", err)
	}
	if _, err := svc.ImportServices(ctx, "lead", map[string][]patok.ServiceItem{"minerva": {{Project: "minerva/x/new-svc"}, {Project: "nopath"}}}); code(err) != "invalid" {
		t.Fatalf("bad path: %v", err)
	}
	list, _ := svc.ListServices(ctx, "minerva")
	for _, sv := range list {
		if sv.Project == "minerva/x/new-svc" {
			t.Fatal("failed import left a service behind")
		}
	}
	var bad map[string][]patok.ServiceItem
	if err := json.Unmarshal([]byte(`{"minerva": [42]}`), &bad); err == nil {
		t.Fatal("number accepted as a service")
	}
}
