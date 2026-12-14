-- R2 cleanup outbox. Deleting a recording inserts its R2 prefix here in the same D1 batch as the
-- row delete; the scheduled reconciler lists each prefix and bulk-deletes the objects, retrying
-- until the prefix is empty. A failed or interrupted delete request can no longer orphan audio.
CREATE TABLE IF NOT EXISTS pending_r2_deletes (
  prefix TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_pending_r2_deletes_next ON pending_r2_deletes (next_attempt_at);
