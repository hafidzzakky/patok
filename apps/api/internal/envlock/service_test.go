package envlock_test

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hafidzzakky/hantam/apps/api/internal/db"
	"github.com/hafidzzakky/hantam/apps/api/internal/envlock"
)

// These are integration tests against a real Postgres. Set TEST_DATABASE_URL to run them, e.g.
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/envlock_test?sslmode=disable go test ./...
// The database is wiped for every test.

type recorder struct {
	mu     sync.Mutex
	events []envlock.Event
}

func (r *recorder) Notify(_ context.Context, _ string, ev envlock.Event) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, ev)
}

type clock struct{ t time.Time }

func (c *clock) now() time.Time      { return c.t }
func (c *clock) add(d time.Duration) { c.t = c.t.Add(d) }

func setup(t *testing.T) (*envlock.Service, *clock, *recorder) {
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
	svc := envlock.NewService(pool, envlock.Policy{
		DefaultClaim: 4 * time.Hour, MaxClaim: 12 * time.Hour, MaxClaimsPerGroup: 2, ReminderBefore: 30 * time.Minute,
		AllowIndefinite: true, IndefiniteReminder: 24 * time.Hour,
	}, rec, "https://example.invalid/webhook")
	clk := &clock{t: time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)}
	svc.Now = clk.now
	return svc, clk, rec
}

