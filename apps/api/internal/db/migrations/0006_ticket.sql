-- Ticket for a claim: a Microsoft Planner task link (or any link / ticket id). Shared by a holder's
-- claims in one env, like the member list.
ALTER TABLE claims ADD COLUMN ticket TEXT NOT NULL DEFAULT '';
