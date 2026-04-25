-- Postgres: pgvector embeddings + LangGraph checkpoint storage (split from D1 app data)

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE embed_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL,
  meeting_id TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  start_ms BIGINT NOT NULL,
  end_ms BIGINT NOT NULL,
  embedding vector(1536) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, segment_id, chunk_index)
);

CREATE INDEX idx_embed_chunks_ws_meeting ON embed_chunks (workspace_id, meeting_id);
CREATE INDEX idx_embed_chunks_embedding ON embed_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE meeting_synthesis (
  meeting_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE langgraph_checkpoints (
  thread_id TEXT NOT NULL,
  checkpoint_ns TEXT NOT NULL DEFAULT '',
  checkpoint_id TEXT NOT NULL,
  parent_checkpoint_id TEXT,
  type TEXT,
  checkpoint JSONB NOT NULL,
  metadata JSONB,
  PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
);

CREATE INDEX idx_langgraph_thread ON langgraph_checkpoints (thread_id);
