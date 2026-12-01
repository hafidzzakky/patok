package envlock

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Policy struct {
	DefaultClaim      time.Duration
	MaxClaim          time.Duration
	MaxClaimsPerGroup int
	ReminderBefore    time.Duration
	// AllowIndefinite permits claims without a time limit. They are never auto-released;
	// the holder gets a Teams reminder every IndefiniteReminder instead.
	AllowIndefinite    bool
	IndefiniteReminder time.Duration
}

const maxMembers = 20

// Notifier receives events after they are committed. Implementations must not block for long.
type Notifier interface {
	Notify(ctx context.Context, webhookURL string, ev Event)
}

type Service struct {
	db       *pgxpool.Pool
	policy   Policy
	notifier Notifier
	fallback string // Teams webhook used when a group has none
	Now      func() time.Time
}

func NewService(db *pgxpool.Pool, p Policy, n Notifier, fallbackWebhook string) *Service {
	return &Service{db: db, policy: p, notifier: n, fallback: fallbackWebhook, Now: time.Now}
}

func (s *Service) Policy() Policy { return s.policy }

// ---------------------------------------------------------------- queries

func (s *Service) ListGroups(ctx context.Context) ([]Group, error) {
	rows, err := s.db.Query(ctx, `SELECT id, slug, name, teams_webhook_url FROM groups ORDER BY id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Group, error) {
		var g Group
		err := r.Scan(&g.ID, &g.Slug, &g.Name, &g.TeamsWebhookURL)
		g.HasWebhook = g.TeamsWebhookURL != ""
		return g, err
	})
}

const envSelect = `
SELECT e.id, e.name, g.slug, g.name, e.namespace, e.url, e.description, e.active,
       c.id, c.username, c.branch, c.purpose, c.source, c.started_at, c.expires_at, c.members,
       d.id, d.username, d.ref, d.sha, d.project, d.pipeline_url, d.status, d.forced, d.deployed_at
FROM environments e
JOIN groups g ON g.id = e.group_id
LEFT JOIN claims c ON c.environment_id = e.id AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $1)
LEFT JOIN LATERAL (
    SELECT * FROM deployments WHERE environment_id = e.id ORDER BY deployed_at DESC, id DESC LIMIT 1
) d ON true`

func scanEnv(r pgx.CollectableRow) (Environment, error) {
	var e Environment
	var (
		cID                                  *int64
		cUser, cBranch, cPurpose, cSource    *string
		cStart, cExp                         *time.Time
		cMembers                             []string
		dID                                  *int64
		dUser, dRef, dSHA, dProj, dPipe, dSt *string
		dForced                              *bool
		dAt                                  *time.Time
	)
	err := r.Scan(&e.ID, &e.Name, &e.Group, &e.GroupName, &e.Namespace, &e.URL, &e.Description, &e.Active,
		&cID, &cUser, &cBranch, &cPurpose, &cSource, &cStart, &cExp, &cMembers,
		&dID, &dUser, &dRef, &dSHA, &dProj, &dPipe, &dSt, &dForced, &dAt)
	if err != nil {
		return e, err
	}
	if cID != nil {
		e.Claim = &Claim{ID: *cID, Username: *cUser, Branch: *cBranch, Purpose: *cPurpose,
			Source: *cSource, StartedAt: *cStart, ExpiresAt: cExp, Members: cMembers}
		e.Claim.normalize()
	}
	if dID != nil {
		e.LastDeployment = &Deployment{ID: *dID, Username: *dUser, Ref: *dRef, SHA: *dSHA, Project: *dProj,
			PipelineURL: *dPipe, Status: *dSt, Forced: *dForced, DeployedAt: *dAt}
	}
	return e, nil
}

func (s *Service) ListEnvironments(ctx context.Context, group string, includeInactive bool) ([]Environment, error) {
	rows, err := s.db.Query(ctx, envSelect+`
		WHERE ($2 = '' OR g.slug = $2) AND (e.active OR $3)
		ORDER BY g.id, e.name`, s.Now(), group, includeInactive)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanEnv)
}

func (s *Service) GetEnvironment(ctx context.Context, name string) (*Environment, error) {
	rows, err := s.db.Query(ctx, envSelect+` WHERE e.name = $2 AND $3`, s.Now(), name, true)
	if err != nil {
		return nil, err
	}
	e, err := pgx.CollectExactlyOneRow(rows, scanEnv)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotFound("environment " + name)
	}
	return &e, err
}

func (s *Service) History(ctx context.Context, name string, limit int) (*History, error) {
	env, err := s.GetEnvironment(ctx, name)
	if err != nil {
		return nil, err
	}
	h := &History{Claims: []Claim{}, Deployments: []Deployment{}}

	rows, err := s.db.Query(ctx, `
		SELECT id, username, branch, purpose, source, started_at, expires_at, released_at, release_reason, members
		FROM claims WHERE environment_id = $1 ORDER BY started_at DESC, id DESC LIMIT $2`, env.ID, limit)
	if err != nil {
		return nil, err
	}
	if h.Claims, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Claim, error) {
		var c Claim
		err := r.Scan(&c.ID, &c.Username, &c.Branch, &c.Purpose, &c.Source, &c.StartedAt, &c.ExpiresAt,
			&c.ReleasedAt, &c.ReleaseReason, &c.Members)
		c.normalize()
		return c, err
	}); err != nil {
		return nil, err
	}

	rows, err = s.db.Query(ctx, `
		SELECT id, username, ref, sha, project, pipeline_url, status, forced, deployed_at
		FROM deployments WHERE environment_id = $1 ORDER BY deployed_at DESC, id DESC LIMIT $2`, env.ID, limit)
	if err != nil {
		return nil, err
	}
	if h.Deployments, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Deployment, error) {
		var d Deployment
		err := r.Scan(&d.ID, &d.Username, &d.Ref, &d.SHA, &d.Project, &d.PipelineURL, &d.Status, &d.Forced, &d.DeployedAt)
		return d, err
	}); err != nil {
		return nil, err
	}
	return h, nil
}

// ---------------------------------------------------------------- claim lifecycle

type ClaimInput struct {
	Duration   time.Duration
	Indefinite bool // no time limit; requires Policy.AllowIndefinite and a purpose
	Branch     string
	Purpose    string
	Members    []string
	Source     string // web | ci
}

var usernameRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)

// cleanMembers trims, validates and de-duplicates member usernames, dropping the holder.
func cleanMembers(holder string, in []string) ([]string, error) {
	out := []string{}
	seen := map[string]bool{strings.ToLower(holder): true}
	for _, m := range in {
		m = strings.TrimPrefix(strings.TrimSpace(m), "@")
		if m == "" {
			continue
		}
		if !usernameRe.MatchString(m) {
			return nil, errInvalid("username anggota tidak valid: %q", m)
		}
		if k := strings.ToLower(m); !seen[k] {
			seen[k] = true
			out = append(out, m)
		}
	}
	if len(out) > maxMembers {
		return nil, errInvalid("maksimal %d anggota", maxMembers)
	}
	return out, nil
}

// lockedEnv is an environment row locked FOR UPDATE inside a transaction, so that
// all claim changes on one environment are serialized.
type lockedEnv struct {
	ID      int
	Name    string
	GroupID int
	Active  bool
	Webhook string
}

func (s *Service) lockEnv(ctx context.Context, tx pgx.Tx, name string) (*lockedEnv, error) {
	var e lockedEnv
	err := tx.QueryRow(ctx, `
		SELECT e.id, e.name, e.group_id, e.active, g.teams_webhook_url
		FROM environments e JOIN groups g ON g.id = e.group_id
		WHERE e.name = $1 FOR UPDATE OF e`, name).Scan(&e.ID, &e.Name, &e.GroupID, &e.Active, &e.Webhook)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotFound("environment " + name)
	}
	return &e, err
}

// openClaim returns the live claim on env, first closing out one that has expired
// but not yet been swept by the reaper.
func (s *Service) openClaim(ctx context.Context, tx pgx.Tx, envID int, now time.Time) (*Claim, error) {
	if _, err := tx.Exec(ctx, `
		UPDATE claims SET released_at = expires_at, release_reason = 'expired'
		WHERE environment_id = $1 AND released_at IS NULL AND expires_at <= $2`, envID, now); err != nil {
		return nil, err
	}
	var c Claim
	err := tx.QueryRow(ctx, `
		SELECT id, username, branch, purpose, source, started_at, expires_at, members
		FROM claims WHERE environment_id = $1 AND released_at IS NULL`, envID).
		Scan(&c.ID, &c.Username, &c.Branch, &c.Purpose, &c.Source, &c.StartedAt, &c.ExpiresAt, &c.Members)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	c.normalize()
	return &c, err
}

func (s *Service) checkDuration(d time.Duration) (time.Duration, error) {
	if d == 0 {
		return s.policy.DefaultClaim, nil
	}
	if d < time.Minute {
		return 0, errInvalid("durasi minimal 1 menit")
	}
	if d > s.policy.MaxClaim {
		return 0, errInvalid("durasi maksimal %d menit", int(s.policy.MaxClaim.Minutes()))
	}
	return d, nil
}

func (s *Service) Claim(ctx context.Context, actor, envName string, in ClaimInput) (*Claim, error) {
	var dur time.Duration
	var err error
	if in.Indefinite {
		if !s.policy.AllowIndefinite {
			return nil, errForbidden("claim tanpa batas waktu dinonaktifkan oleh admin")
		}
		if strings.TrimSpace(in.Purpose) == "" {
			return nil, errInvalid("claim tanpa batas waktu wajib mengisi keperluan, supaya tim tahu kenapa env ditahan")
		}
	} else if dur, err = s.checkDuration(in.Duration); err != nil {
		return nil, err
	}
	members, err := cleanMembers(actor, in.Members)
	if err != nil {
		return nil, err
	}
	if in.Source == "" {
		in.Source = "web"
	}
	var claim *Claim
	var webhook string
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, err := s.lockEnv(ctx, tx, envName)
		if err != nil {
			return err
		}
		if !env.Active {
			return errForbidden("%s sedang dinonaktifkan", env.Name)
		}
		webhook = env.Webhook
		cur, err := s.openClaim(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		if cur != nil {
			if strings.EqualFold(cur.Username, actor) {
				return &Error{Status: http.StatusConflict, Code: "already_yours", Claim: cur,
					Message: fmt.Sprintf("%s sudah kamu pegang; gunakan extend untuk menambah waktu", env.Name)}
			}
			return errHeld(env.Name, cur)
		}

		var held int
		if err := tx.QueryRow(ctx, `
			SELECT count(*) FROM claims c JOIN environments e ON e.id = c.environment_id
			WHERE e.group_id = $1 AND lower(c.username) = lower($2)
			  AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $3)`, env.GroupID, actor, now).Scan(&held); err != nil {
			return err
		}
		if held >= s.policy.MaxClaimsPerGroup {
			return &Error{Status: http.StatusConflict, Code: "limit_reached",
				Message: fmt.Sprintf("kamu sudah memegang %d env di group ini (maksimal %d); lepaskan salah satu dulu",
					held, s.policy.MaxClaimsPerGroup)}
		}

		claim = &Claim{Username: actor, Branch: strings.TrimSpace(in.Branch), Purpose: strings.TrimSpace(in.Purpose),
			Source: in.Source, StartedAt: now, Members: members}
		if !in.Indefinite {
			exp := now.Add(dur)
			claim.ExpiresAt = &exp
		}
		claim.normalize()
		err = tx.QueryRow(ctx, `
			INSERT INTO claims (environment_id, username, branch, purpose, source, started_at, expires_at, members)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
			env.ID, claim.Username, claim.Branch, claim.Purpose, claim.Source, claim.StartedAt, claim.ExpiresAt,
			claim.Members).Scan(&claim.ID)
		if isUniqueViolation(err) {
			return &Error{Status: http.StatusConflict, Code: "env_held", Message: env.Name + " baru saja di-claim orang lain"}
		}
		if err != nil {
			return err
		}
		until := "indefinite"
		if claim.ExpiresAt != nil {
			until = claim.ExpiresAt.Format(time.RFC3339)
		}
		return audit(ctx, tx, actor, "claim", env.Name, fmt.Sprintf("until=%s branch=%s source=%s members=%s",
			until, claim.Branch, claim.Source, strings.Join(claim.Members, ",")))
	})
	if err != nil {
		return nil, err
	}
	s.emit(webhook, Event{Kind: EventClaimed, Env: envName, Actor: actor, Claim: claim})
	return claim, nil
}

