package patok

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// TransferInput hands (part of) a holder's session in one env to someone else.
type TransferInput struct {
	Holder   string  // whose session; defaults to the actor
	To       string  // the new holder
	ClaimIDs []int64 // which of the holder's claims; empty = the whole session
	// Duration gives the new holder a fresh time from now; 0 keeps each claim's remaining time
	// (and a claim without a time limit stays without one).
	Duration time.Duration
}

// TransferSession passes claims to another person in one transaction, so nobody can claim the
// target in between (the FE lane, a busy service). The old claims are closed as "transferred"
// and new ones open for the recipient on the same targets. The recipient's per-group limit
// still applies, and claims joining a session they already hold in env follow its rules
// (shared members, ticket and end time). No queue turn is triggered: the target never was free.
func (s *Service) TransferSession(ctx context.Context, actor, envName string, in TransferInput, isAdmin bool) ([]Claim, error) {
	to := strings.TrimPrefix(strings.TrimSpace(in.To), "@")
	if !usernameRe.MatchString(to) {
		return nil, errInvalid("pilih orang yang akan menerima claim")
	}
	var dur time.Duration
	if in.Duration != 0 {
		var err error
		if dur, err = s.checkDuration(in.Duration); err != nil {
			return nil, err
		}
	}
	var created, old []Claim
	var webhook, from string
	by := ""
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.Now()
		env, mine, err := s.withSession(ctx, tx, actor, envName, in.Holder, isAdmin)
		if err != nil {
			return err
		}
		webhook = env.Webhook
		from = mine[0].Username
		if !strings.EqualFold(actor, from) {
			by = actor
		}
		if strings.EqualFold(from, to) {
			return errInvalid("claim ini sudah milik @%s", to)
		}
		if !env.Active {
			return errForbidden("%s sedang dinonaktifkan", env.Name)
		}
		old = mine
		if len(in.ClaimIDs) > 0 {
			want := map[int64]bool{}
			for _, id := range in.ClaimIDs {
				want[id] = true
			}
			old = nil
			for _, c := range mine {
				if want[c.ID] {
					old = append(old, c)
					delete(want, c.ID)
				}
			}
			if len(want) > 0 || len(old) == 0 {
				return errInvalid("claim yang dipilih bukan milik @%s di %s", from, env.Name)
			}
			// One BE holder per env: the backend services move together, or not at all.
			if moving, held := len(serviceNames(old, from, LaneBE)), len(serviceNames(mine, from, LaneBE)); moving > 0 && moving < held {
				return errInvalid("service Backend diserahkan sekaligus (%s), karena BE hanya satu pemegang per env",
					strings.Join(serviceNames(mine, from, LaneBE), ", "))
			}
		}

		open, err := s.openClaims(ctx, tx, env.ID, now)
		if err != nil {
			return err
		}
		theirs := session(open, to)
		if len(theirs) == 0 {
			held, err := s.envsHeld(ctx, tx, env, to, now)
			if err != nil {
				return err
			}
			if held >= s.policy.MaxClaimsPerGroup {
				return &Error{Status: http.StatusConflict, Code: "limit_reached",
					Message: fmt.Sprintf("@%s sudah memegang %d env di group ini (maksimal %d), jadi belum bisa menerima claim",
						to, held, s.policy.MaxClaimsPerGroup)}
			}
		}

		// New end times: a fresh duration, or what was left; then line up with the recipient's
		// session, as ClaimMany does.
		var latest *time.Time
		for _, c := range theirs {
			if c.ExpiresAt != nil && (latest == nil || c.ExpiresAt.After(*latest)) {
				latest = c.ExpiresAt
			}
		}
		expiry := func(c Claim) *time.Time {
			if dur == 0 && c.ExpiresAt == nil {
				return nil
			}
			exp := now.Add(dur)
			if dur == 0 {
				exp = *c.ExpiresAt
			}
			if latest != nil && latest.After(exp) {
				exp = *latest
			}
			return &exp
		}
		var maxExp *time.Time
		for _, c := range old {
			if e := expiry(c); e != nil && (maxExp == nil || e.After(*maxExp)) {
				maxExp = e
			}
		}

		// Team and ticket: the recipient's session wins; otherwise they carry over.
		members := old[0].Members
		ticket, ticketURL := old[0].Ticket, old[0].TicketURL
		if len(theirs) > 0 {
			members = theirs[0].Members
			if theirs[0].Ticket != "" || theirs[0].TicketURL != "" {
				ticket, ticketURL = theirs[0].Ticket, theirs[0].TicketURL
			}
		}
		if members, err = cleanMembers(to, members); err != nil {
			return err
		}

		if _, err := tx.Exec(ctx, `UPDATE claims SET released_at = $2, release_reason = 'transferred', transferred_to = $3 WHERE id = ANY($1)`,
			claimIDs(old), now, to); err != nil {
			return err
		}
		if len(theirs) > 0 && maxExp != nil {
			if _, err := tx.Exec(ctx, `
				UPDATE claims SET expires_at = $2, reminded_at = NULL
				WHERE id = ANY($1) AND expires_at IS NOT NULL AND expires_at < $2`, claimIDs(theirs), *maxExp); err != nil {
				return err
			}
		}

		var serviceIDs []int
		whole, fe, be := false, false, false
		for _, c := range old {
			exp := expiry(c)
			if exp != nil && maxExp != nil && len(theirs) > 0 {
				exp = maxExp // one end time per session
			}
			claim := Claim{Env: env.Name, WholeEnv: c.WholeEnv, Lane: c.Lane, Service: c.Service, Username: to,
				Purpose: c.Purpose, Ticket: ticket, TicketURL: ticketURL, Source: "transfer", StartedAt: now,
				Members: members, ExpiresAt: exp, TransferredFrom: from}
			claim.normalize()
			var serviceID *int
			if c.Service != nil {
				serviceID = &c.Service.ID
				serviceIDs = append(serviceIDs, c.Service.ID)
			}
			whole = whole || c.WholeEnv
			fe = fe || c.Lane == LaneFE
			be = be || c.Lane == LaneBE
			if err := tx.QueryRow(ctx, `
				INSERT INTO claims (environment_id, whole_env, service_id, username, branch, purpose, source, started_at,
				                    expires_at, members, ticket, ticket_url, lane, transferred_from)
				VALUES ($1, $2, $3, $4, '', $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
				env.ID, claim.WholeEnv, serviceID, to, claim.Purpose, claim.Source, now, claim.ExpiresAt,
				claim.Members, claim.Ticket, claim.TicketURL, claim.Lane, from).Scan(&claim.ID); err != nil {
				return err
			}
			created = append(created, claim)
		}
		if err := cancelOwnQueue(ctx, tx, env.ID, to, whole, fe, be, serviceIDs, now); err != nil {
			return err
		}
		return audit(ctx, tx, actor, "transfer", env.Name, fmt.Sprintf("%s from=%s to=%s", ScopeOf(env.Name, old), from, to))
	})
	if err != nil {
		return nil, err
	}
	s.emit(webhook, Event{Kind: EventTransfer, Env: envName, Actor: to, From: from, By: by, Claim: &created[0], Claims: created})
	return created, nil
}
