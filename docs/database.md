# Database split

- **D1 (SQLite, Cloudflare):** canonical app schema — users, orgs, workspaces, meetings, transcript segments, email idempotency. SQL lives in [`apps/workers/migrations/`](../apps/workers/migrations/). Apply with `wrangler d1 migrations apply` (see [Cloudflare D1](https://developers.cloudflare.com/d1/)).
- **Postgres + pgvector:** embeddings, LangGraph checkpoints, optional `meeting_synthesis`, and **web authentication** for `apps/web`: `web_users` and `web_otp_challenges` (email OTP, OAuth users upserted here). Migrations in [`0001_init.sql`](../migrations/postgres/0001_init.sql) and [`0002_web_auth.sql`](../migrations/postgres/0002_web_auth.sql) under [`migrations/postgres/`](../migrations/postgres/). Apply locally/CI with `bun run migrate:pg` (requires `DATABASE_URL`; the web app’s NextAuth `authorize` and OTP routes also use this database).
- **R2 (object storage, S3 API):** raw meeting audio/video and large blobs; `AUDIO_BUCKET` binding in the Worker ([`apps/workers/wrangler.toml`](../apps/workers/wrangler.toml)).

No ORM code-generation. Runtime D1 access uses parameterized SQL in Workers; jobs use `pg` for Postgres with the same hand-written SQL style.

## Embeddings and LLM

**OpenRouter only** (OpenAI-compatible API) for chat and embeddings in `apps/jobs`: set `OPENROUTER_API_KEY` and optional `OPENROUTER_EMBEDDING_MODEL` (see [`.env.example`](../.env.example)).
