// Package patok holds the domain logic: who holds which environment, until when,
// and whether a CI deployment is allowed to proceed.
package patok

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

// ServiceRef is the service a claim is about: a GitLab project deployed into the env.
type ServiceRef struct {
	ID      int    `json:"id"`
	Name    string `json:"name"`
	Project string `json:"project"`
	Kind    string `json:"kind"` // be | fe | other
}

// AppService is a service (GitLab project) registered in a group.
type AppService struct {
	ID      int    `json:"id"`
	Group   string `json:"group"`
	Name    string `json:"name"`
	Project string `json:"project"`
	Kind    string `json:"kind"`   // be | fe | other
	Source  string `json:"source"` // admin | ci
}

// QueueEntry is someone waiting for a held service (or a whole env).
type QueueEntry struct {
	ID        int64       `json:"id"`
	Env       string      `json:"env"`
	WholeEnv  bool        `json:"wholeEnv"`
	FE        bool        `json:"fe"` // waits for the env's frontend lane
	BE        bool        `json:"be"` // waits for the env's backend lane
	Service   *ServiceRef `json:"service"`
	Username  string      `json:"username"`
	CreatedAt time.Time   `json:"createdAt"`
	Position  int         `json:"position"` // 1 = next in line for this target
}

// Scope is "dev-003", "dev-003 (Frontend)" or "dev-003 (payment-svc)".
func (q *QueueEntry) Scope() string {
	if q.FE {
		return q.Env + " (Frontend)"
	}
	if q.BE {
		return q.Env + " (Backend)"
	}
	if q.WholeEnv || q.Service == nil {
		return q.Env
	}
	return q.Env + " (" + q.Service.Name + ")"
}

type Claim struct {
	ID       int64  `json:"id"`
	Env      string `json:"env"`
	WholeEnv bool   `json:"wholeEnv"` // true: locks the whole env; false: only Service
	// Lane: "be" (one holder per env, who may hold several services; Service optional),
	// "fe" (one per env, Service optional) or "" (whole env).
	Lane          string      `json:"lane"`
	Service       *ServiceRef `json:"service"`
	Username      string      `json:"username"`
	Branch        string      `json:"branch"`
	Purpose       string      `json:"purpose"`
	Ticket        string      `json:"ticket"`    // code shown on the card, e.g. ITSM-1234
	TicketURL     string      `json:"ticketUrl"` // optional link (Planner task, ITSM page)
	Source        string      `json:"source"`
	Members       []string    `json:"members"` // other usernames allowed to deploy while held
	StartedAt     time.Time   `json:"startedAt"`
	ExpiresAt     *time.Time  `json:"expiresAt"` // nil = no time limit
	Indefinite    bool        `json:"indefinite"`
	ReleasedAt    *time.Time  `json:"releasedAt,omitempty"`
	ReleaseReason *string     `json:"releaseReason,omitempty"`
	// Handover: who passed this claim on (TransferredFrom), or who it was passed to (TransferredTo,
	// with ReleaseReason "transferred").
	TransferredFrom string `json:"transferredFrom,omitempty"`
	TransferredTo   string `json:"transferredTo,omitempty"`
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
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Group       string `json:"group"`
	GroupName   string `json:"groupName"`
	Namespace   string `json:"namespace"`
	URL         string `json:"url"`
	Description string `json:"description"`
	Active      bool   `json:"active"`
	// Open claims: at most one whole-env claim, or any number of claims on different services.
	Claims         []Claim     `json:"claims"`
	LastDeployment *Deployment `json:"lastDeployment"`
	// Running is what each service in the env is running: its last successful deploy.
	Running []Running `json:"running"`
	// Queue lists the people waiting for something held in this env, oldest first.
	Queue []QueueEntry `json:"queue"`
}

// Running is the version of one service (GitLab project) deployed in an env.
type Running struct {
	Service *ServiceRef `json:"service"` // nil when the project is not a registered service
	Project string      `json:"project"`
	Name    string      `json:"name"`
	Kind    string      `json:"kind"`
	Deploy  Deployment  `json:"deploy"`
	// FeatureBranch: the ref is not a base branch (main, develop, ...) or a release tag.
	FeatureBranch bool `json:"featureBranch"`
	// Dirty: still on a feature branch while nobody holds the service any more, so the next
	// person gets someone else's leftover code.
	Dirty bool `json:"dirty"`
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

// ScopeOf describes several claims in one env: "dev-003 (payment-svc, cart-svc)".
func ScopeOf(env string, claims []Claim) string {
	var names []string
	for _, c := range claims {
		if c.WholeEnv {
			return env
		}
		names = append(names, c.name())
	}
	if len(names) == 0 {
		return env
	}
	return env + " (" + strings.Join(names, ", ") + ")"
}

// Scope is "dev-003" for a whole-env claim, or "dev-003 (payment-svc)" for a service claim.
func (c *Claim) Scope(env string) string {
	if c.WholeEnv || (c.Service == nil && c.Lane == "") {
		return env
	}
	return env + " (" + c.name() + ")"
}

// name is the service a claim covers, or "Frontend"/"Backend" for a lane claim that names none.
func (c *Claim) name() string {
	if c.Service != nil {
		return c.Service.Name
	}
	if c.Lane == LaneFE {
		return "Frontend"
	}
	if c.Lane == LaneBE {
		return "Backend"
	}
	return "-"
}

const (
	LaneBE = "be"
	LaneFE = "fe"
)

// target is what a claim or queue entry is about: the whole env, the env's FE lane, or a service.
type target struct {
	whole     bool
	fe        bool
	be        bool
	serviceID int
	// holder is who would hold t; their own BE claims do not block it (one BE holder per env,
	// who may hold several BE services).
	holder string
}

// conflict returns the open claim that blocks t, if any: a whole-env claim blocks everything,
// the FE lane holds one claim per env, the BE lane one holder per env (backend services share the
// env's database, so two people's migrations must not meet), and a service holds one claim.
func conflict(open []Claim, t target) *Claim {
	for i := range open {
		c := &open[i]
		if t.whole || c.WholeEnv || (t.fe && c.Lane == LaneFE) ||
			(t.be && c.Lane == LaneBE && !strings.EqualFold(c.Username, t.holder)) ||
			(t.serviceID != 0 && c.Service != nil && c.Service.ID == t.serviceID) {
			return c
		}
	}
	return nil
}

func errHeld(env string, c *Claim) *Error {
	who := "@" + c.Username
	if len(c.Members) > 0 {
		who += " + tim (@" + strings.Join(c.Members, ", @") + ")"
	}
	return &Error{
		Status: http.StatusConflict, Code: "env_held", Claim: c,
		Message: fmt.Sprintf("%s sedang dipakai %s (%s) %s", c.Scope(env), who, orDash(c.Branch), c.Until()),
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
