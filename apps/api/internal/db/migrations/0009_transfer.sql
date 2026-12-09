-- Handover: a holder passes their claims to someone else without a gap in between. The old
-- claims are closed with release_reason 'transferred' and point to the new holder; the new
-- claims remember who handed them over.
ALTER TABLE claims
    ADD COLUMN transferred_to   TEXT,
    ADD COLUMN transferred_from TEXT;
