-- When Patok last looked a person's profile up in GitLab (names and avatars are refreshed daily,
-- including people who have not signed in since profiles started being stored).
ALTER TABLE users ADD COLUMN checked_at TIMESTAMPTZ;
