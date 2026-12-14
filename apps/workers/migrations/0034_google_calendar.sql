-- Google Calendar, connected per user (Settings → Integrations). When the user starts a recording, the
-- Worker reads their primary calendar around that moment. On a match it names the recording after the
-- event (unless the user typed a title) and keeps the event's attendee list for display.
--
-- `refresh_token_ciphertext` is AES-256-GCM from the Worker (`v1.<iv>.<ciphertext>`, key = Worker secret
-- PAPER_BYOK_ENCRYPTION_KEY, additional data = the user id). Access tokens are never stored.
-- `status = 'reconnect'`: Google refused the stored token (`invalid_grant`), so the user must connect again.
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  google_sub TEXT,
  google_email TEXT,
  refresh_token_ciphertext TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reconnect')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- The calendar event a recording was matched to when it started. Display only: these attendees are never
-- invited, emailed or given access (that is `recording_participant_invites`, which this never touches).
-- `attendees_json`: up to 100 `{ name, email, responseStatus, organizer }`, meeting rooms left out.
CREATE TABLE IF NOT EXISTS recording_calendar_events (
  recording_id TEXT PRIMARY KEY REFERENCES recordings (id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'google' CHECK (provider IN ('google')),
  event_id TEXT NOT NULL,
  summary TEXT,
  attendees_json TEXT NOT NULL DEFAULT '[]',
  matched_by TEXT NOT NULL CHECK (matched_by IN ('meet', 'zoom', 'teams', 'in_progress')),
  event_start INTEGER,
  event_end INTEGER,
  created_at INTEGER NOT NULL
);
