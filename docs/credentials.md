# Credentials Guide

This guide shows where every local and production credential comes from. Keep secrets in the repo-root `.env` for local development, and in the provider/hosting secret store for production. Do not commit real values.

## 1) Local Generated Secrets

These do not come from a dashboard. Generate them yourself:

```bash
openssl rand -base64 33
openssl rand -base64 33
openssl rand -base64 33
```

Put the three generated values in the repo-root `.env`:

```dotenv
AUTH_SECRET=...
PAPER_EXTENSION_JWT_SECRET=...
PAPER_INTERNAL_SECRET=...
```

`AUTH_SECRET` is required by Auth.js for encrypted cookies/JWTs. `PAPER_EXTENSION_JWT_SECRET` must match between `apps/web` and `apps/workers`. `PAPER_INTERNAL_SECRET` must match between `apps/web`, `apps/jobs`, and `apps/workers`.

Reference: [Auth.js deployment environment variables](https://authjs.dev/getting-started/deployment#environment-variables).

## 2) Postgres

For local Docker Postgres, use the default from `.env.example`:

```dotenv
DATABASE_URL=postgresql://paper:paper@127.0.0.1:5432/paper
```

Start it and run migrations:

```bash
docker compose up -d --wait postgres redis
bun run migrate:pg
```

If your Docker Compose version does not support `--wait`, run `docker compose up -d postgres redis`, wait until `docker compose ps` shows Postgres as healthy, then run `bun run migrate:pg`.

For hosted Postgres, copy the provider's connection string into `DATABASE_URL`. It must support pgvector.

## 3) Redis

For local Docker Redis, use:

```dotenv
REDIS_URL=redis://127.0.0.1:6379
```

For hosted Redis, copy the provider's normal Redis connection URL into `REDIS_URL`. This powers `apps/jobs` (TCP via `ioredis`).

The **Worker** cannot open that TCP connection. Run `apps/jobs` with `PAPER_ENQUEUE_HTTP_PORT` so it exposes `POST /enqueue`, which `LPUSH`es into the **same** Redis. Point the Worker at it:

```dotenv
REDIS_URL=redis://...
PAPER_ENQUEUE_HTTP_PORT=8790
PAPER_ENQUEUE_BASE_URL=http://127.0.0.1:8790
```

For a **deployed** Worker, `PAPER_ENQUEUE_BASE_URL` must be a URL your Worker can reach on the public internet (for example the jobs service behind your host, or a tunnel to your dev machine). Set it as a Worker secret in production.

## 4) Cloudflare Login And Account ID

For local development, an OAuth login is enough:

```bash
cd apps/workers
bunx wrangler login
bunx wrangler whoami
```

`wrangler whoami` shows your logged-in account and scopes. It does not show an API key. Copy the Account ID from that output if you need `CLOUDFLARE_ACCOUNT_ID` for scripts or CI.

Only create `CLOUDFLARE_API_TOKEN` for non-interactive environments such as CI. In Cloudflare, create a scoped API token from the account/profile API Tokens page and store it in CI secrets, not in `wrangler.toml`.

## 5) Cloudflare D1

Create the D1 database:

```bash
cd apps/workers
bunx wrangler d1 create Paper
```

Copy the returned `database_id` into `apps/workers/wrangler.toml` under the `DB` binding. Then apply migrations:

```bash
bunx wrangler d1 migrations apply DB --local
bunx wrangler d1 migrations apply DB --remote
```

Use the `DB` binding from `wrangler.toml`; this avoids casing mistakes if the database is named `Paper`. Use `--local` for local Wrangler state and `--remote` for the deployed Cloudflare database.

The same split applies to Worker dev:

```bash
cd apps/workers
bun run dev         # local Miniflare D1/R2 simulations
bun run dev:remote  # temporary Cloudflare preview using real remote D1/R2
```

Seeing `[simulated locally]` in `bun run dev` is expected. It means Wrangler is protecting your real Cloudflare data during fast local development.

References: [Cloudflare D1 getting started](https://developers.cloudflare.com/d1/get-started/) and [Wrangler D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/).

## 6) Cloudflare R2

Create the bucket used by the Worker binding:

```bash
cd apps/workers
bunx wrangler r2 bucket create paper
```

`wrangler.toml` should set `bucket_name` to that bucket (e.g. `paper`). With **`remote = true`** on the R2 binding, local `wrangler dev` writes to that real bucket. Worker code uses the `AUDIO_BUCKET` binding, not R2 S3 keys, at runtime.

Only create R2 S3 credentials if an external script/tool needs S3-compatible access:

```dotenv
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_ACCOUNT_ID=...
R2_BUCKET=paper
R2_JURISDICTION=
R2_PUBLIC_URL=
```

In Cloudflare Dashboard, go to R2 object storage, open API tokens, create an account or user token, choose the bucket and permission level, then copy the Access Key ID and Secret Access Key immediately. The S3 endpoint is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, and R2 uses region `auto` for S3-compatible tools.

Bucket names must be lowercase, so use `paper`, not `Paper`. If you chose Asia-Pacific while creating the bucket, that is a location hint (`apac`), not a jurisdiction restriction. Leave `R2_JURISDICTION` empty unless you explicitly created a jurisdiction-restricted bucket such as EU or FedRAMP.

Reference: [Cloudflare R2 S3 credentials](https://developers.cloudflare.com/r2/get-started/s3/).

## 7) Deployed Worker Secrets

Local Worker dev receives values from the repo-root `.env` through the package scripts. Deployed Workers need secrets in Cloudflare:

```bash
cd apps/workers
bunx wrangler secret put PAPER_INTERNAL_SECRET
bunx wrangler secret put PAPER_EXTENSION_JWT_SECRET
# If recording finalize must enqueue: point at a reachable jobs `/enqueue` URL.
# bunx wrangler secret put PAPER_ENQUEUE_BASE_URL
```

Non-secret values such as `PAPER_APP_URL` and `PAPER_VERSION` can be `[vars]` in `wrangler.toml` or dashboard variables. Use secrets for any enqueue URL that is not safe to commit.

Reference: [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## 8) Web App Auth And OAuth

Required local web values:

```dotenv
NEXT_PUBLIC_APP_URL=http://localhost:3000
AUTH_URL=http://localhost:3000
AUTH_SECRET=...
DATABASE_URL=...
```

Google OAuth is optional. In Google Cloud/Auth Platform, create a Web application OAuth client and add redirect URIs:

```text
http://localhost:3000/api/auth/callback/google
https://your-domain.com/api/auth/callback/google
```

Then copy:

```dotenv
AUTH_GOOGLE_ID=...
AUTH_GOOGLE_SECRET=...
```

The same client can also power the optional Google Calendar integration (`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`). That needs one more redirect URI, the Calendar API and a calendar scope: see [Google Calendar](configuration.md#google-calendar).

GitHub OAuth is optional. In GitHub Developer settings, create an OAuth App and set the authorization callback URL:

```text
http://localhost:3000/api/auth/callback/github
https://your-domain.com/api/auth/callback/github
```

Then copy:

```dotenv
AUTH_GITHUB_ID=...
AUTH_GITHUB_SECRET=...
```

References: [Google OAuth clients](https://support.google.com/cloud/answer/6158849), [Google redirect URI rules](https://support.google.com/cloud/answer/15549257), [GitHub OAuth web flow](https://docs.github.com/apps/building-oauth-apps/authorizing-oauth-apps).

## 9) Email With Resend

For production backend mail, create a Resend API key with sending access. Paper uses this for auth mail from the Worker backend (OTP codes, welcome mail, sign-in activity) and transcript-ready mail from jobs:

```dotenv
RESEND_API_KEY=re_...
EMAIL_FROM=Paper <notifications@your-domain.com>
```

Verify the sending domain in Resend before using a production sender address. Resend API keys are visible only once when created, so store the value immediately.

Reference: [Resend API keys](https://resend.com/docs/dashboard/api-keys/introduction).

## 10) OpenRouter

Create an OpenRouter key for jobs that call embeddings/chat:

```dotenv
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_EMBEDDING_MODEL=openai/text-embedding-3-small
OPENROUTER_HTTP_REFERER=https://your-domain.com
OPENROUTER_X_TITLE=Paper
```

The referer and title are attribution metadata. `OPENROUTER_API_KEY` is the actual secret.

Reference: [OpenRouter API keys](https://openrouter.ai/docs/api/api-reference/api-keys/create-keys).

## 11) Local Sanity Checklist

After filling `.env`, run:

```bash
docker compose up -d --wait postgres redis
bun run migrate:pg
cd apps/workers && bunx wrangler whoami
cd ../..
bun run typecheck
```

Expected results:

- `bun run migrate:pg` applies or skips Postgres migrations without crashing.
- `bunx wrangler whoami` shows your Cloudflare account, not an API key.
- `bun run typecheck` passes.
