-- Per-user toggle for capture-time participant invites / emails (extension honors via recordings/start).

PRAGMA foreign_keys = ON;

ALTER TABLE user_preferences ADD COLUMN participant_emails_enabled INTEGER NOT NULL DEFAULT 1 CHECK (participant_emails_enabled IN (0, 1));