func code(err error) string {
	var de *envlock.Error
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

	c, err := svc.Claim(ctx, "andi", "dev-001", envlock.ClaimInput{Branch: "feat/payment"})
	if err != nil {
		t.Fatal(err)
	}
	if got := c.ExpiresAt.Sub(c.StartedAt); got != 4*time.Hour {
		t.Fatalf("default duration: got %v", got)
	}

	if _, err := svc.Claim(ctx, "budi", "dev-001", envlock.ClaimInput{}); code(err) != "env_held" {
		t.Fatalf("budi claim: want env_held, got %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-001", envlock.ClaimInput{}); code(err) != "already_yours" {
		t.Fatalf("andi re-claim: want already_yours, got %v", err)
	}
	if err := svc.Release(ctx, "budi", "dev-001", false); code(err) != "forbidden" {
		t.Fatalf("budi release: want forbidden, got %v", err)
	}
	if err := svc.Release(ctx, "andi", "dev-001", false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-001", envlock.ClaimInput{}); err != nil {
		t.Fatalf("budi claim after release: %v", err)
	}
	// Admin can release someone else's claim.
	if err := svc.Release(ctx, "lead", "dev-001", true); err != nil {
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

	if _, err := svc.Claim(ctx, "andi", "dev-002", envlock.ClaimInput{Duration: time.Hour}); err != nil {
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
	if e.Claim != nil {
		t.Fatalf("expired claim still shown: %+v", e.Claim)
	}
	if _, err := svc.Claim(ctx, "budi", "dev-002", envlock.ClaimInput{}); err != nil {
		t.Fatalf("claim after expiry: %v", err)
	}

	time.Sleep(50 * time.Millisecond) // notifications are async
	rec.mu.Lock()
	defer rec.mu.Unlock()
	var reminders int
	for _, ev := range rec.events {
		if ev.Kind == envlock.EventExpiring {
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
	c, _ := svc.Claim(ctx, "andi", "dev-003", envlock.ClaimInput{Duration: 10 * time.Hour})
	ext, err := svc.Extend(ctx, "andi", "dev-003", 10*time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	if want := c.StartedAt.Add(12 * time.Hour); !ext.ExpiresAt.Equal(want) {
		t.Fatalf("extend cap: got %v want %v", ext.ExpiresAt, want)
	}
	if _, err := svc.Extend(ctx, "budi", "dev-003", time.Hour, false); code(err) != "forbidden" {
		t.Fatalf("budi extend: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-004", envlock.ClaimInput{Duration: 13 * time.Hour}); code(err) != "invalid" {
		t.Fatalf("over max: %v", err)
	}
}

func TestPerUserLimitIsPerGroup(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	for _, env := range []string{"dev-001", "dev-002"} {
		if _, err := svc.Claim(ctx, "andi", env, envlock.ClaimInput{}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.Claim(ctx, "andi", "dev-003", envlock.ClaimInput{}); code(err) != "limit_reached" {
		t.Fatalf("third minerva claim: %v", err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-eva-001", envlock.ClaimInput{}); err != nil {
		t.Fatalf("eva claim should be allowed: %v", err)
	}
}

func TestCICheck(t *testing.T) {
	svc, _, rec := setup(t)
	ctx := context.Background()
	isAdmin := func(u string) bool { return u == "lead" }

	// Free env → auto-claimed for the deployer.
	res, err := svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-005", User: "andi", Ref: "feat/x"}, isAdmin)
	if err != nil || res.Action != "auto_claimed" || res.Claim.Source != "ci" || res.Claim.Branch != "feat/x" {
		t.Fatalf("auto claim: %+v %v", res, err)
	}
	// Same user → allowed.
	res, err = svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-005", User: "Andi"}, isAdmin)
	if err != nil || res.Action != "owned" {
		t.Fatalf("owner: %+v %v", res, err)
	}
	// Someone else → denied, with the holder in the message.
	_, err = svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-005", User: "budi"}, isAdmin)
	var de *envlock.Error
	if !errors.As(err, &de) || de.Code != "env_held" || de.Claim.Username != "andi" {
		t.Fatalf("other user: %v", err)
	}
	// Force by a non-admin → denied.
	if _, err := svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-005", User: "budi", Force: true}, isAdmin); code(err) != "forbidden" {
		t.Fatalf("non-admin force: %v", err)
	}
	// Force by admin → allowed, claim untouched, Teams warned.
	res, err = svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-005", User: "lead", Force: true}, isAdmin)
	if err != nil || res.Action != "forced" || res.Claim.Username != "andi" {
		t.Fatalf("admin force: %+v %v", res, err)
	}
	// Unknown env.
	if _, err := svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-999", User: "andi"}, isAdmin); code(err) != "not_found" {
		t.Fatalf("unknown env: %v", err)
	}

	if _, err := svc.RecordDeployment(ctx, envlock.DeploymentInput{Env: "dev-005", User: "andi", Ref: "feat/x", SHA: "abc"}); err != nil {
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
		forced = forced || ev.Kind == envlock.EventForced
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
			if _, err := svc.Claim(ctx, u, "dev-eva-002", envlock.ClaimInput{}); err == nil {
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
	if err := svc.UpsertGroup(ctx, "lead", envlock.GroupInput{Slug: "athena", Name: "Athena"}); err != nil {
		t.Fatal(err)
	}
	g := "athena"
	e, err := svc.CreateEnvironment(ctx, "lead", envlock.EnvironmentInput{Name: "dev-athena-001", Group: &g})
	if err != nil || e.Namespace != "dev-athena-001" || e.Group != "athena" {
		t.Fatalf("create: %+v %v", e, err)
	}
	if _, err := svc.CreateEnvironment(ctx, "lead", envlock.EnvironmentInput{Name: "dev-athena-001", Group: &g}); code(err) != "exists" {
		t.Fatalf("duplicate: %v", err)
	}
	off := false
	if _, err := svc.UpdateEnvironment(ctx, "lead", "dev-athena-001", envlock.EnvironmentInput{Active: &off}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-athena-001", envlock.ClaimInput{}); code(err) != "forbidden" {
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

	if _, err := svc.Claim(ctx, "andi", "dev-003", envlock.ClaimInput{Indefinite: true}); code(err) != "invalid" {
		t.Fatalf("indefinite without purpose: %v", err)
	}
	c, err := svc.Claim(ctx, "andi", "dev-003", envlock.ClaimInput{Indefinite: true, Purpose: "integrasi payment gateway",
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
	if _, err := svc.Extend(ctx, "andi", "dev-003", time.Hour, false); code(err) != "invalid" {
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
	if e.Claim == nil || e.Claim.Username != "andi" {
		t.Fatalf("indefinite claim disappeared: %+v", e.Claim)
	}
	time.Sleep(50 * time.Millisecond)
	rec.mu.Lock()
	var still int
	for _, ev := range rec.events {
		if ev.Kind == envlock.EventStillHeld {
			still++
		}
	}
	rec.mu.Unlock()
	if still != 7 {
		t.Fatalf("want 7 daily reminders, got %d", still)
	}

	// Counts toward the per-user limit like any other claim.
	if _, err := svc.Claim(ctx, "andi", "dev-004", envlock.ClaimInput{}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Claim(ctx, "andi", "dev-005", envlock.ClaimInput{}); code(err) != "limit_reached" {
		t.Fatalf("limit with indefinite: %v", err)
	}

	// Only manual release frees it.
	if err := svc.Release(ctx, "andi", "dev-003", false); err != nil {
		t.Fatal(err)
	}
	if e, _ := svc.GetEnvironment(ctx, "dev-003"); e.Claim != nil {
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
	off := envlock.NewService(pool, envlock.Policy{DefaultClaim: time.Hour, MaxClaim: 2 * time.Hour, MaxClaimsPerGroup: 2}, nil, "")
	_ = svc
	if _, err := off.Claim(context.Background(), "andi", "dev-001", envlock.ClaimInput{Indefinite: true, Purpose: "x"}); code(err) != "forbidden" {
		t.Fatalf("want forbidden, got %v", err)
	}
}

func TestMembersCanDeploy(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	isAdmin := func(string) bool { return false }

	if _, err := svc.Claim(ctx, "andi", "dev-eva-002", envlock.ClaimInput{Indefinite: true, Purpose: "sprint EVA",
		Members: []string{"budi"}}); err != nil {
		t.Fatal(err)
	}
	res, err := svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-eva-002", User: "BUDI"}, isAdmin)
	if err != nil || res.Action != "owned" {
		t.Fatalf("member deploy: %+v %v", res, err)
	}
	_, err = svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-eva-002", User: "citra"}, isAdmin)
	var de *envlock.Error
	if !errors.As(err, &de) || de.Code != "env_held" {
		t.Fatalf("non-member: %v", err)
	}
	for _, want := range []string{"tanpa batas waktu", "sprint EVA", "@budi"} {
		if !strings.Contains(de.Message, want) {
			t.Fatalf("message %q missing %q", de.Message, want)
		}
	}

	// Only the holder (or admin) edits members.
	if _, err := svc.UpdateMembers(ctx, "budi", "dev-eva-002", []string{"budi", "citra"}, false); code(err) != "forbidden" {
		t.Fatalf("member editing members: %v", err)
	}
	if _, err := svc.UpdateMembers(ctx, "andi", "dev-eva-002", []string{"budi", "citra"}, false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CICheck(ctx, envlock.CICheckInput{Env: "dev-eva-002", User: "citra"}, isAdmin); err != nil {
		t.Fatalf("citra after being added: %v", err)
	}
	if _, err := svc.UpdateMembers(ctx, "andi", "dev-eva-002", []string{"bad user!"}, false); code(err) != "invalid" {
		t.Fatalf("invalid member: %v", err)
	}
}
