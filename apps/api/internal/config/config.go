// Package config loads runtime configuration from environment variables.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port        string
	DatabaseURL string
	// PublicURL is the externally reachable base URL of this service,
	// used to build the OAuth callback and links in Teams notifications.
	PublicURL string
	// WebDir, when set, is served as the SPA (built output of apps/web).
	WebDir string

	// AuthMode is "gitlab" (production) or "dev" (login as any username, local only).
	AuthMode           string
	GitLabURL          string
	GitLabClientID     string
	GitLabClientSecret string
	SessionSecret      string
	AdminUsers         map[string]bool

	// CIToken authenticates GitLab CI jobs calling /api/ci/*.
	CIToken string

	DefaultClaim      time.Duration
	MaxClaim          time.Duration
	MaxClaimsPerGroup int
	ReminderBefore    time.Duration

	// AllowIndefinite enables claims without a time limit; IndefiniteReminder is how
	// often their holder is reminded in Teams.
	AllowIndefinite    bool
	IndefiniteReminder time.Duration

	// BaseBranches are shared branches; a service left on any other ref after its claim ends is
	// flagged as "dirty" (still running someone's feature branch).
	BaseBranches map[string]bool
	// TicketURLTemplate turns a ticket code into a link, e.g. https://itsm.example/browse/{code}.
	TicketURLTemplate string

	// GitLabWebhookSecret is the "Secret token" of the GitLab webhook (Merge request events) that
	// releases claims when their MR is merged. Empty disables /webhooks/gitlab.
	GitLabWebhookSecret string

	// TeamsWebhookURL is the fallback Teams Workflows webhook used when a group has none.
	TeamsWebhookURL string
}

func Load() (*Config, error) {
	c := &Config{
		Port:                env("PORT", "8080"),
		DatabaseURL:         env("DATABASE_URL", "postgres://patok:patok@localhost:5432/patok?sslmode=disable"),
		PublicURL:           strings.TrimRight(env("PUBLIC_URL", "http://localhost:8080"), "/"),
		WebDir:              env("WEB_DIR", ""),
		AuthMode:            env("AUTH_MODE", "gitlab"),
		GitLabURL:           strings.TrimRight(env("GITLAB_URL", ""), "/"),
		GitLabClientID:      env("GITLAB_CLIENT_ID", ""),
		GitLabClientSecret:  env("GITLAB_CLIENT_SECRET", ""),
		SessionSecret:       env("SESSION_SECRET", ""),
		AdminUsers:          csvSet(env("ADMIN_USERS", "")),
		CIToken:             env("CI_TOKEN", ""),
		TeamsWebhookURL:     env("TEAMS_WEBHOOK_URL", ""),
		GitLabWebhookSecret: env("GITLAB_WEBHOOK_SECRET", ""),
		BaseBranches:        csvSet(env("BASE_BRANCHES", "main,master,develop,development,staging")),
		TicketURLTemplate:   env("TICKET_URL_TEMPLATE", ""),
	}

	var err error
	if c.DefaultClaim, err = minutes("DEFAULT_CLAIM_MINUTES", 240); err != nil {
		return nil, err
	}
	if c.MaxClaim, err = minutes("MAX_CLAIM_MINUTES", 720); err != nil {
		return nil, err
	}
	if c.ReminderBefore, err = minutes("REMINDER_BEFORE_MINUTES", 30); err != nil {
		return nil, err
	}
	if c.MaxClaimsPerGroup, err = intEnv("MAX_CLAIMS_PER_USER_PER_GROUP", 2); err != nil {
		return nil, err
	}
	hours, err := intEnv("INDEFINITE_REMINDER_HOURS", 24)
	if err != nil {
		return nil, err
	}
	c.IndefiniteReminder = time.Duration(hours) * time.Hour
	switch v := strings.ToLower(env("ALLOW_INDEFINITE_CLAIMS", "true")); v {
	case "true", "1", "yes":
		c.AllowIndefinite = true
	case "false", "0", "no":
	default:
		return nil, fmt.Errorf("ALLOW_INDEFINITE_CLAIMS must be true or false, got %q", v)
	}

	switch c.AuthMode {
	case "dev":
		if c.SessionSecret == "" {
			c.SessionSecret = "dev-only-insecure-secret"
		}
	case "gitlab":
		var missing []string
		for k, v := range map[string]string{
			"GITLAB_URL": c.GitLabURL, "GITLAB_CLIENT_ID": c.GitLabClientID,
			"GITLAB_CLIENT_SECRET": c.GitLabClientSecret, "SESSION_SECRET": c.SessionSecret,
		} {
			if v == "" {
				missing = append(missing, k)
			}
		}
		if len(missing) > 0 {
			return nil, fmt.Errorf("AUTH_MODE=gitlab requires: %s", strings.Join(missing, ", "))
		}
	default:
		return nil, fmt.Errorf("AUTH_MODE must be gitlab or dev, got %q", c.AuthMode)
	}
	if c.DefaultClaim > c.MaxClaim {
		return nil, fmt.Errorf("DEFAULT_CLAIM_MINUTES must not exceed MAX_CLAIM_MINUTES")
	}
	return c, nil
}

func env(k, def string) string {
	if v, ok := os.LookupEnv(k); ok && v != "" {
		return v
	}
	return def
}

func intEnv(k string, def int) (int, error) {
	v := env(k, "")
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", k)
	}
	return n, nil
}

func minutes(k string, def int) (time.Duration, error) {
	n, err := intEnv(k, def)
	return time.Duration(n) * time.Minute, err
}

func csvSet(s string) map[string]bool {
	out := map[string]bool{}
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out[strings.ToLower(p)] = true
		}
	}
	return out
}
