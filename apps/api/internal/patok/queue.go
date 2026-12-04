package patok

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// QueueTurn is how long the first person in line has to claim a freed service before the next
// person is told. Nothing is reserved meanwhile; it only keeps Teams from pinging everyone at once.
const QueueTurn = 15 * time.Minute

const queueSelect = `
SELECT q.id, e.name, q.whole_env, sv.id, sv.name, sv.gitlab_project, sv.kind, q.username, q.created_at
FROM queue q
JOIN environments e ON e.id = q.environment_id
LEFT JOIN services sv ON sv.id = q.service_id`

func scanQueue(r pgx.CollectableRow) (QueueEntry, error) {
	var q QueueEntry
	var svID *int
	var svName, svProject, svKind *string
	err := r.Scan(&q.ID, &q.Env, &q.WholeEnv, &svID, &svName, &svProject, &svKind, &q.Username, &q.CreatedAt)
	if svID != nil {
		q.Service = &ServiceRef{ID: *svID, Name: *svName, Project: *svProject, Kind: *svKind}
	}
	return q, err
}

// queueTarget identifies what an entry waits for: the whole env (0) or a service id.
func (q *QueueEntry) target() int {
	if q.WholeEnv || q.Service == nil {
		return 0
	}
	return q.Service.ID
}

func (s *Service) attachQueue(ctx context.Context, envs []Environment, ids []int) error {
	rows, err := s.db.Query(ctx, queueSelect+`
		WHERE q.environment_id = ANY($1) AND q.notified_at IS NULL AND q.cancelled_at IS NULL
		ORDER BY q.created_at, q.id`, ids)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, scanQueue)
	if err != nil {
		return err
	}
	byEnv := map[string][]QueueEntry{}
	pos := map[string]int{}
	for _, q := range list {
		k := fmt.Sprintf("%s/%d", q.Env, q.target())
		pos[k]++
		q.Position = pos[k]
		byEnv[q.Env] = append(byEnv[q.Env], q)
	}
	for i := range envs {
		envs[i].Queue = byEnv[envs[i].Name]
		if envs[i].Queue == nil {
			envs[i].Queue = []QueueEntry{}
		}
	}
	return nil
}

// JoinQueue puts actor in line for a service (or the whole env) that someone else holds now.
func (s *Service) JoinQueue(ctx context.Context, actor, envName string, serviceID int, wholeEnv bool) (*QueueEntry, error) {
	if !wholeEnv && serviceID == 0 {
		return nil, errInvalid("pilih service yang ingin diantre, atau seluruh env")
	}
	if wholeEnv {
		serviceID = 0
	}
	var entry *QueueEntry
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, err := s.lockEnv(ctx, tx, `e.name = $1`, envName)
		if err != nil {
			return errNotFound("environment " + envName)
		}
		if !env.Active {
			return errForbidden("%s sedang dinonaktifkan", env.Name)
		}
		var svc *ServiceRef
		if serviceID != 0 {
			var sv ServiceRef
			err := tx.QueryRow(ctx, `SELECT id, name, gitlab_project, kind FROM services WHERE id = $1 AND group_id = $2`,
				serviceID, env.GroupID).Scan(&sv.ID, &sv.Name, &sv.Project, &sv.Kind)
			if errors.Is(err, pgx.ErrNoRows) {
				return errInvalid("service tidak terdaftar di group %s", env.Name)
			}
			if err != nil {
				return err
			}
			svc = &sv
		}
		open, err := s.openClaims(ctx, tx, env.ID, s.Now())
		if err != nil {
			return err
		}
		scope := env.Name
		if svc != nil {
			scope += " (" + svc.Name + ")"
		}
		held := conflict(open, wholeEnv, serviceID)
		if held == nil {
			return &Error{Status: http.StatusConflict, Code: "free", Message: scope + " sedang kosong; langsung claim saja"}
		}
		if held.CanDeploy(actor) {
			return &Error{Status: http.StatusConflict, Code: "already_yours", Message: "kamu sudah boleh deploy ke " + held.Scope(env.Name)}
		}
		var sid *int
		if svc != nil {
			sid = &svc.ID
		}
		e := QueueEntry{Env: env.Name, WholeEnv: wholeEnv, Service: svc, Username: actor}
		err = tx.QueryRow(ctx, `
			INSERT INTO queue (environment_id, service_id, whole_env, username, created_at)
			VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`, env.ID, sid, wholeEnv, actor, s.Now()).
			Scan(&e.ID, &e.CreatedAt)
		if isUniqueViolation(err) {
			return &Error{Status: http.StatusConflict, Code: "already_queued", Message: "kamu sudah ada di antrean " + scope}
		}
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `
			SELECT count(*) FROM queue WHERE environment_id = $1 AND COALESCE(service_id, 0) = $2
			  AND notified_at IS NULL AND cancelled_at IS NULL AND (created_at, id) <= ($3, $4)`,
			env.ID, serviceID, e.CreatedAt, e.ID).Scan(&e.Position); err != nil {
			return err
		}
		entry = &e
		return audit(ctx, tx, actor, "queue_join", env.Name, scope)
	})
	return entry, err
}

