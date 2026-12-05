package patok

import (
	"context"
	"net/url"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

const maxTicketURLLen = 1000

var (
	// ticketCodeRe is a ticket code such as ITSM-1234, MIN-123 or #4521.
	ticketCodeRe = regexp.MustCompile(`^[A-Za-z0-9#][A-Za-z0-9_.#/-]{0,63}$`)
	// codeInURLRe finds a Jira/ITSM-style code in a link (…/browse/ITSM-1234).
	codeInURLRe = regexp.MustCompile(`[A-Z][A-Z0-9]+-[0-9]+`)
)

// cleanTicket validates a ticket code (shown on the card) and its optional link. A link typed in
// the code field is moved to the link; a code is taken from the link when none is given.
func cleanTicket(code, link string) (string, string, error) {
	code, link = strings.TrimSpace(code), strings.TrimSpace(link)
	if strings.Contains(code, "://") && link == "" {
		code, link = "", code
	}
	if link != "" {
		u, err := url.Parse(link)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(link) > maxTicketURLLen {
			return "", "", errInvalid("link tiket tidak valid; tempel link yang diawali https://")
		}
		if code == "" {
			code = codeInURLRe.FindString(u.Path + " " + u.RawQuery)
		}
	}
	if code != "" && !ticketCodeRe.MatchString(code) {
		return "", "", errInvalid("kode tiket tanpa spasi, mis. ITSM-1234")
	}
	return strings.ToUpper(code), link, nil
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

// TicketHref is where a ticket opens: its own link, else the code filled into the
// TICKET_URL_TEMPLATE ("https://itsm.example/browse/{code}"), else nothing.
func TicketHref(code, link, template string) string {
	if link != "" {
		return link
	}
	if code != "" && strings.Contains(template, "{code}") {
		return strings.ReplaceAll(template, "{code}", url.PathEscape(code))
	}
	return ""
}

// TicketLabel is what a ticket shows as: its code, else "Task Planner" or the link's host.
func TicketLabel(code, link string) string {
	if code != "" {
		return code
	}
	if link == "" {
		return ""
	}
	if IsPlannerURL(link) {
		return "Task Planner"
	}
	if u, err := url.Parse(link); err == nil && u.Host != "" {
		return strings.TrimPrefix(u.Hostname(), "www.")
	}
	return link
}

// UpdateSessionTicket sets the ticket of holder's claims in env (both empty clears it).
func (s *Service) UpdateSessionTicket(ctx context.Context, actor, envName, holder, code, link string, isAdmin bool) ([]Claim, error) {
	code, link, err := cleanTicket(code, link)
	if err != nil {
		return nil, err
	}
	var out []Claim
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		env, mine, err := s.withSession(ctx, tx, actor, envName, holder, isAdmin)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE claims SET ticket = $2, ticket_url = $3 WHERE id = ANY($1)`,
			claimIDs(mine), code, link); err != nil {
			return err
		}
		for i := range mine {
			mine[i].Ticket, mine[i].TicketURL = code, link
		}
		out = mine
		return audit(ctx, tx, actor, "update_ticket", env.Name, strings.TrimSpace(ScopeOf(env.Name, mine)+" "+code+" "+link))
	})
	return out, err
}
