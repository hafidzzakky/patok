package patok

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"sort"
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
	// AllowIndefinite permits claims without a time limit. They are never auto-released.
	AllowIndefinite bool
	// TicketURLTemplate turns a ticket code into a link ("https://itsm.example/browse/{code}").
	TicketURLTemplate string
}

const maxMembers = 20

type Service struct {
	db     *pgxpool.Pool
	policy Policy
	Now    func() time.Time
}

func NewService(db *pgxpool.Pool, p Policy) *Service {
	return &Service{db: db, policy: p, Now: time.Now}
}

func (s *Service) Policy() Policy { return s.policy }

// ---------------------------------------------------------------- queries

func (s *Service) ListGroups(ctx context.Context) ([]Group, error) {
	rows, err := s.db.Query(ctx, `SELECT id, slug, name FROM groups ORDER BY id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Group, error) {
		var g Group
		err := r.Scan(&g.ID, &g.Slug, &g.Name)
		return g, err
	})
}

// querier is satisfied by both the pool and a transaction.
type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

const envSelect = `
SELECT e.id, e.name, g.slug, g.name, e.namespace, e.url, e.description, e.active
FROM environments e
JOIN groups g ON g.id = e.group_id`

func scanEnv(r pgx.CollectableRow) (Environment, error) {
	var e Environment
	err := r.Scan(&e.ID, &e.Name, &e.Group, &e.GroupName, &e.Namespace, &e.URL, &e.Description, &e.Active)
	if err != nil {
		return e, err
	}
	e.Claims = []Claim{}
	return e, nil
}

const claimSelect = `
SELECT c.id, e.name, c.whole_env, c.lane, sv.id, sv.name, sv.gitlab_project, sv.kind, c.username, c.branch, c.purpose, c.ticket, c.ticket_url,
       c.source, c.members, c.started_at, c.expires_at, c.released_at, c.release_reason,
       COALESCE(c.transferred_from, ''), COALESCE(c.transferred_to, '')
FROM claims c
JOIN environments e ON e.id = c.environment_id
LEFT JOIN services sv ON sv.id = c.service_id`

func scanClaim(r pgx.CollectableRow) (Claim, error) {
	var c Claim
	var svID *int
	var svName, svProject, svKind *string
	err := r.Scan(&c.ID, &c.Env, &c.WholeEnv, &c.Lane, &svID, &svName, &svProject, &svKind, &c.Username, &c.Branch, &c.Purpose, &c.Ticket, &c.TicketURL,
		&c.Source, &c.Members, &c.StartedAt, &c.ExpiresAt, &c.ReleasedAt, &c.ReleaseReason, &c.TransferredFrom, &c.TransferredTo)
	if svID != nil {
		c.Service = &ServiceRef{ID: *svID, Name: *svName, Project: *svProject, Kind: *svKind}
	}
	c.normalize()
	return c, err
}

// liveClaims returns the open, unexpired claims on the given environments, whole-env claims first.
func liveClaims(ctx context.Context, q querier, envIDs []int, now time.Time) ([]Claim, map[string][]Claim, error) {
	rows, err := q.Query(ctx, claimSelect+`
		WHERE c.environment_id = ANY($1) AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $2)
		ORDER BY c.whole_env DESC, sv.name, c.started_at`, envIDs, now)
	if err != nil {
		return nil, nil, err
	}
	list, err := pgx.CollectRows(rows, scanClaim)
	if err != nil {
		return nil, nil, err
	}
	byEnv := map[string][]Claim{}
	for _, c := range list {
		byEnv[c.Env] = append(byEnv[c.Env], c)
	}
	return list, byEnv, nil
}

func (s *Service) attachClaims(ctx context.Context, envs []Environment) error {
	ids := make([]int, len(envs))
	for i, e := range envs {
		ids[i] = e.ID
	}
	_, byEnv, err := liveClaims(ctx, s.db, ids, s.Now())
	if err != nil {
		return err
	}
	for i := range envs {
		if cs := byEnv[envs[i].Name]; cs != nil {
			envs[i].Claims = cs
		}
	}
	return s.attachQueue(ctx, envs, ids)
}

func (s *Service) ListEnvironments(ctx context.Context, group string, includeInactive bool) ([]Environment, error) {
	rows, err := s.db.Query(ctx, envSelect+`
		WHERE ($1 = '' OR g.slug = $1) AND (e.active OR $2)
		ORDER BY g.id, e.name`, group, includeInactive)
	if err != nil {
		return nil, err
	}
	envs, err := pgx.CollectRows(rows, scanEnv)
	if err != nil {
		return nil, err
	}
	return envs, s.attachClaims(ctx, envs)
}

func (s *Service) GetEnvironment(ctx context.Context, name string) (*Environment, error) {
	rows, err := s.db.Query(ctx, envSelect+` WHERE e.name = $1`, name)
	if err != nil {
		return nil, err
	}
	e, err := pgx.CollectExactlyOneRow(rows, scanEnv)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotFound("environment " + name)
	}
	if err != nil {
		return nil, err
	}
	envs := []Environment{e}
	if err := s.attachClaims(ctx, envs); err != nil {
		return nil, err
	}
	return &envs[0], nil
}

func (s *Service) History(ctx context.Context, name string, limit int) (*History, error) {
	env, err := s.GetEnvironment(ctx, name)
	if err != nil {
		return nil, err
	}
	h := &History{Claims: []Claim{}}

	rows, err := s.db.Query(ctx, claimSelect+`
		WHERE c.environment_id = $1 ORDER BY c.started_at DESC, c.id DESC LIMIT $2`, env.ID, limit)
	if err != nil {
		return nil, err
	}
	if h.Claims, err = pgx.CollectRows(rows, scanClaim); err != nil {
		return nil, err
	}
	return h, nil
}

// ---------------------------------------------------------------- services

// ListServices returns the services of a group (all groups when group is "").
func (s *Service) ListServices(ctx context.Context, group string) ([]AppService, error) {
	rows, err := s.db.Query(ctx, `
		SELECT sv.id, g.slug, sv.name, sv.gitlab_project, sv.kind, sv.source
		FROM services sv JOIN groups g ON g.id = sv.group_id
		WHERE $1 = '' OR g.slug = $1
		ORDER BY g.id, sv.name`, group)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (AppService, error) {
		var sv AppService
		err := r.Scan(&sv.ID, &sv.Group, &sv.Name, &sv.Project, &sv.Kind, &sv.Source)
		return sv, err
	})
}

var projectRe = regexp.MustCompile(`^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$`)

var (
	feDir    = regexp.MustCompile(`(^|/)(frontend|fe|web|ui|webapp)/`)
	beDir    = regexp.MustCompile(`(^|/)(backend|be|api|services)/`)
	feSuffix = regexp.MustCompile(`-(web|fe|ui|portal|webapp)$`)
	beSuffix = regexp.MustCompile(`-(svc|service|api|be)$`)
)

// guessKind tells BE from FE by the GitLab path: a frontend/ or backend/ folder first, then the
// project's suffix (-web, -svc, ...). Keep in sync with migration 0005.
func guessKind(project string) string {
	p := strings.ToLower(project)
	switch {
	case feDir.MatchString(p):
		return "fe"
	case beDir.MatchString(p):
		return "be"
	case feSuffix.MatchString(p):
		return "fe"
	case beSuffix.MatchString(p):
		return "be"
	}
	return "other"
}

var validKind = map[string]bool{"be": true, "fe": true, "other": true}

// serviceName is the last segment of a project path: minerva/backend/payment-svc -> payment-svc.
func serviceName(project string) string {
	return project[strings.LastIndex(project, "/")+1:]
}

type ServiceInput struct {
	Group   string `json:"group"`
	Name    string `json:"name"`
	Project string `json:"project"`
	Kind    string `json:"kind"` // optional; guessed from the project path
}

func (s *Service) CreateService(ctx context.Context, actor string, in ServiceInput) (*AppService, error) {
	in.Project = strings.Trim(strings.TrimSpace(in.Project), "/")
	if !projectRe.MatchString(in.Project) {
		return nil, errInvalid("project GitLab harus berupa path lengkap, mis. minerva/backend/payment-svc")
	}
	if strings.TrimSpace(in.Name) == "" {
		in.Name = serviceName(in.Project)
	}
	if in.Kind == "" {
		in.Kind = guessKind(in.Project)
	}
	if !validKind[in.Kind] {
		return nil, errInvalid("kind harus be, fe, atau other")
	}
	sv := &AppService{Group: in.Group, Name: strings.TrimSpace(in.Name), Project: in.Project, Kind: in.Kind, Source: "admin"}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			INSERT INTO services (group_id, name, gitlab_project, kind, source)
			SELECT id, $2, $3, $4, 'admin' FROM groups WHERE slug = $1 RETURNING id`,
			in.Group, sv.Name, sv.Project, sv.Kind).Scan(&sv.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound("group " + in.Group)
		}
		if isUniqueViolation(err) {
			return &Error{Status: http.StatusConflict, Code: "exists", Message: in.Project + " sudah terdaftar di group ini"}
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, actor, "create_service", "", in.Group+"/"+sv.Project)
	})
	if err != nil {
		return nil, err
	}
	return sv, nil
}