// Extend pushes the expiry of the actor's own claim by d, capped at MaxClaim from now.
func (s *Service) Extend(ctx context.Context, actor, envName string, d time.Duration, isAdmin bool) (*Claim, error) {
	dur, err := s.checkDuration(d)
	if err != nil {
		return nil, err
	}
	var claim *Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, err := s.lockEnv(ctx, tx, envName)
		if err != nil {
			return err
		}
		cur, err := s.openClaim(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		if cur == nil {
			return &Error{Status: http.StatusConflict, Code: "not_held", Message: env.Name + " tidak sedang di-claim"}
		}
		if !strings.EqualFold(cur.Username, actor) && !isAdmin {
			return errForbidden("%s dipegang @%s, bukan kamu", env.Name, cur.Username)
		}
		if cur.ExpiresAt == nil {
			return errInvalid("claim %s tanpa batas waktu, tidak perlu di-extend", env.Name)
		}
		newExp := cur.ExpiresAt.Add(dur)
		if limit := now.Add(s.policy.MaxClaim); newExp.After(limit) {
			newExp = limit
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET expires_at = $2, reminded_at = NULL WHERE id = $1`, cur.ID, newExp); err != nil {
			return err
		}
		cur.ExpiresAt = &newExp
		claim = cur
		return audit(ctx, tx, actor, "extend", env.Name, "until="+newExp.Format(time.RFC3339))
	})
	return claim, err
}

func (s *Service) Release(ctx context.Context, actor, envName string, isAdmin bool) error {
	var released *Claim
	var webhook string
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, err := s.lockEnv(ctx, tx, envName)
		if err != nil {
			return err
		}
		webhook = env.Webhook
		cur, err := s.openClaim(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		if cur == nil {
			return &Error{Status: http.StatusConflict, Code: "not_held", Message: env.Name + " tidak sedang di-claim"}
		}
		reason := "released"
		if !strings.EqualFold(cur.Username, actor) {
			if !isAdmin {
				return errForbidden("%s dipegang @%s, bukan kamu", env.Name, cur.Username)
			}
			reason = "admin"
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET released_at = $2, release_reason = $3 WHERE id = $1`,
			cur.ID, now, reason); err != nil {
			return err
		}
		released = cur
		return audit(ctx, tx, actor, "release", env.Name, "holder="+cur.Username+" reason="+reason)
	})
	if err != nil {
		return err
	}
	s.emit(webhook, Event{Kind: EventReleased, Env: envName, Actor: actor, Claim: released})
	return nil
}

