-- Per-locale translated summary/transcript/title; canonical STT remains on recordings + segments.
PRAGMA foreign_keys = ON;

ALTER TABLE recordings ADD COLUMN ui_language_id TEXT NOT NULL DEFAULT 'en-global';

CREATE TABLE recording_language_variants (
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  language_id TEXT NOT NULL,
  title TEXT,
  summary_markdown TEXT NOT NULL,
  segments_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (recording_id, language_id)
);

CREATE INDEX idx_recording_language_variants_recording ON recording_language_variants (recording_id);
