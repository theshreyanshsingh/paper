# Vectors and retrieval

1. Transcript segments are canonical in **D1** (`transcript_segments` in `apps/workers/migrations/`).
2. The embed job consumer (`apps/jobs`) calls **OpenRouter** embeddings, then stores vectors in **Postgres** (`embed_chunks` in `migrations/postgres/`) with **HNSW** on `embedding`.
3. Queries **must** filter by `workspace_id` and `meeting_id` for tenant isolation.
4. Re-embed on segment edits by queueing `embedding.queued`: delete old rows for that `segment_id`, then insert the new chunks.

## Index

- **pgvector:** cosine search via HNSW (`vector_cosine_ops`); btree on `(workspace_id, meeting_id)` for filtered RAG. See [pgvector](https://github.com/pgvector/pgvector).
