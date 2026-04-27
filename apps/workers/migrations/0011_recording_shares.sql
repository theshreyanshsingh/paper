-- Explicit shares: workspace teammates see a recording only when the recorder adds them here.

PRAGMA foreign_keys = ON;

CREATE TABLE recording_shares (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  shared_with_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (recording_id, shared_with_user_id)
);

CREATE INDEX idx_recording_shares_recipient_ws ON recording_shares (shared_with_user_id, workspace_id);
CREATE INDEX idx_recording_shares_recording ON recording_shares (recording_id);
