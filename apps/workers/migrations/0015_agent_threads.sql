-- Agent threads, messages, and append-only stream events for SSE replay / recovery

PRAGMA foreign_keys = ON;

CREATE TABLE agent_threads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  created_by_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT,
  status TEXT NOT NULL CHECK (status IN ('idle', 'running', 'interrupted', 'error', 'completed')),
  last_error TEXT,
  continuation_revision INTEGER NOT NULL DEFAULT 0,
  parent_thread_id TEXT REFERENCES agent_threads (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_agent_threads_ws_created ON agent_threads (workspace_id, created_at DESC);
CREATE INDEX idx_agent_threads_parent ON agent_threads (parent_thread_id);

CREATE TABLE agent_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content_json TEXT NOT NULL,
  sort_key INTEGER NOT NULL,
  client_message_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (thread_id, sort_key)
);

CREATE UNIQUE INDEX idx_agent_messages_client_id ON agent_messages (thread_id, client_message_id)
  WHERE client_message_id IS NOT NULL;
CREATE INDEX idx_agent_messages_thread_sort ON agent_messages (thread_id, sort_key);

CREATE TABLE agent_stream_events (
  thread_id TEXT NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, seq)
);

CREATE INDEX idx_agent_stream_events_thread ON agent_stream_events (thread_id, seq);