// ---------------------------------------------------------------- CI integration

type CICheckInput struct {
	Env         string `json:"env"`
	User        string `json:"user"`
	Ref         string `json:"ref"`
	SHA         string `json:"sha"`
	Project     string `json:"project"`
	PipelineURL string `json:"pipelineUrl"`
	Force       bool   `json:"force"`
}

type CICheckResult struct {
	Allowed bool   `json:"allowed"`
	Action  string `json:"action"` // owned | auto_claimed | forced
	Message string `json:"message"`
	Claim   *Claim `json:"claim,omitempty"`
}

// CICheck decides whether user may deploy to env right now.
//   - env held by user          → allowed
//   - env free                  → auto-claimed for user with the default duration, allowed
//   - env held by someone else  → denied, unless force is set by an admin
func (s *Service) CICheck(ctx context.Context, in CICheckInput, isAdmin func(string) bool) (*CICheckResult, error) {
	if in.Env == "" || in.User == "" {
		return nil, errInvalid("env dan user wajib diisi")
	}
	env, err := s.GetEnvironment(ctx, in.Env)
	if err != nil {
		return nil, err
	}
	if !env.Active {
		return nil, errForbidden("%s sedang dinonaktifkan", env.Name)
	}
	if c := env.Claim; c != nil {
		if c.CanDeploy(in.User) {
			msg := fmt.Sprintf("%s dipegang @%s %s, lanjut deploy", env.Name, c.Username, c.Until())
			if !strings.EqualFold(c.Username, in.User) {
				msg = fmt.Sprintf("@%s anggota tim di claim @%s pada %s, lanjut deploy", in.User, c.Username, env.Name)
			}
			return &CICheckResult{Allowed: true, Action: "owned", Claim: c, Message: msg}, nil
		}
		if !in.Force {
			return nil, errHeld(env.Name, c)
		}
		if !isAdmin(in.User) {
			return nil, errForbidden("force deploy hanya untuk admin; %s", errHeld(env.Name, c).Message)
		}
		if err := s.auditNow(ctx, in.User, "force_deploy", env.Name,
			fmt.Sprintf("holder=%s ref=%s pipeline=%s", c.Username, in.Ref, in.PipelineURL)); err != nil {
			return nil, err
		}
		s.emit(s.groupWebhook(ctx, env.Group), Event{Kind: EventForced, Env: env.Name, Actor: in.User, Claim: c,
			Ref: in.Ref, PipelineURL: in.PipelineURL})
		return &CICheckResult{Allowed: true, Action: "forced", Claim: c,
			Message: fmt.Sprintf("FORCE deploy oleh @%s ke %s yang dipegang @%s", in.User, env.Name, c.Username)}, nil
	}

	claim, err := s.Claim(ctx, in.User, env.Name, ClaimInput{Branch: in.Ref, Purpose: "auto-claim dari pipeline", Source: "ci"})
	if err != nil {
		return nil, err
	}
	return &CICheckResult{Allowed: true, Action: "auto_claimed", Claim: claim,
		Message: fmt.Sprintf("%s kosong, otomatis di-claim untuk @%s %s", env.Name, in.User, claim.Until())}, nil
}

