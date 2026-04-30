-- Links child dashboard threads to the parent assistant message they were branched from.

PRAGMA foreign_keys = ON;

CREATE TABLE agent_branch_roots (
  child_thread_id TEXT PRIMARY KEY REFERENCES agent_threads (id) ON DELETE CASCADE,
  parent_thread_id TEXT NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  branch_anchor_message_id TEXT NOT NULL REFERENCES agent_messages (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_agent_branch_roots_parent ON agent_branch_roots (parent_thread_id);
CREATE INDEX idx_agent_branch_roots_anchor ON agent_branch_roots (branch_anchor_message_id);
