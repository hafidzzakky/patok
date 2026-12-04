-- Services: GitLab projects deployed into a group's environments (e.g. minerva/backend/payment-svc).
-- Registered by an admin, or automatically the first time a pipeline deploys that project.
CREATE TABLE services (
    id             SERIAL PRIMARY KEY,
    group_id       INT  NOT NULL REFERENCES groups(id),
    name           TEXT NOT NULL,                 -- short display name, e.g. payment-svc
    gitlab_project TEXT NOT NULL,                 -- full project path, e.g. minerva/backend/payment-svc
    source         TEXT NOT NULL DEFAULT 'admin', -- admin | ci
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (group_id, gitlab_project)
);

-- A claim either locks the whole environment (whole_env = true, as before) or only one service
-- in it (whole_env = false). service_id is the service it is about; for a whole-env claim it is
-- optional context (which project the branch belongs to).
ALTER TABLE claims ADD COLUMN service_id INT REFERENCES services(id);
ALTER TABLE claims ADD COLUMN whole_env BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE claims ADD CONSTRAINT claims_service_scope CHECK (whole_env OR service_id IS NOT NULL);

DROP INDEX claims_one_open_per_env;
CREATE UNIQUE INDEX claims_one_open_whole_env ON claims (environment_id)
    WHERE released_at IS NULL AND whole_env;
CREATE UNIQUE INDEX claims_one_open_per_service ON claims (environment_id, service_id)
    WHERE released_at IS NULL AND NOT whole_env;

-- People Patok has seen (from GitLab sign-in or a GitLab user search), for names and avatars.
CREATE TABLE users (
    username   TEXT PRIMARY KEY,   -- lower-cased GitLab username
    display    TEXT NOT NULL,      -- username as GitLab writes it
    name       TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Each signed-in user's GitLab OAuth token (encrypted), used to search users and branches as them.
CREATE TABLE gitlab_tokens (
    username   TEXT PRIMARY KEY,   -- lower-cased
    sealed     BYTEA NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
