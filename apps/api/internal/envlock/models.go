// Package envlock holds the domain logic: who holds which environment, until when,
// and whether a CI deployment is allowed to proceed.
package envlock

import (
	"fmt"
	"net/http"
	"strings"
	"time"
)

type Group struct {
	ID         int    `json:"id"`
	Slug       string `json:"slug"`
	Name       string `json:"name"`
	HasWebhook bool   `json:"hasWebhook"`
	// The webhook URL embeds a secret signature, so it is never sent to the browser.
	TeamsWebhookURL string `json:"-"`
}

type Claim struct {
	ID            int64      `json:"id"`
	Username      string     `json:"username"`
	Branch        string     `json:"branch"`
	Purpose       string     `json:"purpose"`
	Source        string     `json:"source"`
	Members       []string   `json:"members"` // other usernames allowed to deploy while held
	StartedAt     time.Time  `json:"startedAt"`
	ExpiresAt     *time.Time `json:"expiresAt"` // nil = no time limit
	Indefinite    bool       `json:"indefinite"`
	ReleasedAt    *time.Time `json:"releasedAt,omitempty"`
	ReleaseReason *string    `json:"releaseReason,omitempty"`
}

type Deployment struct {
	ID          int64     `json:"id"`
	Username    string    `json:"username"`
	Ref         string    `json:"ref"`
	SHA         string    `json:"sha"`
	Project     string    `json:"project"`
	PipelineURL string    `json:"pipelineUrl"`
	Status      string    `json:"status"`
	Forced      bool      `json:"forced"`
	DeployedAt  time.Time `json:"deployedAt"`
}

type Environment struct {
	ID             int         `json:"id"`
	Name           string      `json:"name"`
	Group          string      `json:"group"`
	GroupName      string      `json:"groupName"`
	Namespace      string      `json:"namespace"`
	URL            string      `json:"url"`
	Description    string      `json:"description"`
	Active         bool        `json:"active"`
	Claim          *Claim      `json:"claim"`
	LastDeployment *Deployment `json:"lastDeployment"`
}

type History struct {
	Claims      []Claim      `json:"claims"`
	Deployments []Deployment `json:"deployments"`
}

// Error is a domain error that maps directly onto an HTTP response.
type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Claim   *Claim `json:"claim,omitempty"`
}

func (e *Error) Error() string { return e.Message }

func errNotFound(what string) *Error {
	return &Error{Status: http.StatusNotFound, Code: "not_found", Message: what + " not found"}
}

func errInvalid(format string, a ...any) *Error {
	return &Error{Status: http.StatusBadRequest, Code: "invalid", Message: fmt.Sprintf(format, a...)}
}

func errForbidden(format string, a ...any) *Error {
	return &Error{Status: http.StatusForbidden, Code: "forbidden", Message: fmt.Sprintf(format, a...)}
}

func errHeld(env string, c *Claim) *Error {
	who := "@" + c.Username
	if len(c.Members) > 0 {
		who += " + tim (@" + strings.Join(c.Members, ", @") + ")"
	}
	return &Error{
		Status: http.StatusConflict, Code: "env_held", Claim: c,
		Message: fmt.Sprintf("%s sedang dipakai %s (%s) %s", env, who, orDash(c.Branch), c.Until()),
	}
}

// Until describes when the claim ends, for messages: "sampai 01 Dec 18:45" or "tanpa batas waktu".
func (c *Claim) Until() string {
	if c.ExpiresAt == nil {
		s := "tanpa batas waktu"
		if c.Purpose != "" {
			s += ", untuk: " + c.Purpose
		}
		return s
	}
	return "sampai " + c.ExpiresAt.Local().Format("02 Jan 15:04")
}

// CanDeploy reports whether username is the holder or one of the members.
func (c *Claim) CanDeploy(username string) bool {
	if strings.EqualFold(c.Username, username) {
		return true
	}
	for _, m := range c.Members {
		if strings.EqualFold(m, username) {
			return true
		}
	}
	return false
}

func (c *Claim) normalize() {
	c.Indefinite = c.ExpiresAt == nil
	if c.Members == nil {
		c.Members = []string{}
	}
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
