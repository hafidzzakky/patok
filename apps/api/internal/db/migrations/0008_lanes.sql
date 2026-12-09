-- Claims choose a lane: 'be' (one claim per service, many per env), 'fe' (one per env: an env runs
-- one frontend at a time) or '' for a whole-env claim. An FE claim may name no service at all, so
-- it works before admins register the FE project.
ALTER TABLE claims ADD COLUMN lane TEXT NOT NULL DEFAULT '' CHECK (lane IN ('', 'be', 'fe'));
UPDATE claims c SET lane = CASE
    WHEN c.whole_env THEN ''
    WHEN (SELECT kind FROM services WHERE id = c.service_id) = 'fe' THEN 'fe'
    ELSE 'be' END;
-- Envs that already have two open FE claims keep them; only the oldest counts as the FE lane.
UPDATE claims SET lane = 'be' WHERE id IN (
    SELECT id FROM (
        SELECT id, row_number() OVER (PARTITION BY environment_id ORDER BY started_at, id) AS n
        FROM claims WHERE released_at IS NULL AND lane = 'fe') x
    WHERE x.n > 1);
CREATE UNIQUE INDEX claims_one_open_fe ON claims (environment_id) WHERE released_at IS NULL AND lane = 'fe';
ALTER TABLE claims DROP CONSTRAINT claims_service_scope;
ALTER TABLE claims ADD CONSTRAINT claims_service_scope CHECK (whole_env OR service_id IS NOT NULL OR lane = 'fe');

-- The queue can wait for the FE lane of an env.
ALTER TABLE queue ADD COLUMN fe BOOLEAN NOT NULL DEFAULT false;
UPDATE queue q SET fe = true, service_id = NULL
WHERE q.notified_at IS NULL AND q.cancelled_at IS NULL
  AND (SELECT kind FROM services WHERE id = q.service_id) = 'fe'
  AND NOT EXISTS (SELECT 1 FROM queue o WHERE o.environment_id = q.environment_id AND o.fe
                  AND lower(o.username) = lower(q.username) AND o.notified_at IS NULL AND o.cancelled_at IS NULL);
ALTER TABLE queue DROP CONSTRAINT queue_check;
ALTER TABLE queue ADD CONSTRAINT queue_target CHECK (whole_env OR fe OR service_id IS NOT NULL);
DROP INDEX queue_one_open_entry;
CREATE UNIQUE INDEX queue_one_open_entry
    ON queue (environment_id, (CASE WHEN fe THEN -1 ELSE COALESCE(service_id, 0) END), lower(username))
    WHERE notified_at IS NULL AND cancelled_at IS NULL;