type DeploymentInput struct {
	Env         string `json:"env"`
	User        string `json:"user"`
	Ref         string `json:"ref"`
	SHA         string `json:"sha"`
	Project     string `json:"project"`
	PipelineURL string `json:"pipelineUrl"`
	Status      string `json:"status"`
	Forced      bool   `json:"forced"`
}

var validStatus = regexp.MustCompile(`^(success|failed)$`)

func (s *Service) RecordDeployment(ctx context.Context, in DeploymentInput) (*Deployment, error) {
	if in.Status == "" {
		in.Status = "success"
	}
	if !validStatus.MatchString(in.Status) {
		return nil, errInvalid("status harus success atau failed")
	}
	env, err := s.GetEnvironment(ctx, in.Env)
	if err != nil {
		return nil, err
	}
	d := &Deployment{Username: in.User, Ref: in.Ref, SHA: in.SHA, Project: in.Project,
		PipelineURL: in.PipelineURL, Status: in.Status, Forced: in.Forced, DeployedAt: s.Now()}
	err = s.db.QueryRow(ctx, `
		INSERT INTO deployments (environment_id, username, ref, sha, project, pipeline_url, status, forced, deployed_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
		env.ID, d.Username, d.Ref, d.SHA, d.Project, d.PipelineURL, d.Status, d.Forced, d.DeployedAt).Scan(&d.ID)
	if err != nil {
		return nil, err
	}
	s.emit(s.groupWebhook(ctx, env.Group), Event{Kind: EventDeployed, Env: env.Name, Actor: in.User,
		Ref: in.Ref, SHA: in.SHA, Project: in.Project, PipelineURL: in.PipelineURL, Status: in.Status})
	return d, nil
}

// ---------------------------------------------------------------- background sweeps

// Sweep releases expired claims and sends reminders for claims about to expire.
// It is safe to run from several replicas at once.
func (s *Service) Sweep(ctx context.Context) error {
	now := s.Now()

	rows, err := s.db.Query(ctx, `
		UPDATE claims c SET released_at = c.expires_at, release_reason = 'expired'
		FROM environments e JOIN groups g ON g.id = e.group_id
		WHERE e.id = c.environment_id AND c.released_at IS NULL AND c.expires_at <= $1
		RETURNING e.name, g.teams_webhook_url, c.username, c.branch, c.expires_at`, now)
	if err != nil {
		return err
	}
	type hit struct {
		env, webhook string
		claim        Claim
	}
	collect := func(r pgx.CollectableRow) (hit, error) {
		var h hit
		err := r.Scan(&h.env, &h.webhook, &h.claim.Username, &h.claim.Branch, &h.claim.ExpiresAt)
		return h, err
	}
	expired, err := pgx.CollectRows(rows, collect)
	if err != nil {
		return err
	}
	for _, h := range expired {
		c := h.claim
		s.emit(h.webhook, Event{Kind: EventExpired, Env: h.env, Actor: c.Username, Claim: &c})
	}

	rows, err = s.db.Query(ctx, `
		UPDATE claims c SET reminded_at = $1
		FROM environments e JOIN groups g ON g.id = e.group_id
		WHERE e.id = c.environment_id AND c.released_at IS NULL AND c.reminded_at IS NULL
		  AND c.expires_at > $1 AND c.expires_at <= $2
		RETURNING e.name, g.teams_webhook_url, c.username, c.branch, c.expires_at`, now, now.Add(s.policy.ReminderBefore))
	if err != nil {
		return err
	}
	expiring, err := pgx.CollectRows(rows, collect)
	if err != nil {
		return err
	}
	for _, h := range expiring {
		c := h.claim
		s.emit(h.webhook, Event{Kind: EventExpiring, Env: h.env, Actor: c.Username, Claim: &c})
	}

	if s.policy.IndefiniteReminder <= 0 {
		return nil
	}
	rows, err = s.db.Query(ctx, `
		UPDATE claims c SET reminded_at = $1
		FROM environments e JOIN groups g ON g.id = e.group_id
		WHERE e.id = c.environment_id AND c.released_at IS NULL AND c.expires_at IS NULL
		  AND COALESCE(c.reminded_at, c.started_at) <= $2
		RETURNING e.name, g.teams_webhook_url, c.username, c.branch, c.started_at, c.purpose`,
		now, now.Add(-s.policy.IndefiniteReminder))
	if err != nil {
		return err
	}
	stillHeld, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (hit, error) {
		var h hit
		err := r.Scan(&h.env, &h.webhook, &h.claim.Username, &h.claim.Branch, &h.claim.StartedAt, &h.claim.Purpose)
		return h, err
	})
	if err != nil {
		return err
	}
	for _, h := range stillHeld {
		c := h.claim
		c.normalize()
		s.emit(h.webhook, Event{Kind: EventStillHeld, Env: h.env, Actor: c.Username, Claim: &c})
	}
	return nil
}

// UpdateMembers replaces the member list of the actor's claim on env (holder or admin only).
func (s *Service) UpdateMembers(ctx context.Context, actor, envName string, members []string, isAdmin bool) (*Claim, error) {
	var claim *Claim
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, err := s.lockEnv(ctx, tx, envName)
		if err != nil {
			return err
		}
		cur, err := s.openClaim(ctx, tx, env.ID, s.Now())
		if err != nil {
			return err
		}
		if cur == nil {
			return &Error{Status: http.StatusConflict, Code: "not_held", Message: env.Name + " tidak sedang di-claim"}
		}
		if !strings.EqualFold(cur.Username, actor) && !isAdmin {
			return errForbidden("hanya @%s atau admin yang bisa mengubah anggota", cur.Username)
		}
		clean, err := cleanMembers(cur.Username, members)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET members = $2 WHERE id = $1`, cur.ID, clean); err != nil {
			return err
		}
		cur.Members = clean
		claim = cur
		return audit(ctx, tx, actor, "update_members", env.Name, strings.Join(clean, ","))
	})
	return claim, err
}

