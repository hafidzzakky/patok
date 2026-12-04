-- Service type: BE services are many per env, FE usually one. Guessed from the GitLab path
-- (keep in sync with guessKind in internal/patok/service.go); admins can change it.
ALTER TABLE services ADD COLUMN kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('be', 'fe', 'other'));
UPDATE services SET kind = CASE
    WHEN lower(gitlab_project) ~ '(^|/)(frontend|fe|web|ui|webapp)/' THEN 'fe'
    WHEN lower(gitlab_project) ~ '(^|/)(backend|be|api|services)/' THEN 'be'
    WHEN lower(gitlab_project) ~ '-(web|fe|ui|portal|webapp)$' THEN 'fe'
    WHEN lower(gitlab_project) ~ '-(svc|service|api|be)$' THEN 'be'
    ELSE 'other' END;

-- Waiting list for a held service (or a whole env). When it frees up, the first person waiting
-- is told in Teams and their entry is closed (notified_at).
CREATE TABLE queue (
    id             BIGSERIAL PRIMARY KEY,
    environment_id INT NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
    service_id     INT REFERENCES services (id) ON DELETE CASCADE,
    whole_env      BOOLEAN NOT NULL DEFAULT false,
    username       TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    notified_at    TIMESTAMPTZ,
    cancelled_at   TIMESTAMPTZ,
    CHECK (whole_env OR service_id IS NOT NULL)
);
-- One open entry per person per target.
CREATE UNIQUE INDEX queue_one_open_entry
    ON queue (environment_id, COALESCE(service_id, 0), lower(username))
    WHERE notified_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX queue_open_by_env ON queue (environment_id, created_at)
    WHERE notified_at IS NULL AND cancelled_at IS NULL;
