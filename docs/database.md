# Database split

- **D1 (SQLite, Cloudflare):** canonical product schema — users, orgs, workspaces, meetings, recordings, upload parts, transcript segments, extension/web auth mappings, permissions, and email idempotency. SQL lives in [`apps/workers/migrations/`](../apps/workers/migrations/). Apply with `wrangler d1 migrations apply` (see [Cloudflare D1](https://developers.cloudflare.com/d1/)).
- **Postgres + pgvector:** embeddings, LangGraph checkpoints, optional `meeting_synthesis`, and the current **web authentication implementation detail** for `apps/web`: `web_users` and `web_otp_challenges` (email OTP, OAuth users upserted here). Migrations in [`0001_init.sql`](../migrations/postgres/0001_init.sql) and [`0002_web_auth.sql`](../migrations/postgres/0002_web_auth.sql) under [`migrations/postgres/`](../migrations/postgres/). Apply locally/CI with `bun run migrate:pg` (requires `DATABASE_URL`; applied files are tracked in `paper_schema_migrations`; the web app’s NextAuth `authorize` and OTP routes also use this database).
- **R2 (object storage, S3 API):** raw recording audio/video chunks and large blobs; `AUDIO_BUCKET` binding in the Worker ([`apps/workers/wrangler.toml`](../apps/workers/wrangler.toml)).

No ORM code-generation. Runtime D1 access uses parameterized SQL in Workers; jobs use `pg` for Postgres with the same hand-written SQL style.

## Extension capture tables

- `web_user_map` (`0003_web_user_map.sql`) maps Postgres-backed web user IDs to D1 user IDs.
- `recordings` and `recording_parts` (`0004_recordings.sql`) store recording metadata, upload progress, R2 keys, sizes, and checksums.
- `recording_transcript_segments` (`0005_recording_transcript_segments.sql`) stores transcript text produced from finalized recordings.

## Temporary auth boundary

The web app still authenticates against Postgres-backed NextAuth tables. Product identity is mapped into D1 through `web_user_map` when `/api/extension/token` calls the Worker’s internal `extension/ensure-user` route. D1 owns workspace membership and extension/API authorization; Postgres should not grow new product-state tables except vector/checkpoint concerns.

## Embeddings and LLM

**OpenRouter only** (OpenAI-compatible API) for chat and embeddings in `apps/jobs`: set `OPENROUTER_API_KEY` and optional `OPENROUTER_EMBEDDING_MODEL` (see [`.env.example`](../.env.example)).