func (s *Service) RunSweeper(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		if err := s.Sweep(ctx); err != nil && ctx.Err() == nil {
			slog.Error("sweep failed", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// ---------------------------------------------------------------- admin

var slugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

type GroupInput struct {
	Slug            string  `json:"slug"`
	Name            string  `json:"name"`
	TeamsWebhookURL *string `json:"teamsWebhookUrl"`
}

func (s *Service) UpsertGroup(ctx context.Context, actor string, in GroupInput) error {
	if !slugRe.MatchString(in.Slug) || strings.TrimSpace(in.Name) == "" {
		return errInvalid("slug (huruf kecil, angka, '-') dan name wajib diisi")
	}
	if in.TeamsWebhookURL != nil && *in.TeamsWebhookURL != "" && !strings.HasPrefix(*in.TeamsWebhookURL, "https://") {
		return errInvalid("teamsWebhookUrl harus https://")
	}
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `
			INSERT INTO groups (slug, name, teams_webhook_url) VALUES ($1, $2, COALESCE($3, ''))
			ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name,
			  teams_webhook_url = COALESCE($3, groups.teams_webhook_url)`,
			in.Slug, strings.TrimSpace(in.Name), in.TeamsWebhookURL); err != nil {
			return err
		}
		return audit(ctx, tx, actor, "upsert_group", "", in.Slug)
	})
}

