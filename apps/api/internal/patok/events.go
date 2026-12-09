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
	EventQueueTurn EventKind = "queue_turn"  // a waited-for service/env is free; Actor is the one waiting
	EventMerged    EventKind = "merged"      // claims released because their MR was merged
	EventTransfer  EventKind = "transferred" // claims handed over; Claims are the new ones, From the old holder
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
	// LinkURL/LinkTitle add a button to the Teams card (e.g. the merged MR).
	LinkURL   string
	LinkTitle string
	// From is the previous holder of a handed-over claim (EventTransfer).
	From string
	// By is who did it, when not the person the event is about (an admin handing over a claim).
	By string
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
