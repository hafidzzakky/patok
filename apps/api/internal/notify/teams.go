// Package notify posts Patok events to Microsoft Teams through a Workflows
// ("Post to a channel when a webhook request is received") webhook.
package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/hafidzzakky/patok/apps/api/internal/patok"
)

type Teams struct {
	DashboardURL string
	// TicketURLTemplate links a ticket code without its own link (TICKET_URL_TEMPLATE).
	TicketURLTemplate string
	Client            *http.Client
}

func NewTeams(dashboardURL, ticketURLTemplate string) *Teams {
	return &Teams{DashboardURL: dashboardURL, TicketURLTemplate: ticketURLTemplate, Client: &http.Client{Timeout: 10 * time.Second}}
}

// LogWebhook is a special TEAMS_WEBHOOK_URL value for local development: instead of posting to
// Teams, each notification is written to the server log.
const LogWebhook = "log"

func (t *Teams) Notify(ctx context.Context, webhookURL string, ev patok.Event) {
	if webhookURL == LogWebhook {
		title, _, facts := describe(ev)
		args := []any{"event", string(ev.Kind), "env", ev.Env}
		for _, f := range facts {
			args = append(args, f["title"], f["value"])
		}
		slog.Info("teams (dev log): "+title, args...)
		return
	}
	body, err := json.Marshal(t.message(ev))
	if err != nil {
		slog.Error("teams: marshal", "err", err)
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(body))
	if err != nil {
		slog.Error("teams: request", "err", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.Client.Do(req)
	if err != nil {
		slog.Warn("teams: post failed", "err", err, "event", ev.Kind, "env", ev.Env)
		return
	}
	resp.Body.Close()
	if resp.StatusCode >= 300 {
		slog.Warn("teams: non-2xx", "status", resp.StatusCode, "event", ev.Kind, "env", ev.Env)
	}
}

func (t *Teams) message(ev patok.Event) map[string]any {
	title, color, facts := describe(ev)
	ticketURL := t.ticketHref(ev)

	body := []any{
		map[string]any{"type": "TextBlock", "text": title, "weight": "Bolder", "size": "Medium", "wrap": true, "color": color},
	}
	if len(facts) > 0 {
		body = append(body, map[string]any{"type": "FactSet", "facts": facts})
	}
	actions := []any{
		map[string]any{"type": "Action.OpenUrl", "title": "Buka di Patok", "url": t.DashboardURL + "/env/" + ev.Env},
	}
	if ev.PipelineURL != "" {
		actions = append(actions, map[string]any{"type": "Action.OpenUrl", "title": "Lihat pipeline", "url": ev.PipelineURL})
	}
	if ticketURL != "" {
		title := "Buka tiket " + patok.TicketLabel(ev.Claim.Ticket, "")
		if ev.Claim.Ticket == "" && patok.IsPlannerURL(ticketURL) {
			title = "Buka task Planner"
		}
		actions = append(actions, map[string]any{"type": "Action.OpenUrl", "title": title, "url": ticketURL})
	}
	if ev.LinkURL != "" {
		actions = append(actions, map[string]any{"type": "Action.OpenUrl", "title": ev.LinkTitle, "url": ev.LinkURL})
	}
	return map[string]any{
		"type": "message",
		"attachments": []any{map[string]any{
			"contentType": "application/vnd.microsoft.card.adaptive",
			"contentUrl":  nil,
			"content": map[string]any{
				"$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
				"type":    "AdaptiveCard",
				"version": "1.4",
				"body":    body,
				"actions": actions,
			},
		}},
	}
}

// ticketLabel is the claim's ticket for the events that are about one person's work.
func ticketLabel(ev patok.Event) string {
	if ev.Claim == nil {
		return ""
	}
	switch ev.Kind {
	case patok.EventClaimed, patok.EventTransfer, patok.EventExpiring, patok.EventStillHeld, patok.EventMerged, patok.EventForced:
		return patok.TicketLabel(ev.Claim.Ticket, ev.Claim.TicketURL)
	}
	return ""
}

func (t *Teams) ticketHref(ev patok.Event) string {
	if ticketLabel(ev) == "" {
		return ""
	}
	return patok.TicketHref(ev.Claim.Ticket, ev.Claim.TicketURL, t.TicketURLTemplate)
}

func fact(title, value string) map[string]string {
	return map[string]string{"title": title, "value": value}
}

func describe(ev patok.Event) (title, color string, facts []map[string]string) {
	title, color, facts = describeEvent(ev)
	if label := ticketLabel(ev); label != "" {
		facts = append(facts, fact("Tiket", label))
	}
	return title, color, facts
}

func describeEvent(ev patok.Event) (title, color string, facts []map[string]string) {
	until := func() string {
		if ev.Claim == nil {
			return "-"
		}
		if ev.Claim.ExpiresAt == nil {
			return "tanpa batas (lepas manual)"
		}
		return ev.Claim.ExpiresAt.Local().Format("02 Jan 15:04")
	}
	branch := func() string {
		if ev.Claim == nil || ev.Claim.Branch == "" {
			return "-"
		}
		return ev.Claim.Branch
	}
	// "dev-003" for a whole-env claim, "dev-003 (payment-svc)" for a service claim.
	scope := ev.Scope()
	switch ev.Kind {
	case patok.EventClaimed:
		facts := []map[string]string{fact("Branch", branch()), fact("Sampai", until())}
		if ev.Claim != nil && ev.Claim.Purpose != "" {
			facts = append(facts, fact("Keperluan", ev.Claim.Purpose))
		}
		if ev.Claim != nil && len(ev.Claim.Members) > 0 {
			facts = append(facts, fact("Anggota", "@"+strings.Join(ev.Claim.Members, ", @")))
		}
		return fmt.Sprintf("🔒 %s di-claim oleh @%s", scope, ev.Actor), "Accent", facts
	case patok.EventReleased:
		t := fmt.Sprintf("✅ %s sekarang kosong", scope)
		if ev.Claim != nil && ev.Claim.Username != ev.Actor {
			t = fmt.Sprintf("✅ %s dilepas paksa oleh @%s (sebelumnya @%s)", scope, ev.Actor, ev.Claim.Username)
		}
		return t, "Good", nil
	case patok.EventTransfer:
		t := fmt.Sprintf("🤝 @%s menyerahkan %s ke @%s", ev.From, scope, ev.Actor)
		if ev.By != "" {
			t = fmt.Sprintf("🤝 %s diserahkan dari @%s ke @%s oleh admin @%s", scope, ev.From, ev.Actor, ev.By)
		}
		return t, "Accent", []map[string]string{fact("Sampai", until())}
	case patok.EventQueueTurn:
		// Ref carries the scope the person waited for ("dev-003 (payment-svc)").
		return fmt.Sprintf("🔔 @%s, %s sudah kosong dan kamu antrean pertama. Claim sekarang di Patok (giliranmu %d menit).",
			ev.Actor, ev.Ref, int(patok.QueueTurn.Minutes())), "Accent", nil
	case patok.EventMerged:
		holder := "-"
		if ev.Claim != nil {
			holder = "@" + ev.Claim.Username
		}
		mr := ev.Ref
		if mr == "" {
			mr = "MR"
		}
		return fmt.Sprintf("✅ %s dilepas otomatis: %s (%s) sudah di-merge", scope, mr, branch()), "Good",
			[]map[string]string{fact("Pemegang claim", holder), fact("Di-merge oleh", "@"+orDash(ev.Actor))}
	case patok.EventExpired:
		return fmt.Sprintf("⌛ Claim @%s di %s habis, sekarang kosong", ev.Actor, scope), "Good", nil
	case patok.EventExpiring:
		return fmt.Sprintf("⏰ @%s, claim kamu di %s habis %s. Extend di dashboard kalau masih dipakai.",
			ev.Actor, scope, until()), "Warning", nil
	case patok.EventStillHeld:
		since := "-"
		if ev.Claim != nil {
			since = ev.Claim.StartedAt.Local().Format("02 Jan 15:04")
		}
		purpose := "-"
		if ev.Claim != nil && ev.Claim.Purpose != "" {
			purpose = ev.Claim.Purpose
		}
		return fmt.Sprintf("♾️ @%s masih memegang %s tanpa batas waktu. Lepas di dashboard kalau sudah selesai.", ev.Actor, scope),
			"Warning", []map[string]string{fact("Sejak", since), fact("Keperluan", purpose), fact("Branch", branch())}
	case patok.EventDeployed:
		icon, color := "🚀", "Default"
		if ev.Status == "failed" {
			icon, color = "❌", "Attention"
		}
		sha := ev.SHA
		if len(sha) > 8 {
			sha = sha[:8]
		}
		return fmt.Sprintf("%s @%s deploy ke %s (%s)", icon, ev.Actor, ev.Env, ev.Status), color,
			[]map[string]string{fact("Project", ev.Project), fact("Ref", ev.Ref), fact("Commit", sha)}
	case patok.EventForced:
		holder := "-"
		if ev.Claim != nil {
			holder = "@" + ev.Claim.Username
		}
		return fmt.Sprintf("⚠️ FORCE deploy ke %s oleh @%s", scope, ev.Actor), "Attention",
			[]map[string]string{fact("Pemegang claim", holder), fact("Ref", ev.Ref)}
	}
	return string(ev.Kind) + " " + ev.Env, "Default", nil
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
