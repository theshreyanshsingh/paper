# Self-hosting Paper

**Prerequisites:** [Bun](https://bun.sh) 1.3+, Docker (recommended for Postgres + Redis), a Cloudflare account for D1 + R2 in production.

## 1) Configure environment

```bash
cp .env.example .env
```

Set at least:

- **`DATABASE_URL`** — shared by `apps/jobs` (pgvector, checkpoints) and **`apps/web`** (NextAuth email/OTP and `web_users`). Run `bun run migrate:pg` so all SQL in `migrations/postgres/` (including `0002_web_auth.sql`) is applied.
- **`AUTH_SECRET`**, **`AUTH_URL`** (public base URL of the web app, e.g. `http://localhost:3000`) — required for sign-in and OAuth callbacks.
- **`RESEND_API_KEY`**, **`EMAIL_FROM`** — optional in dev; needed to deliver OTP codes in production (or use Mailpit in Docker; without Resend, dev OTP is logged on the **server** console).
- Optional OAuth: **`AUTH_GOOGLE_ID`** / **`AUTH_GOOGLE_SECRET`**, **`AUTH_GITHUB_ID`** / **`AUTH_GITHUB_SECRET`** — register redirect URLs: `{AUTH_URL}/api/auth/callback/google` and `{AUTH_URL}/api/auth/callback/github`.
- **`REDIS_URL`** for job queues, **`OPENROUTER_API_KEY`** for embeddings/chat in jobs, and R2 / Worker variables as needed for capture and the edge API.

## 2) Start local data services

```bash
docker compose up -d postgres redis
bun run migrate:pg
```

`migrate:pg` runs SQL in `migrations/postgres/` in order against `DATABASE_URL` (default in compose: `postgresql://paper:paper@127.0.0.1:5432/paper`), including app embeddings **and** web authentication tables.

## 3) D1 schema (Cloudflare)

The repo includes a placeholder `database_id` in `apps/workers/wrangler.toml` so builds succeed; for a real Cloudflare account, run `npx wrangler d1 create paper` and replace it with the returned UUID. Then from `apps/workers` run:

```bash
cd apps/workers
bunx wrangler d1 migrations apply paper --local   # or --remote for production
```

## 4) Web app and sign-in

- **Routes:** Marketing site at `/`, sign-in at **`/login`**, protected workspace UI at **`/w/[workspaceId]`** (redirects to `/login` if there is no session). Session is a JWT (NextAuth); identities for the web are stored in Postgres (`web_users`), separate from D1 app data in Workers.
- **Build:** set `AUTH_SECRET` for `next build` in CI. Match `AUTH_URL` to the URL users use (affects OAuth callbacks).

## 5) Run applications

- **Web:** `bun run dev --filter=@paper/web` (or `bun dev` at repo root for turbo)
- **Jobs:** `bun run dev --filter=@paper/jobs` (requires `DATABASE_URL`, `REDIS_URL`, `OPENROUTER_API_KEY`)
- **Workers (edge API):** `cd apps/workers && bun run dev` — binds D1 and R2 per `wrangler.toml`

## 6) Extension

Build with `bun run build --filter=@paper/extension` and load **`apps/extension/dist`** in Chrome — see [`docs/extension.md`](extension.md).

## Notes

- **R2** is the S3-compatible object store for meeting media; configure credentials and bucket in your environment/Wrangler. For local S3-compatible storage, use the Minio profile in `docker compose` (see `docs/docker.md`).
- For email, set `RESEND_API_KEY` and `EMAIL_FROM` or use the `dev-tools` profile with Mailpit in `docker compose`.
