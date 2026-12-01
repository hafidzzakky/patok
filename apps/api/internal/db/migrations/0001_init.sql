CREATE TABLE groups (
    id                SERIAL PRIMARY KEY,
    slug              TEXT NOT NULL UNIQUE,          -- e.g. "minerva", "eva"
    name              TEXT NOT NULL,                 -- e.g. "Minerva"
    teams_webhook_url TEXT NOT NULL DEFAULT '',      -- Teams Workflows webhook for this group's channel
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE environments (
    id          SERIAL PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,                -- e.g. "dev-001", "dev-eva-003"
    group_id    INT  NOT NULL REFERENCES groups(id),
    namespace   TEXT NOT NULL DEFAULT '',            -- Kubernetes namespace
    url         TEXT NOT NULL DEFAULT '',            -- app URL for quick access
    description TEXT NOT NULL DEFAULT '',
    active      BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE claims (
    id             BIGSERIAL PRIMARY KEY,
    environment_id INT  NOT NULL REFERENCES environments(id),
    username       TEXT NOT NULL,                    -- GitLab username
    branch         TEXT NOT NULL DEFAULT '',
    purpose        TEXT NOT NULL DEFAULT '',
    source         TEXT NOT NULL DEFAULT 'web',      -- web | ci
    started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at     TIMESTAMPTZ NOT NULL,
    reminded_at    TIMESTAMPTZ,
    released_at    TIMESTAMPTZ,
    release_reason TEXT                              -- released | expired | admin
);
-- At most one unreleased claim per environment; guards against concurrent claims.
CREATE UNIQUE INDEX claims_one_open_per_env ON claims (environment_id) WHERE released_at IS NULL;
CREATE INDEX claims_open_expiry ON claims (expires_at) WHERE released_at IS NULL;
CREATE INDEX claims_env_started ON claims (environment_id, started_at DESC);

CREATE TABLE deployments (
    id             BIGSERIAL PRIMARY KEY,
    environment_id INT  NOT NULL REFERENCES environments(id),
    username       TEXT NOT NULL,
    ref            TEXT NOT NULL DEFAULT '',
    sha            TEXT NOT NULL DEFAULT '',
    project        TEXT NOT NULL DEFAULT '',         -- GitLab project path of the deployed app
    pipeline_url   TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'success',  -- success | failed
    forced         BOOLEAN NOT NULL DEFAULT false,
    deployed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX deployments_env_time ON deployments (environment_id, deployed_at DESC);

CREATE TABLE audit_log (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor       TEXT NOT NULL,
    action      TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT '',
    detail      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_log_at ON audit_log (at DESC);
