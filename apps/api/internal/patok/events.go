package patok

type EventKind string

const (
	EventClaimed   EventKind = "claimed"
	EventReleased  EventKind = "released"
	EventExpiring  EventKind = "expiring"
	EventExpired   EventKind = "expired"
	EventStillHeld EventKind = "still_held" // periodic reminder for claims without a time limit
	EventDeployed  EventKind = "deployed"
	EventForced    EventKind = "forced"
)

// Event is something worth telling the team channel about.
type Event struct {
	Kind  EventKind
	Env   string
	Actor string
	Claim *Claim
	// Claims is set when one action covered several claims (a multi-service claim or a whole
	// session released at once); Claim is then the first of them.
	Claims      []Claim
	Ref         string
	SHA         string
	Project     string
	PipelineURL string
	Status      string
}

// Scope is the env plus the service(s) the event is about.
func (ev Event) Scope() string {
	if len(ev.Claims) > 0 {
		return ScopeOf(ev.Env, ev.Claims)
	}
	if ev.Claim != nil {
		return ev.Claim.Scope(ev.Env)
	}
	return ev.Env
}
