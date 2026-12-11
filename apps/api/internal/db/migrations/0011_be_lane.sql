-- Backend: one holder per env. Backend services share the env's database, so two people's
-- migrations must not run side by side. The holder (and their team) may hold several BE
-- services; others wait in the BE lane's queue. Enforced in the claim path (every claim
-- locks its env row); claims already open stay as they are until released.

ALTER TABLE queue ADD COLUMN be BOOLEAN NOT NULL DEFAULT false;

-- The old check and index do not know the BE lane (the index keys a NULL service as "whole
-- env"): drop both before moving entries to the lane, and recreate them below.
DROP INDEX queue_one_open_entry;
ALTER TABLE queue DROP CONSTRAINT queue_target;

-- Open entries for one BE service now wait for the BE lane: keep each person's oldest per env.
UPDATE queue q SET cancelled_at = now()
FROM services sv
WHERE sv.id = q.service_id AND sv.kind <> 'fe' AND q.notified_at IS NULL AND q.cancelled_at IS NULL
  AND EXISTS (
    SELECT 1 FROM queue o JOIN services osv ON osv.id = o.service_id
    WHERE o.environment_id = q.environment_id AND lower(o.username) = lower(q.username)
      AND osv.kind <> 'fe' AND o.notified_at IS NULL AND o.cancelled_at IS NULL
      AND (o.created_at, o.id) < (q.created_at, q.id));
UPDATE queue q SET be = true, service_id = NULL
FROM services sv
WHERE sv.id = q.service_id AND sv.kind <> 'fe' AND q.notified_at IS NULL AND q.cancelled_at IS NULL;

ALTER TABLE queue ADD CONSTRAINT queue_target CHECK (whole_env OR fe OR be OR service_id IS NOT NULL);

CREATE UNIQUE INDEX queue_one_open_entry ON queue
    (environment_id, (CASE WHEN fe THEN -1 WHEN be THEN -2 ELSE COALESCE(service_id, 0) END), lower(username))
    WHERE notified_at IS NULL AND cancelled_at IS NULL;