// ServiceItem is one service in an import: a GitLab project path ("minerva/backend/payment-svc")
// or an object {"project": ..., "name": ..., "kind": "be"|"fe"|"other"}.
type ServiceItem struct {
	Project string `json:"project"`
	Name    string `json:"name"`
	Kind    string `json:"kind"`
}

func (it *ServiceItem) UnmarshalJSON(b []byte) error {
	var project string
	if err := json.Unmarshal(b, &project); err == nil {
		*it = ServiceItem{Project: project}
		return nil
	}
	type plain ServiceItem
	var p plain
	if err := json.Unmarshal(b, &p); err != nil {
		return errInvalid("tiap service harus berupa path project GitLab atau objek {\"project\", \"name\", \"kind\"}")
	}
	*it = ServiceItem(p)
	return nil
}

// ImportResult says what an import did to each service.
type ImportResult struct {
	Group   string `json:"group"`
	Project string `json:"project"`
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Status  string `json:"status"` // created | updated | unchanged
}

const maxImport = 1000

// ImportServices registers many services at once, keyed by group slug, so a team with many BE
// services does not have to add them one by one. Existing services
// (same group and project) are kept; a name or kind given in the import updates them. Services
// missing from the import are left alone. All or nothing: one invalid entry rejects the import.
func (s *Service) ImportServices(ctx context.Context, actor string, in map[string][]ServiceItem) ([]ImportResult, error) {
	type row struct {
		ImportResult
		explicitName, explicitKind bool
	}
	var rows []row
	seen := map[string]bool{}
	groups := make([]string, 0, len(in))
	for g := range in {
		groups = append(groups, g)
	}
	sort.Strings(groups)
	for _, g := range groups {
		for _, it := range in[g] {
			project := strings.Trim(strings.TrimSpace(it.Project), "/")
			if !projectRe.MatchString(project) {
				return nil, errInvalid("%q bukan path project GitLab lengkap (mis. minerva/backend/payment-svc)", it.Project)
			}
			key := g + "\x00" + strings.ToLower(project)
			if seen[key] {
				continue
			}
			seen[key] = true
			r := row{ImportResult: ImportResult{Group: g, Project: project, Name: strings.TrimSpace(it.Name), Kind: strings.ToLower(strings.TrimSpace(it.Kind))}}
			r.explicitName, r.explicitKind = r.Name != "", r.Kind != ""
			if !r.explicitName {
				r.Name = serviceName(project)
			}
			if !r.explicitKind {
				r.Kind = guessKind(project)
			}
			if !validKind[r.Kind] {
				return nil, errInvalid("kind %s harus be, fe, atau other", project)
			}
			rows = append(rows, r)
		}
	}
	if len(rows) == 0 {
		return nil, errInvalid("tidak ada service di JSON")
	}
	if len(rows) > maxImport {
		return nil, errInvalid("maksimal %d service sekali import", maxImport)
	}
	out := make([]ImportResult, 0, len(rows))
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		groupIDs := map[string]int{}
		for _, g := range groups {
			var id int
			err := tx.QueryRow(ctx, `SELECT id FROM groups WHERE slug = $1`, g).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				return errNotFound("group " + g)
			}
			if err != nil {
				return err
			}
			groupIDs[g] = id
		}
		counts := map[string]int{}
		for _, r := range rows {
			var oldName, oldKind string
			err := tx.QueryRow(ctx, `SELECT name, kind FROM services WHERE group_id = $1 AND gitlab_project = $2`,
				groupIDs[r.Group], r.Project).Scan(&oldName, &oldKind)
			switch {
			case errors.Is(err, pgx.ErrNoRows):
				if _, err := tx.Exec(ctx, `INSERT INTO services (group_id, name, gitlab_project, kind, source) VALUES ($1, $2, $3, $4, 'admin')`,
					groupIDs[r.Group], r.Name, r.Project, r.Kind); err != nil {
					return err
				}
				r.Status = "created"
			case err != nil:
				return err
			default:
				name, kind := oldName, oldKind
				if r.explicitName {
					name = r.Name
				}
				if r.explicitKind {
					kind = r.Kind
				}
				r.Name, r.Kind, r.Status = name, kind, "unchanged"
				if name != oldName || kind != oldKind {
					if _, err := tx.Exec(ctx, `UPDATE services SET name = $3, kind = $4 WHERE group_id = $1 AND gitlab_project = $2`,
						groupIDs[r.Group], r.Project, name, kind); err != nil {
						return err
					}
					r.Status = "updated"
				}
			}
			counts[r.Status]++
			out = append(out, r.ImportResult)
		}
		return audit(ctx, tx, actor, "import_services", "", fmt.Sprintf("groups=%s created=%d updated=%d unchanged=%d",
			strings.Join(groups, ","), counts["created"], counts["updated"], counts["unchanged"]))
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// DeleteService removes a service that no open claim is using.
func (s *Service) DeleteService(ctx context.Context, actor string, id int) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var open int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM claims WHERE service_id = $1 AND released_at IS NULL
			AND (expires_at IS NULL OR expires_at > $2)`, id, s.Now()).Scan(&open); err != nil {
			return err
		}
		if open > 0 {
			return &Error{Status: http.StatusConflict, Code: "in_use", Message: "service ini masih di-claim; lepaskan dulu claim-nya"}
		}
		// Past claims keep their history but lose the link.
		if _, err := tx.Exec(ctx, `UPDATE claims SET service_id = NULL, whole_env = true WHERE service_id = $1 AND released_at IS NOT NULL`, id); err != nil {
			return err
		}
		var project string
		err := tx.QueryRow(ctx, `DELETE FROM services WHERE id = $1 RETURNING gitlab_project`, id).Scan(&project)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound("service")
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, actor, "delete_service", "", project)
	})
}

type ServiceUpdate struct {
	Name *string `json:"name"`
	Kind *string `json:"kind"`
}

// UpdateService renames a service or changes its type (BE/FE).
func (s *Service) UpdateService(ctx context.Context, actor string, id int, in ServiceUpdate) (*AppService, error) {
	if in.Kind != nil && !validKind[*in.Kind] {
		return nil, errInvalid("kind harus be, fe, atau other")
	}
	if in.Name != nil && strings.TrimSpace(*in.Name) == "" {
		return nil, errInvalid("nama service tidak boleh kosong")
	}
	var sv AppService
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var name *string
		if in.Name != nil {
			n := strings.TrimSpace(*in.Name)
			name = &n
		}
		err := tx.QueryRow(ctx, `
			UPDATE services sv SET name = COALESCE($2, sv.name), kind = COALESCE($3, sv.kind)
			FROM groups g WHERE g.id = sv.group_id AND sv.id = $1
			RETURNING sv.id, g.slug, sv.name, sv.gitlab_project, sv.kind, sv.source`, id, name, in.Kind).
			Scan(&sv.ID, &sv.Group, &sv.Name, &sv.Project, &sv.Kind, &sv.Source)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound("service")
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, actor, "update_service", "", fmt.Sprintf("%s name=%s kind=%s", sv.Project, sv.Name, sv.Kind))
	})
	if err != nil {
		return nil, err
	}
	return &sv, nil
}

// ---------------------------------------------------------------- claim lifecycle

type ClaimInput struct {
	Duration   time.Duration
	Indefinite bool // no time limit; requires Policy.AllowIndefinite and a purpose
	// ServiceID is the service the claim is about (0 = none). WholeEnv locks the whole env;
	// without it the claim covers only ServiceID, so others can claim other services.
	ServiceID  int
	ServiceIDs []int // several services at once (multi-service claim); merged with ServiceID
	WholeEnv   bool
	// Lane picks the rules for service claims: LaneBE (one holder per env, who may hold several
	// services) or LaneFE (one per env). With either, ServiceID is optional: a Backend claim that
	// names no service covers every BE service of the env. Empty: taken from each service's kind.
	Lane      string
	Branch    string
	Purpose   string
	Ticket    string // ticket code (ITSM-1234); shared by the session
	TicketURL string // optional link to the ticket
	Members   []string
	Source    string // web | ci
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
}

func (s *Service) lockEnv(ctx context.Context, tx pgx.Tx, where string, arg any) (*lockedEnv, error) {
	var e lockedEnv
	err := tx.QueryRow(ctx, `
		SELECT e.id, e.name, e.group_id, e.active
		FROM environments e JOIN groups g ON g.id = e.group_id
		WHERE `+where+` FOR UPDATE OF e`, arg).Scan(&e.ID, &e.Name, &e.GroupID, &e.Active)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotFound("environment")
	}
	return &e, err
}

// openClaims returns the live claims on env, first closing out ones that have expired
// but not yet been swept by the reaper.
func (s *Service) openClaims(ctx context.Context, tx pgx.Tx, envID int, now time.Time) ([]Claim, error) {
	if _, err := tx.Exec(ctx, `
		UPDATE claims SET released_at = expires_at, release_reason = 'expired'
		WHERE environment_id = $1 AND released_at IS NULL AND expires_at <= $2`, envID, now); err != nil {
		return nil, err
	}
	list, _, err := liveClaims(ctx, tx, []int{envID}, now)
	return list, err
}

// lockClaim locks the claim's environment and returns the claim if it is still open.
func (s *Service) lockClaim(ctx context.Context, tx pgx.Tx, id int64) (*lockedEnv, *Claim, error) {
	env, err := s.lockEnv(ctx, tx, `e.id = (SELECT environment_id FROM claims WHERE id = $1)`, id)
	if err != nil {
		var de *Error
		if errors.As(err, &de) && de.Code == "not_found" {
			return nil, nil, errNotFound("claim")
		}
		return nil, nil, err
	}
	open, err := s.openClaims(ctx, tx, env.ID, s.Now())
	if err != nil {
		return nil, nil, err
	}
	for _, c := range open {
		if c.ID == id {
			return env, &c, nil
		}
	}
	return nil, nil, &Error{Status: http.StatusConflict, Code: "not_held", Message: "claim ini sudah tidak aktif"}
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

// conflict returns the open claim that blocks a new claim of the given scope, if any.
//   - a whole-env claim is blocked by any open claim;
//   - a service claim is blocked by a whole-env claim or a claim on the same service.

// maxServicesPerClaim bounds a multi-service claim.
const maxServicesPerClaim = 20

// Claim creates one claim; see ClaimMany.
func (s *Service) Claim(ctx context.Context, actor, envName string, in ClaimInput) (*Claim, error) {
	list, err := s.ClaimMany(ctx, actor, envName, in)
	if err != nil {
		return nil, err
	}
	return &list[0], nil
}

// session returns holder's open claims in one env (their "session"): everything one person
// holds there, shown and managed together.
func session(open []Claim, holder string) []Claim {
	var out []Claim
	for _, c := range open {
		if strings.EqualFold(c.Username, holder) {
			out = append(out, c)
		}
	}
	return out
}

// ClaimMany claims the whole env, or one or more services of it, in one transaction.
//
// Service claims join the holder's session in that env: they share one member list (the union)
// and timed claims share one end time (the latest). So a BE dev who claims payment-svc for 4 hours
// and later adds cart-svc gets both until the same time, extended and released together.
func (s *Service) ClaimMany(ctx context.Context, actor, envName string, in ClaimInput) ([]Claim, error) {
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
	ticket, ticketURL, err := cleanTicket(in.Ticket, in.TicketURL)
	if err != nil {
		return nil, err
	}
	ids := []int{}
	seen := map[int]bool{}
	for _, id := range append([]int{in.ServiceID}, in.ServiceIDs...) {
		if id > 0 && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if in.WholeEnv {
		in.Lane = ""
	} else if in.Lane != "" && in.Lane != LaneBE && in.Lane != LaneFE {
		return nil, errInvalid("pilih Backend atau Frontend")
	}
	switch {
	case !in.WholeEnv && in.Lane == "" && len(ids) == 0:
		return nil, errInvalid("pilih Backend, Frontend, atau seluruh env")
	case in.Lane == LaneFE && len(ids) > 1:
		return nil, errInvalid("frontend hanya satu per env; pilih satu service FE")
	case in.WholeEnv && len(ids) > 1:
		return nil, errInvalid("claim seluruh env hanya bisa menyebut satu service")
	case len(ids) > maxServicesPerClaim:
		return nil, errInvalid("maksimal %d service sekali claim", maxServicesPerClaim)
	}
	members, err := cleanMembers(actor, in.Members)
	if err != nil {
		return nil, err
	}
	if in.Source == "" {
		in.Source = "web"
	}
	var created []Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, err := s.lockEnv(ctx, tx, `e.name = $1`, envName)
		if err != nil {
			return errNotFound("environment " + envName)
		}
		if !env.Active {
			return errForbidden("%s sedang dinonaktifkan", env.Name)
		}

		services := make([]*ServiceRef, 0, len(ids))
		for _, id := range ids {
			var sv ServiceRef
			err := tx.QueryRow(ctx, `SELECT id, name, gitlab_project, kind FROM services WHERE id = $1 AND group_id = $2`,
				id, env.GroupID).Scan(&sv.ID, &sv.Name, &sv.Project, &sv.Kind)
			if errors.Is(err, pgx.ErrNoRows) {
				return errInvalid("service tidak terdaftar di group %s", env.Name)
			}
			if err != nil {
				return err
			}
			services = append(services, &sv)
		}
		if in.Lane == LaneFE && len(services) == 0 {
			// The group's only FE project, if there is exactly one, so versions and branches line up.
			rows, err := tx.Query(ctx, `SELECT id, name, gitlab_project, kind FROM services WHERE group_id = $1 AND kind = 'fe'`, env.GroupID)
			if err != nil {
				return err
			}
			fes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[ServiceRef])
			if err != nil {
				return err
			}
			if len(fes) == 1 {
				services = append(services, &fes[0])
			}
		}
		// The lane of each claim: FE services always use the FE lane.
		lanes := make([]string, 0, len(services))
		feCount := 0
		for _, sv := range services {
			lane := in.Lane
			switch {
			case in.WholeEnv:
				lane = ""
			case sv != nil && sv.Kind == "fe" && in.Lane == LaneBE:
				return errInvalid("%s adalah service FE; claim lewat Frontend", sv.Name)
			case in.Lane == LaneFE && sv != nil && sv.Kind == "be":
				return errInvalid("%s adalah service BE; claim lewat Backend", sv.Name)
			case lane == "" && sv != nil && sv.Kind == "fe":
				lane = LaneFE
			case lane == "":
				lane = LaneBE
			}
			if lane == LaneFE {
				feCount++
			}
			lanes = append(lanes, lane)
		}
		if feCount > 1 {
			return errInvalid("frontend hanya satu per env; claim satu service FE saja")
		}
		if len(services) == 0 {
			services = append(services, nil) // whole env (or an FE claim), no service named
			lanes = append(lanes, in.Lane)
		}

		open, err := s.openClaims(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		for i, sv := range services {
			t := target{whole: in.WholeEnv, fe: lanes[i] == LaneFE, be: lanes[i] == LaneBE, holder: actor}
			if sv != nil {
				t.serviceID = sv.ID
			}
			cur := conflict(open, t)
			if cur == nil {
				continue
			}
			if t.fe && cur.Lane == LaneFE && !strings.EqualFold(cur.Username, actor) {
				return &Error{Status: http.StatusConflict, Code: "env_held", Claim: cur,
					Message: fmt.Sprintf("frontend %s sedang dipakai @%s (%s) %s; FE hanya satu per env, antre saja",
						env.Name, cur.Username, cur.name(), cur.Until())}
			}
			if t.be && cur.Lane == LaneBE && !strings.EqualFold(cur.Username, actor) {
				return &Error{Status: http.StatusConflict, Code: "env_held", Claim: cur,
					Message: fmt.Sprintf("backend %s sedang dipakai @%s (%s) %s; BE hanya satu pemegang per env supaya migrasi database tidak bentrok, antre saja",
						env.Name, cur.Username, strings.Join(serviceNames(open, cur.Username, LaneBE), ", "), cur.Until())}
			}
			if strings.EqualFold(cur.Username, actor) && cur.WholeEnv == in.WholeEnv {
				return &Error{Status: http.StatusConflict, Code: "already_yours", Claim: cur,
					Message: fmt.Sprintf("%s sudah kamu pegang; tambah waktunya saja", cur.Scope(env.Name))}
			}
			if in.WholeEnv && !cur.WholeEnv {
				return &Error{Status: http.StatusConflict, Code: "env_held", Claim: cur,
					Message: fmt.Sprintf("tidak bisa claim seluruh %s: %s sedang dipakai @%s. Claim service lain saja, atau tunggu dilepas",
						env.Name, cur.Scope(env.Name), cur.Username)}
			}
			return errHeld(env.Name, cur)
		}

		// The per-person limit counts environments, not claims: several services in one env count once.
		mine := session(open, actor)
		// A Backend claim that names no service adds nothing once the actor holds the env's Backend.
		if in.Lane == LaneBE && services[0] == nil {
			for _, c := range mine {
				if c.Lane == LaneBE {
					return &Error{Status: http.StatusConflict, Code: "already_yours", Claim: &c,
						Message: fmt.Sprintf("Backend %s sudah kamu pegang; tambah waktunya saja", env.Name)}
				}
			}
		}
		if len(mine) == 0 {
			held, err := s.envsHeld(ctx, tx, env, actor, now)
			if err != nil {
				return err
			}
			if held >= s.policy.MaxClaimsPerGroup {
				return &Error{Status: http.StatusConflict, Code: "limit_reached",
					Message: fmt.Sprintf("kamu sudah memegang %d env di group ini (maksimal %d); lepaskan salah satu dulu",
						held, s.policy.MaxClaimsPerGroup)}
			}
		}

		// Join the session: one member list, one end time for the timed claims.
		var expiresAt *time.Time
		if !in.Indefinite {
			exp := now.Add(dur)
			for _, c := range mine {
				if c.ExpiresAt != nil && c.ExpiresAt.After(exp) {
					exp = *c.ExpiresAt
				}
			}
			expiresAt = &exp
		}
		// One ticket per session: a new one replaces it, a claim made without one inherits it.
		if ticket == "" && ticketURL == "" {
			for _, c := range mine {
				if c.Ticket != "" || c.TicketURL != "" {
					ticket, ticketURL = c.Ticket, c.TicketURL
					break
				}
			}
		} else if len(mine) > 0 {
			if _, err := tx.Exec(ctx, `UPDATE claims SET ticket = $2, ticket_url = $3 WHERE id = ANY($1)`,
				claimIDs(mine), ticket, ticketURL); err != nil {
				return err
			}
		}
		if len(mine) > 0 {
			all := append([]string{}, members...)
			for _, c := range mine {
				all = append(all, c.Members...)
			}
			if members, err = cleanMembers(actor, all); err != nil {
				return err
			}
			ids := make([]int64, len(mine))
			for i, c := range mine {
				ids[i] = c.ID
			}
			if _, err := tx.Exec(ctx, `
				UPDATE claims SET members = $2,
				  expires_at = CASE WHEN expires_at IS NOT NULL AND $3::timestamptz IS NOT NULL AND expires_at < $3 THEN $3 ELSE expires_at END,
				  reminded_at = CASE WHEN expires_at IS NOT NULL AND $3::timestamptz IS NOT NULL AND expires_at < $3 THEN NULL ELSE reminded_at END
				WHERE id = ANY($1)`, ids, members, expiresAt); err != nil {
				return err
			}
		}

		for i, sv := range services {
			claim := Claim{Env: env.Name, WholeEnv: in.WholeEnv, Lane: lanes[i], Service: sv, Username: actor,
				Branch: strings.TrimSpace(in.Branch), Purpose: strings.TrimSpace(in.Purpose), Ticket: ticket, TicketURL: ticketURL,
				Source: in.Source, StartedAt: now, Members: members, ExpiresAt: expiresAt}
			claim.normalize()
			var serviceID *int
			if sv != nil {
				serviceID = &sv.ID
			}
			err = tx.QueryRow(ctx, `
				INSERT INTO claims (environment_id, whole_env, service_id, username, branch, purpose, source, started_at, expires_at, members, ticket, ticket_url, lane)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
				env.ID, claim.WholeEnv, serviceID, claim.Username, claim.Branch, claim.Purpose, claim.Source,
				claim.StartedAt, claim.ExpiresAt, claim.Members, claim.Ticket, claim.TicketURL, claim.Lane).Scan(&claim.ID)
			if isUniqueViolation(err) {
				return &Error{Status: http.StatusConflict, Code: "env_held", Message: claim.Scope(env.Name) + " baru saja di-claim orang lain"}
			}
			if err != nil {
				return err
			}
			created = append(created, claim)
		}
		if err := cancelOwnQueue(ctx, tx, env.ID, actor, in.WholeEnv, feCount > 0 || in.Lane == LaneFE, slices.Contains(lanes, LaneBE), ids, now); err != nil {
			return err
		}
		until := "indefinite"
		if expiresAt != nil {
			until = expiresAt.Format(time.RFC3339)
		}
		return audit(ctx, tx, actor, "claim", env.Name, fmt.Sprintf("scope=%s until=%s branch=%s source=%s members=%s",
			ScopeOf(env.Name, created), until, strings.TrimSpace(in.Branch), in.Source, strings.Join(members, ",")))
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// serviceNames lists what holder holds in one lane, for messages ("payment-svc, cart-svc").
func serviceNames(open []Claim, holder, lane string) []string {
	var out []string
	for i := range open {
		if open[i].Lane == lane && strings.EqualFold(open[i].Username, holder) {
			out = append(out, open[i].name())
		}
	}
	return out
}

