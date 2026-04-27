PRAGMA foreign_keys = ON;

CREATE TABLE workspace_channel_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES workspace_channels (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_workspace_channel_messages_ch_time
  ON workspace_channel_messages (channel_id, created_at DESC);
