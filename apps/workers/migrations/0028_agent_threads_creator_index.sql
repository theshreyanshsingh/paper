-- The Conversations menu lists a user's own top-level threads across all of their workspaces
-- (GET /v1/internal/agent/threads), newest first. Index that lookup instead of scanning every thread.
CREATE INDEX IF NOT EXISTS idx_agent_threads_creator_updated
  ON agent_threads (created_by_user_id, updated_at)
  WHERE parent_thread_id IS NULL;