// envsHeld counts the other envs of env's group that user holds something in (the per-person limit).
func (s *Service) envsHeld(ctx context.Context, tx pgx.Tx, env *lockedEnv, user string, now time.Time) (int, error) {
	var held int
	err := tx.QueryRow(ctx, `
		SELECT count(DISTINCT c.environment_id) FROM claims c JOIN environments e ON e.id = c.environment_id
		WHERE e.group_id = $1 AND lower(c.username) = lower($2) AND c.environment_id <> $4
		  AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $3)`,
		env.GroupID, user, now, env.ID).Scan(&held)
	return held, err
}

// Extend pushes the expiry of a claim by d, capped at MaxClaim from now (holder or admin).
func (s *Service) Extend(ctx context.Context, actor string, claimID int64, d time.Duration, isAdmin bool) (*Claim, error) {
	dur, err := s.checkDuration(d)
	if err != nil {
		return nil, err
	}
	var claim *Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, cur, err := s.lockClaim(ctx, tx, claimID)
		if err != nil {
			return err
		}
		if !strings.EqualFold(cur.Username, actor) && !isAdmin {
			return errForbidden("%s dipegang @%s, bukan kamu", cur.Scope(env.Name), cur.Username)
		}
		if cur.ExpiresAt == nil {
			return errInvalid("claim %s tanpa batas waktu, tidak perlu di-extend", cur.Scope(env.Name))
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
		return audit(ctx, tx, actor, "extend", env.Name, cur.Scope(env.Name)+" until="+newExp.Format(time.RFC3339))
	})
	return claim, err
}

