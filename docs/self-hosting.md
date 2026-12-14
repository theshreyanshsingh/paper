# Self-hosting Paper

**Prerequisites:** [Bun](https://bun.sh) 1.3+, Docker (recommended for Postgres + Redis), a Cloudflare account for D1 + R2 in production.

## 1) Configure environment

```bash
cp .env.example .env
```

For local development, Paper’s package scripts load the **repo-root** `.env` for `apps/web`, `apps/jobs`, and local Worker runs. `apps/workers/wrangler.toml` should be treated as the Cloudflare binding/default config, not as the canonical place for secrets. See [`environment-variables.md`](environment-variables.md) for every variable with example files, [`configuration.md`](configuration.md) for how each service uses them and [`credentials.md`](credentials.md) for step-by-step credential setup.

Set at least:

- **`DATABASE_URL`** — shared by `apps/jobs` (pgvector, checkpoints) and **`apps/web`** (NextAuth email/OTP and `web_users`). Run `bun run migrate:pg` so all SQL in `migrations/postgres/` (including `0002_web_auth.sql`) is applied.
- **`AUTH_SECRET`**, **`AUTH_URL`** (public base URL of the web app, e.g. `http://localhost:3000`) — required for sign-in and OAuth callbacks.
- **`RESEND_API_KEY`**, **`EMAIL_FROM`** — optional in dev; used by backend-owned auth mail (OTP, welcome, sign-in activity) and transcript mail. Without Resend in local dev, OTP codes are logged in the Worker console instead.
- Optional OAuth: **`AUTH_GOOGLE_ID`** / **`AUTH_GOOGLE_SECRET`**, **`AUTH_GITHUB_ID`** / **`AUTH_GITHUB_SECRET`** — register redirect URLs: `{AUTH_URL}/api/auth/callback/google` and `{AUTH_URL}/api/auth/callback/github`.
- **`REDIS_URL`** for job queues, **`OPENROUTER_API_KEY`** for embeddings/chat in jobs, and Worker values such as **`PAPER_INTERNAL_SECRET`** / **`PAPER_EXTENSION_JWT_SECRET`** for capture and the edge API.
- Optional: **`PAPER_BYOK_ENCRYPTION_KEY`** (Worker) to let workspace owners and admins use their own OpenRouter key (**Settings → AI settings**). Generate it with `openssl rand -base64 32` (base64 of 32 bytes) and keep it stable: saved keys are encrypted with it and cannot be read if it changes. Leave it unset to keep every workspace on `OPENROUTER_API_KEY`. See [Bring your own OpenRouter key](configuration.md#bring-your-own-openrouter-key).

## 2) Start local data services

```bash
docker compose up -d --wait postgres redis
bun run migrate:pg
```

`migrate:pg` runs SQL in `migrations/postgres/` in order against `DATABASE_URL` (default in compose: `postgresql://paper:paper@127.0.0.1:5432/paper`), including app embeddings **and** web authentication tables. Applied files are tracked in `paper_schema_migrations`, so rerunning the command skips migrations that already ran.

If your Docker Compose version does not support `--wait`, run `docker compose up -d postgres redis`, wait until `docker compose ps` reports Postgres as healthy, and then run `bun run migrate:pg`. On a brand-new volume Postgres starts a temporary initialization server and then restarts; connecting during that restart can produce `Connection terminated unexpectedly`, so the migration script retries automatically.

## 3) D1 schema (Cloudflare)

`apps/workers/wrangler.toml` declares the Worker D1 binding. For your own Cloudflare account, run `npx wrangler d1 create Paper` and set the returned UUID as `database_id` in that file. Then from `apps/workers` run migrations against the `DB` binding:

```bash
cd apps/workers
bunx wrangler d1 migrations apply DB --local
bunx wrangler d1 migrations apply DB --remote
```

Migration `0029_weekly_digest.sql` adds the per-user timezone and weekly digest preference plus the `weekly_digest_sends` table. Apply it before deploying the Worker and jobs that use it (see [Weekly digest](configuration.md#weekly-digest)).

For local Worker development:

- `bun run dev` in `apps/workers` forwards the repo-root `.env` into Wrangler and runs fast local Miniflare simulations of D1/R2.
- `bun run dev:remote` in `apps/workers` uploads a temporary preview Worker to Cloudflare and connects bindings to the real remote D1/R2 resources.
- Keep secrets in the repo-root `.env` locally.
- For deployed Workers, set secrets with `wrangler secret put PAPER_INTERNAL_SECRET` and `wrangler secret put PAPER_EXTENSION_JWT_SECRET` (plus `wrangler secret put PAPER_BYOK_ENCRYPTION_KEY` if you enable bring-your-own OpenRouter keys).
- `bunx wrangler login` is enough for local interactive Wrangler commands. `bunx wrangler whoami` shows the logged-in account and scopes, not an API key.
- Cloudflare account credentials such as `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and R2 S3 keys are for Wrangler/tooling. They are not Worker runtime variables.

## 4) Web app and sign-in

- **Routes:** Marketing site at `/`, sign-in at **`/login`**, protected workspace UI at **`/w/[workspaceId]`** (redirects to `/login` if there is no session). Session is a JWT (NextAuth); identities for the web are stored in Postgres (`web_users`), separate from D1 app data in Workers.
- **Build:** set `AUTH_SECRET` for `next build` in CI. Match `AUTH_URL` to the URL users use (affects OAuth callbacks).

## 5) Run applications

- **Web:** `bun run dev --filter=@paper/web` (or `bun dev` at repo root for turbo)
- **Jobs:** `bun run dev --filter=@paper/jobs` (requires `DATABASE_URL`, `REDIS_URL`, `OPENROUTER_API_KEY`)
- **Workers (edge API):** `cd apps/workers && bun run dev` — binds D1 and R2 per `wrangler.toml`
- **Workers against real Cloudflare resources:** `cd apps/workers && bun run dev:remote` — slower, but D1/R2 are remote instead of simulated

## 6) Extension

Build with `bun run build --filter=@paper/extension` and load **`apps/extension/dist`** in Chrome — see [`docs/extension.md`](extension.md).

## Notes

- **R2** is the object store for meeting media. Worker runtime uses the `AUDIO_BUCKET` binding in `apps/workers/wrangler.toml`; R2 S3 API credentials are only needed for external tools/scripts that bypass the Worker binding.
- For email, set `RESEND_API_KEY` and `EMAIL_FROM` for backend-owned auth mail plus transcript delivery, or use the `dev-tools` profile with Mailpit in `docker compose`.
- The **weekly digest** (Saturdays 18:00 in each user's timezone) needs no extra secrets: jobs sends it with `RESEND_API_KEY`, links use the Worker's `PAPER_APP_URL`, and unsubscribe links are signed with `PAPER_INTERNAL_SECRET`. Set `PAPER_APP_URL` to the public web origin, or the links will point at `http://localhost:3000`. Details in [`docs/configuration.md`](configuration.md#weekly-digest).
