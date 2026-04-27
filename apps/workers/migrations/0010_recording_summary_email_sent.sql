-- Track when we emailed the user that the AI summary is ready (idempotent "ready" mail).
PRAGMA foreign_keys = ON;

ALTER TABLE recordings ADD COLUMN summary_email_sent_at INTEGER;
