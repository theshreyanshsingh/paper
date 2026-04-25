-- Transcript text for R2-captured recordings (separate from meeting transcripts)
PRAGMA foreign_keys = ON;

CREATE TABLE recording_transcript_segments (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  speaker_label TEXT,
  stt_model TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (recording_id, sequence)
);

CREATE INDEX idx_recording_transcript_rec ON recording_transcript_segments (recording_id, sequence);
