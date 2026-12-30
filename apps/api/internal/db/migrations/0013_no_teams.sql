-- Patok no longer posts to MS Teams or listens to GitLab pipelines and webhooks. The group
-- webhook URLs embed a secret signature, so they are dropped rather than left unused.
-- Past deployments stay in their table (no longer read or written).
ALTER TABLE groups DROP COLUMN teams_webhook_url;
