-- expires_at NULL means the claim has no time limit ("tanpa batas"); it is only
-- released by hand (holder or admin). reminded_at then records the last periodic
-- "masih dipakai?" reminder instead of the one-off pre-expiry reminder.
ALTER TABLE claims ALTER COLUMN expires_at DROP NOT NULL;

-- Extra GitLab usernames (e.g. teammates) who may deploy to the env while it is held.
ALTER TABLE claims ADD COLUMN members TEXT[] NOT NULL DEFAULT '{}';
