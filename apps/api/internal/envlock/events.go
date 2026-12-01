package envlock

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
	Kind        EventKind
	Env         string
	Actor       string
	Claim       *Claim
	Ref         string
	SHA         string
	Project     string
	PipelineURL string
	Status      string
}