// LeaveQueue cancels an entry (its owner or an admin).
func (s *Service) LeaveQueue(ctx context.Context, actor string, id int64, isAdmin bool) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var user, env string
		err := tx.QueryRow(ctx, `
			UPDATE queue q SET cancelled_at = $2 FROM environments e
			WHERE e.id = q.environment_id AND q.id = $1 AND q.notified_at IS NULL AND q.cancelled_at IS NULL
			  AND (lower(q.username) = lower($3) OR $4)
			RETURNING q.username, e.name`, id, s.Now(), actor, isAdmin).Scan(&user, &env)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound("antrean")
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, actor, "queue_leave", env, "user="+user)
	})
}

// cancelOwnQueue closes actor's entries for targets they just claimed.
func cancelOwnQueue(ctx context.Context, tx pgx.Tx, envID int, actor string, wholeEnv bool, serviceIDs []int, now time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE queue SET cancelled_at = $5
		WHERE environment_id = $1 AND lower(username) = lower($2) AND notified_at IS NULL AND cancelled_at IS NULL
		  AND ($3 OR service_id = ANY($4))`, envID, actor, wholeEnv, serviceIDs, now)
	return err
}

// ProcessQueue tells the first person waiting for each freed target in env that it is free.
// It runs after releases and on every sweep (which also covers expiry and MR merges), and is
// safe to run concurrently: each env is locked while its queue is processed.
func (s *Service) ProcessQueue(ctx context.Context, envID int) error {
	var events []Event
	var webhook string
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, err := s.lockEnv(ctx, tx, `e.id = $1`, envID)
		if err != nil {
			return err
		}
		webhook = env.Webhook
		if !env.Active {
			return nil
		}
		open, err := s.openClaims(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		// Targets whose turn is still running: someone was told less than QueueTurn ago.
		busy := map[int]bool{}
		rows, err := tx.Query(ctx, `SELECT COALESCE(service_id, 0) FROM queue WHERE environment_id = $1 AND notified_at > $2`,
			env.ID, now.Add(-QueueTurn))
		if err != nil {
			return err
		}
		recent, err := pgx.CollectRows(rows, pgx.RowTo[int])
		if err != nil {
			return err
		}
		for _, t := range recent {
			busy[t] = true
		}
		rows, err = tx.Query(ctx, queueSelect+`
			WHERE q.environment_id = $1 AND q.notified_at IS NULL AND q.cancelled_at IS NULL
			ORDER BY q.created_at, q.id`, env.ID)
		if err != nil {
			return err
		}
		waiting, err := pgx.CollectRows(rows, scanQueue)
		if err != nil {
			return err
		}
		for _, q := range waiting {
			t := q.target()
			if busy[t] || conflict(open, t == 0, t) != nil {
				continue
			}
			busy[t] = true // one person per target per turn
			if _, err := tx.Exec(ctx, `UPDATE queue SET notified_at = $2 WHERE id = $1`, q.ID, now); err != nil {
				return err
			}
			events = append(events, Event{Kind: EventQueueTurn, Env: env.Name, Actor: q.Username, Ref: q.Scope()})
		}
		return nil
	})
	if err != nil {
		return err
	}
	for _, ev := range events {
		s.emit(webhook, ev)
	}
	return nil
}

func (s *Service) processQueueByName(ctx context.Context, envName string) {
	var id int
	if err := s.db.QueryRow(ctx, `SELECT id FROM environments WHERE name = $1`, envName).Scan(&id); err != nil {
		return
	}
	if err := s.ProcessQueue(ctx, id); err != nil {
		slog.Warn("queue: process failed", "env", envName, "err", err)
	}
}

// processAllQueues runs ProcessQueue for every env somebody is waiting on.
func (s *Service) processAllQueues(ctx context.Context) error {
	rows, err := s.db.Query(ctx, `SELECT DISTINCT environment_id FROM queue WHERE notified_at IS NULL AND cancelled_at IS NULL`)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int])
	if err != nil {
		return err
	}
	var errs []error
	for _, id := range ids {
		errs = append(errs, s.ProcessQueue(ctx, id))
	}
	return errors.Join(errs...)
}
