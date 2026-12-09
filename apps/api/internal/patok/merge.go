package patok

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

// MergeInput is a merged merge request, as reported by a GitLab webhook.
type MergeInput struct {
	Project  string // path of the project the MR was merged into, e.g. minerva/backend/payment-svc
	Branch   string // the MR's source branch
	MergedBy string
	URL      string // link to the MR
	Ref      string // "!123"
}

// ReleaseMerged releases the open claims on Project's service whose branch is the merged MR's
// source branch: the work is done, so the service goes back to the pool. One Teams message per
// holder and env. Claims on other services or other branches are untouched.
func (s *Service) ReleaseMerged(ctx context.Context, in MergeInput) ([]Claim, error) {
	in.Project = strings.Trim(in.Project, "/")
	in.Branch = strings.TrimSpace(in.Branch)
	if in.Project == "" || in.Branch == "" {
		return nil, nil
	}
	type hit struct {
		envID   int
		webhook string
		claim   Claim
	}
	var hits []hit
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		rows, err := tx.Query(ctx, `
			UPDATE claims c SET released_at = $3, release_reason = 'merged'
			FROM services sv, environments e, groups g
			WHERE sv.id = c.service_id AND e.id = c.environment_id AND g.id = e.group_id
			  AND sv.gitlab_project = $1 AND c.branch = $2
			  AND c.released_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $3)
			RETURNING e.id, g.teams_webhook_url, c.id, e.name, c.whole_env, sv.id, sv.name, sv.gitlab_project, sv.kind,
			          c.username, c.branch, c.purpose, c.ticket, c.ticket_url, c.source, c.members, c.started_at, c.expires_at`,
			in.Project, in.Branch, now)
		if err != nil {
			return err
		}
		hits, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (hit, error) {
			var h hit
			sv := &ServiceRef{}
			c := &h.claim
			err := r.Scan(&h.envID, &h.webhook, &c.ID, &c.Env, &c.WholeEnv, &sv.ID, &sv.Name, &sv.Project, &sv.Kind,
				&c.Username, &c.Branch, &c.Purpose, &c.Ticket, &c.TicketURL, &c.Source, &c.Members, &c.StartedAt, &c.ExpiresAt)
			c.Service = sv
			c.normalize()
			return h, err
		})
		if err != nil {
			return err
		}
		for _, h := range hits {
			if err := audit(ctx, tx, orDash(in.MergedBy), "release", h.claim.Env, fmt.Sprintf("%s holder=%s reason=merged mr=%s",
				h.claim.Scope(h.claim.Env), h.claim.Username, in.URL)); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil || len(hits) == 0 {
		return nil, err
	}

	// One message per env and holder; then let whoever is waiting know.
	type key struct{ env, user string }
	groups := map[key][]Claim{}
	webhooks := map[string]string{}
	envIDs := map[int]bool{}
	var order []key
	var out []Claim
	for _, h := range hits {
		k := key{h.claim.Env, strings.ToLower(h.claim.Username)}
		if _, ok := groups[k]; !ok {
			order = append(order, k)
		}
		groups[k] = append(groups[k], h.claim)
		webhooks[h.claim.Env] = h.webhook
		envIDs[h.envID] = true
		out = append(out, h.claim)
	}
	for _, k := range order {
		cs := groups[k]
		s.emit(webhooks[k.env], Event{Kind: EventMerged, Env: k.env, Actor: in.MergedBy, Claim: &cs[0], Claims: cs,
			Ref: in.Ref, LinkURL: in.URL, LinkTitle: "Lihat MR"})
	}
	for id := range envIDs {
		_ = s.ProcessQueue(ctx, id)
	}
	return out, nil
}
