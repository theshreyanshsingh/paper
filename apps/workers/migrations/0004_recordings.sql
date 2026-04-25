-- Recordings (metadata in D1; media bytes in R2)
PRAGMA foreign_keys = ON;

CREATE TABLE recordings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT,
  source_type TEXT NOT NULL DEFAULT 'tab' CHECK (source_type IN ('tab', 'window', 'screen', 'other')),
  source_tab_title TEXT,
  source_url TEXT,
  capture_mode TEXT NOT NULL CHECK (capture_mode IN ('audio', 'video')),
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'ready', 'failed', 'aborted')),
  r2_prefix TEXT,
  expected_parts INTEGER,
  uploaded_parts INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  ended_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_recordings_ws ON recordings (workspace_id, created_at);
CREATE INDEX idx_recordings_user ON recordings (user_id, created_at);

CREATE TABLE recording_parts (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  part_index INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  duration_ms INTEGER,
  checksum TEXT,
  upload_status TEXT NOT NULL DEFAULT 'uploaded' CHECK (upload_status IN ('pending', 'uploaded', 'failed')),
  created_at INTEGER NOT NULL,
  UNIQUE (recording_id, part_index)
);

CREATE INDEX idx_recording_parts_recording ON recording_parts (recording_id);
