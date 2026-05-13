-- Per-part OpenRouter STT results (incremental pipeline; jobs merge at finalize)
PRAGMA foreign_keys = ON;

CREATE TABLE recording_part_stt (
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  part_index INTEGER NOT NULL,
  text TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (recording_id, part_index)
);

CREATE INDEX idx_recording_part_stt_recording ON recording_part_stt (recording_id);
