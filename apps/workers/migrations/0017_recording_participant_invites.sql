-- Emails listed at capture start: marketing notify + optional auto-share for workspace members.

PRAGMA foreign_keys = ON;

CREATE TABLE recording_participant_invites (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  notify_sent_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (recording_id, email)
);

CREATE INDEX idx_recording_participant_invites_recording ON recording_participant_invites (recording_id);
