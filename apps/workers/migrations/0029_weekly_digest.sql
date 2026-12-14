-- Weekly digest email (Saturday 18:00 in each user's own timezone).
-- Per-user IANA timezone (captured from the browser; NULL = unknown, scheduled as UTC) and opt-out
-- (default on) live with the other per-user preferences.
PRAGMA foreign_keys = ON;

ALTER TABLE user_preferences ADD COLUMN timezone TEXT;
ALTER TABLE user_preferences ADD COLUMN weekly_digest_enabled INTEGER NOT NULL DEFAULT 1 CHECK (weekly_digest_enabled IN (0, 1));

-- The cron reads the distinct timezones in use on every Saturday tick.
CREATE INDEX IF NOT EXISTS idx_user_preferences_timezone ON user_preferences (timezone);

-- One row per (user, week): the cron claims a row before enqueueing and jobs claims a short lease on
-- it before sending, so a second tick, a re-drive or a job retry never sends the same week twice.
-- week_key is the local date (YYYY-MM-DD) of the Saturday the digest is for. The window is
-- [window_start, window_end) in unix seconds: previous Saturday 18:00 local to this Saturday 18:00 local.
CREATE TABLE IF NOT EXISTS weekly_digest_sends (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  week_key TEXT NOT NULL,
  timezone TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  redrives INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  enqueued_at INTEGER,
  sent_at INTEGER,
  resend_message_id TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, week_key)
);

-- Cron re-drive of rows whose enqueue failed or whose job was lost.
CREATE INDEX IF NOT EXISTS idx_weekly_digest_sends_status_updated ON weekly_digest_sends (status, updated_at);

-- Candidate selection: ready recordings by recorded-at time (same expression the queries use).
-- Status leads so the planner prefers this over idx_recordings_status_updated for `status = 'ready'`.
CREATE INDEX IF NOT EXISTS idx_recordings_status_recorded_at
  ON recordings (status, COALESCE(started_at, created_at));
