-- Reconciler bookkeeping: how many times the scheduled job re-drove STT for a stuck recording.
-- Failure reasons are stored in the existing `merge_error` column (surfaced to the web as `mergeError`).
ALTER TABLE recordings ADD COLUMN stt_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_recordings_status_updated ON recordings (status, updated_at);
