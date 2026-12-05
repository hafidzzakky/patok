-- A ticket is a code shown on the card (ITSM-1234) plus an optional link. Tickets saved as a bare
-- link so far move to ticket_url, keeping a code found in it (e.g. .../browse/ITSM-1234).
ALTER TABLE claims ADD COLUMN ticket_url TEXT NOT NULL DEFAULT '';
UPDATE claims
SET ticket_url = ticket,
    ticket = COALESCE(substring(ticket from '([A-Z][A-Z0-9]+-[0-9]+)'), '')
WHERE ticket ~* '^https?://';