func (s *Service) Release(ctx context.Context, actor string, claimID int64, isAdmin bool) (*Claim, error) {
	var released *Claim
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, cur, err := s.lockClaim(ctx, tx, claimID)
		if err != nil {
			return err
		}
		reason := "released"
		if !strings.EqualFold(cur.Username, actor) {
			if !isAdmin {
				return errForbidden("%s dipegang @%s, bukan kamu", cur.Scope(env.Name), cur.Username)
			}
			reason = "admin"
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET released_at = $2, release_reason = $3 WHERE id = $1`,
			cur.ID, now, reason); err != nil {
			return err
		}
		released = cur
		return audit(ctx, tx, actor, "release", env.Name, cur.Scope(env.Name)+" holder="+cur.Username+" reason="+reason)
	})
	if err != nil {
		return nil, err
	}
	return released, nil
}

// UpdateMembers replaces the member list of a claim (holder or admin only).
func (s *Service) UpdateMembers(ctx context.Context, actor string, claimID int64, members []string, isAdmin bool) (*Claim, error) {
	var claim *Claim
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, cur, err := s.lockClaim(ctx, tx, claimID)
		if err != nil {
			return err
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
		return audit(ctx, tx, actor, "update_members", env.Name, cur.Scope(env.Name)+" "+strings.Join(clean, ","))
	})
	return claim, err
}

// ---------------------------------------------------------------- sessions

// withSession locks env, loads holder's open claims there and checks that actor may change them.
func (s *Service) withSession(ctx context.Context, tx pgx.Tx, actor, envName, holder string, isAdmin bool) (*lockedEnv, []Claim, error) {
	if holder == "" {
		holder = actor
	}
	env, err := s.lockEnv(ctx, tx, `e.name = $1`, envName)
	if err != nil {
		return nil, nil, errNotFound("environment " + envName)
	}
	open, err := s.openClaims(ctx, tx, env.ID, s.Now())
	if err != nil {
		return nil, nil, err
	}
	mine := session(open, holder)
	if len(mine) == 0 {
		return nil, nil, &Error{Status: http.StatusConflict, Code: "not_held", Message: fmt.Sprintf("@%s tidak memegang apa pun di %s", holder, env.Name)}
	}
	if !strings.EqualFold(holder, actor) && !isAdmin {
		return nil, nil, errForbidden("%s dipegang @%s, bukan kamu", ScopeOf(env.Name, mine), holder)
	}
	return env, mine, nil
}

func claimIDs(cs []Claim) []int64 {
	ids := make([]int64, len(cs))
	for i, c := range cs {
		ids[i] = c.ID
	}
	return ids
}

// ExtendSession adds d to all of holder's timed claims in env, which then end together
// (at the latest end time plus d, capped at MaxClaim from now).
func (s *Service) ExtendSession(ctx context.Context, actor, envName, holder string, d time.Duration, isAdmin bool) ([]Claim, error) {
	dur, err := s.checkDuration(d)
	if err != nil {
		return nil, err
	}
	var out []Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, mine, err := s.withSession(ctx, tx, actor, envName, holder, isAdmin)
		if err != nil {
			return err
		}
		var timed []Claim
		var base time.Time
		for _, c := range mine {
			if c.ExpiresAt != nil {
				timed = append(timed, c)
				if c.ExpiresAt.After(base) {
					base = *c.ExpiresAt
				}
			}
		}
		if len(timed) == 0 {
			return errInvalid("claim %s tanpa batas waktu, tidak perlu di-extend", ScopeOf(env.Name, mine))
		}
		newExp := base.Add(dur)
		if limit := s.Now().Add(s.policy.MaxClaim); newExp.After(limit) {
			newExp = limit
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET expires_at = $2, reminded_at = NULL WHERE id = ANY($1)`,
			claimIDs(timed), newExp); err != nil {
			return err
		}
		for i := range timed {
			timed[i].ExpiresAt = &newExp
		}
		out = timed
		return audit(ctx, tx, actor, "extend", env.Name, ScopeOf(env.Name, timed)+" until="+newExp.Format(time.RFC3339))
	})
	return out, err
}

