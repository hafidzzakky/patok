package patok

import (
	"context"
	"net/url"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

const maxTicketLen = 1000

// ticketIDRe is a short ticket id such as MIN-123 or #4521.
var ticketIDRe = regexp.MustCompile(`^[A-Za-z0-9#][A-Za-z0-9_.#/-]{0,63}$`)

// cleanTicket accepts an http(s) link (a Planner "Copy link to task", Jira, ...) or a short ticket
// id such as "MIN-123". Empty means no ticket.
func cleanTicket(t string) (string, error) {
	t = strings.TrimSpace(t)
	if t == "" {
		return "", nil
	}
	if strings.Contains(t, "://") {
		u, err := url.Parse(t)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(t) > maxTicketLen {
			return "", errInvalid("link tiket tidak valid; tempel link task dari Planner (⋯ → Salin link ke tugas)")
		}
		return t, nil
	}
	if !ticketIDRe.MatchString(t) {
		return "", errInvalid("tiket berupa link (mis. dari Planner) atau ID singkat tanpa spasi, mis. MIN-123")
	}
	return t, nil
}

// IsPlannerURL reports whether t links to a Microsoft Planner task (web, new Planner, or the
// Planner tab inside Teams).
func IsPlannerURL(t string) bool {
	u, err := url.Parse(t)
	if err != nil || u.Host == "" {
		return false
	}
	h := strings.ToLower(u.Hostname())
	switch {
	case h == "tasks.office.com", h == "planner.cloud.microsoft", h == "tasks.microsoft.com":
		return true
	case h == "teams.microsoft.com", h == "teams.cloud.microsoft":
		return strings.Contains(strings.ToLower(u.Path), "planner")
	}
	return false
}

// TicketLabel is how a ticket is shown in Teams: "Planner" for a Planner task, the host for other
// links, the id itself otherwise. link is empty for a plain id.
func TicketLabel(t string) (label, link string) {
	if t == "" {
		return "", ""
	}
	if !strings.Contains(t, "://") {
		return t, ""
	}
	if IsPlannerURL(t) {
		return "Task Planner", t
	}
	u, err := url.Parse(t)
	if err != nil {
		return t, ""
	}
	return strings.TrimPrefix(u.Hostname(), "www."), t
}

// UpdateSessionTicket sets the ticket of holder's claims in env (empty clears it).
func (s *Service) UpdateSessionTicket(ctx context.Context, actor, envName, holder, ticket string, isAdmin bool) ([]Claim, error) {
	clean, err := cleanTicket(ticket)
	if err != nil {
		return nil, err
	}
	var out []Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, mine, err := s.withSession(ctx, tx, actor, envName, holder, isAdmin)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET ticket = $2 WHERE id = ANY($1)`, claimIDs(mine), clean); err != nil {
			return err
		}
		for i := range mine {
			mine[i].Ticket = clean
		}
		out = mine
		return audit(ctx, tx, actor, "update_ticket", env.Name, ScopeOf(env.Name, mine)+" "+clean)
	})
	return out, err
}
