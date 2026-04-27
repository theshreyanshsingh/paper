-- Full recording for playback: one concatenated WebM in R2 (see worker merge on finalize)
PRAGMA foreign_keys = ON;

ALTER TABLE recordings ADD COLUMN merged_r2_key TEXT;
ALTER TABLE recordings ADD COLUMN merged_at INTEGER;
ALTER TABLE recordings ADD COLUMN merge_error TEXT;