// ReleaseSession releases everything holder holds in env at once.
func (s *Service) ReleaseSession(ctx context.Context, actor, envName, holder string, isAdmin bool) ([]Claim, error) {
	var out []Claim
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, mine, err := s.withSession(ctx, tx, actor, envName, holder, isAdmin)
		if err != nil {
			return err
		}
		reason := "released"
		if !strings.EqualFold(mine[0].Username, actor) {
			reason = "admin"
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET released_at = $2, release_reason = $3 WHERE id = ANY($1)`,
			claimIDs(mine), s.Now(), reason); err != nil {
			return err
		}
		out = mine
		return audit(ctx, tx, actor, "release", env.Name, ScopeOf(env.Name, mine)+" holder="+mine[0].Username+" reason="+reason)
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// UpdateSessionMembers sets one member list on all of holder's claims in env.
func (s *Service) UpdateSessionMembers(ctx context.Context, actor, envName, holder string, members []string, isAdmin bool) ([]Claim, error) {
	var out []Claim
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, mine, err := s.withSession(ctx, tx, actor, envName, holder, isAdmin)
		if err != nil {
			return err
		}
		clean, err := cleanMembers(mine[0].Username, members)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET members = $2 WHERE id = ANY($1)`, claimIDs(mine), clean); err != nil {
			return err
		}
		for i := range mine {
			mine[i].Members = clean
		}
		out = mine
		return audit(ctx, tx, actor, "update_members", env.Name, ScopeOf(env.Name, mine)+" "+strings.Join(clean, ","))
	})
	return out, err
}

// ---------------------------------------------------------------- background sweeps

// Sweep releases expired claims. It is safe to run from several replicas at once.
func (s *Service) Sweep(ctx context.Context) error {
	_, err := s.db.Exec(ctx, `
		UPDATE claims SET released_at = expires_at, release_reason = 'expired'
		WHERE released_at IS NULL AND expires_at <= $1`, s.Now())
	return err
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
	Slug string `json:"slug"`
	Name string `json:"name"`
}

func (s *Service) UpsertGroup(ctx context.Context, actor string, in GroupInput) error {
	if !slugRe.MatchString(in.Slug) || strings.TrimSpace(in.Name) == "" {
		return errInvalid("slug (huruf kecil, angka, '-') dan name wajib diisi")
	}
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `
			INSERT INTO groups (slug, name) VALUES ($1, $2)
			ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name`,
			in.Slug, strings.TrimSpace(in.Name)); err != nil {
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