type EnvironmentInput struct {
	Name        string  `json:"name"`
	Group       *string `json:"group"`
	Namespace   *string `json:"namespace"`
	URL         *string `json:"url"`
	Description *string `json:"description"`
	Active      *bool   `json:"active"`
}

func (s *Service) CreateEnvironment(ctx context.Context, actor string, in EnvironmentInput) (*Environment, error) {
	if !slugRe.MatchString(in.Name) {
		return nil, errInvalid("name harus huruf kecil, angka, atau '-'")
	}
	if in.Group == nil {
		return nil, errInvalid("group wajib diisi")
	}
	ns := in.Name
	if in.Namespace != nil && *in.Namespace != "" {
		ns = *in.Namespace
	}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			INSERT INTO environments (name, group_id, namespace, url, description)
			SELECT $1, id, $3, $4, $5 FROM groups WHERE slug = $2`,
			in.Name, *in.Group, ns, deref(in.URL), deref(in.Description))
		if isUniqueViolation(err) {
			return &Error{Status: http.StatusConflict, Code: "exists", Message: in.Name + " sudah ada"}
		}
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNotFound("group " + *in.Group)
		}
		return audit(ctx, tx, actor, "create_env", in.Name, "group="+*in.Group)
	})
	if err != nil {
		return nil, err
	}
	return s.GetEnvironment(ctx, in.Name)
}

func (s *Service) UpdateEnvironment(ctx context.Context, actor, name string, in EnvironmentInput) (*Environment, error) {
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			UPDATE environments SET
			  group_id    = COALESCE((SELECT id FROM groups WHERE slug = $2), group_id),
			  namespace   = COALESCE($3, namespace),
			  url         = COALESCE($4, url),
			  description = COALESCE($5, description),
			  active      = COALESCE($6, active)
			WHERE name = $1`, name, in.Group, in.Namespace, in.URL, in.Description, in.Active)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNotFound("environment " + name)
		}
		return audit(ctx, tx, actor, "update_env", name, "")
	})
	if err != nil {
		return nil, err
	}
	return s.GetEnvironment(ctx, name)
}

// ---------------------------------------------------------------- helpers

func (s *Service) emit(webhook string, ev Event) {
	if s.notifier == nil {
		return
	}
	if webhook == "" {
		webhook = s.fallback
	}
	if webhook == "" {
		return
	}
	go s.notifier.Notify(context.Background(), webhook, ev)
}

func (s *Service) groupWebhook(ctx context.Context, slug string) string {
	var url string
	_ = s.db.QueryRow(ctx, `SELECT teams_webhook_url FROM groups WHERE slug = $1`, slug).Scan(&url)
	return url
}

func (s *Service) auditNow(ctx context.Context, actor, action, env, detail string) error {
	_, err := s.db.Exec(ctx, `INSERT INTO audit_log (actor, action, environment, detail) VALUES ($1, $2, $3, $4)`,
		actor, action, env, detail)
	return err
}

func audit(ctx context.Context, tx pgx.Tx, actor, action, env, detail string) error {
	_, err := tx.Exec(ctx, `INSERT INTO audit_log (actor, action, environment, detail) VALUES ($1, $2, $3, $4)`,
		actor, action, env, detail)
	return err
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
