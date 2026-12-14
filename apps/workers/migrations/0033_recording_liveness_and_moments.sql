-- Liveness of the recorder (extension 1.2.0+): set by its heartbeat every 30 s and by each part
-- upload. When it goes quiet (browser quit, crash, sleep), the cron reconciler finalizes the
-- recording within minutes instead of 2 hours. NULL for older extensions, which keep the 2 h rule.
ALTER TABLE recordings ADD COLUMN client_seen_at INTEGER;

-- Set when the recording was finished without the recorder's Stop: by the reconciler (recorder went
-- quiet) or by the recorder's unload beacon. If that recorder turns out to be alive (a heartbeat or a
-- part arrives), the recording goes back to `uploading` instead of re-running the merge for every
-- part. The recorder's own finalize clears it.
ALTER TABLE recordings ADD COLUMN auto_finalized_at INTEGER;

-- Moments the recorder marked during a recording ("Mark moment" button or shortcut).
-- `offset_ms` is the position in the recorded audio (paused time excluded), the same timeline as
-- the transcript segments. `id` comes from the extension, so a resent finalize never adds a moment twice.
CREATE TABLE recording_moments (
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  offset_ms INTEGER NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (recording_id, id)
);

CREATE INDEX idx_recording_moments_recording ON recording_moments (recording_id, offset_ms);
