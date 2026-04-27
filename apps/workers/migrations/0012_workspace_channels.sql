-- Workspace channels (team sub-spaces) + optional Google Calendar integration flag
PRAGMA foreign_keys = ON;

CREATE TABLE workspace_channels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (workspace_id, slug)
);

CREATE INDEX idx_workspace_channels_workspace ON workspace_channels (workspace_id, created_at);

CREATE TABLE workspace_channel_members (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES workspace_channels (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (channel_id, user_id)
);

CREATE INDEX idx_workspace_channel_members_channel ON workspace_channel_members (channel_id);

CREATE TABLE workspace_google_calendar (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  connected INTEGER NOT NULL DEFAULT 0 CHECK (connected IN (0, 1)),
  updated_at INTEGER NOT NULL
);
