# Configuration

Paper has four different kinds of configuration. Keep them separate:

- **Repo-root `.env`** — local development values loaded by `apps/web`, `apps/jobs`, and local `apps/workers` scripts.
- **`apps/workers/wrangler.toml`** — Cloudflare Worker manifest: entrypoint, D1 binding, R2 binding, and non-secret defaults.
- **Cloudflare account credentials** — credentials for the Wrangler CLI to create, migrate, and deploy Cloudflare resources. These are not application runtime variables.
- **Cloudflare Worker secrets** — production runtime secrets set with `wrangler secret put ...` or in the Cloudflare dashboard.

There should be no separate `apps/web/.env` for normal local development. The web scripts load the repo-root `.env`.

For step-by-step instructions to obtain each key, token, and provider credential, see [`credentials.md`](credentials.md).

## Local `.env`

The repo-root `.env` is the local source of truth. It is loaded by these package scripts:

- `apps/web`: `bun run dev`, `bun run build`, `bun run start`
- `apps/jobs`: `bun run dev`
- `apps/workers`: `bun run dev`, `bun run build`

The current local `.env` should contain these groups.

## Web App

Used by `apps/web`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Yes | Public web origin, usually `http://localhost:3000` locally. |
| `AUTH_SECRET` | Yes | Auth.js JWT/session secret. Missing this causes `MissingSecret`. |
| `AUTH_URL` | Yes | Auth callback base URL. Use the same origin users open in the browser. |
| `DATABASE_URL` | Yes | Postgres for `web_users` and `web_otp_challenges`. Missing this breaks email OTP login. |
| `PAPER_API_BASE` | Yes for extension/recording flows | Worker API URL, usually `http://127.0.0.1:8787` locally. |
| `PAPER_INTERNAL_SECRET` | Yes for extension/recording flows | Shared secret used by web routes when calling Worker internal routes. Must match the Worker runtime value. |
| `PAPER_EXTENSION_JWT_SECRET` | Yes for extension login | Secret used to mint extension JWTs. Must match the Worker runtime value. |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Optional | Enables Google OAuth. |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | Optional | Enables GitHub OAuth. |
| `NEXT_PUBLIC_CHROME_EXTENSION_URL` | Optional | Public Chrome extension listing URL for marketing links. |

## Jobs

Used by `apps/jobs`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `REDIS_URL` | Yes | Normal Redis TCP URL for background consumers. This can point to local Docker Redis or your own cloud Redis. |
| `DATABASE_URL` | Required for embeddings/agent checkpoints | Postgres with pgvector and LangGraph checkpoint tables. |
| `PAPER_API_BASE` | Required for STT/email callbacks | Worker API URL. |
| `PAPER_INTERNAL_SECRET` | Required for STT/email callbacks | Shared secret used by jobs when calling Worker internal routes. Must match the Worker runtime value. |
| `OPENROUTER_API_KEY` | Required for embeddings/RAG | OpenRouter API key. If absent, embedding work is skipped. |
| `OPENROUTER_BASE_URL` | Optional | Defaults to `https://openrouter.ai/api/v1`. |
| `OPENROUTER_EMBEDDING_MODEL` | Optional | Defaults to `openai/text-embedding-3-small`. |
| `OPENROUTER_HTTP_REFERER`, `OPENROUTER_APP_URL`, `PAPER_APP_URL`, `NEXT_PUBLIC_APP_URL` | Optional | OpenRouter attribution URL, first non-empty value wins. |
| `OPENROUTER_X_TITLE` | Optional | OpenRouter attribution title. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Production email | Transcript-ready emails. |
| `PAPER_ENQUEUE_HTTP_PORT` | Optional local dev | Starts the local `/enqueue` helper in jobs. |
| `PAPER_STT_PROVIDER` | Optional | Defaults to `dev`; real providers must be wired in code. |
| `DEEPGRAM_API_KEY` | Optional future STT | Reserved for a future STT provider integration. |

## Worker Runtime

Used by `apps/workers` code through `c.env`.

Bindings are declared in `apps/workers/wrangler.toml`:

| Binding | Required | Purpose |
| --- | --- | --- |
| `DB` | Yes | Cloudflare D1 database for product state. |
| `AUDIO_BUCKET` | Yes | Cloudflare R2 bucket binding for recording chunks. |

Runtime variables/secrets:

| Variable | Required | Purpose |
| --- | --- | --- |
| `PAPER_INTERNAL_SECRET` | Yes | Authorizes `/v1/internal/*`. Must match web/jobs. |
| `PAPER_EXTENSION_JWT_SECRET` | Yes | Verifies extension JWTs minted by web. Must match web. |
| `PAPER_APP_URL` | Yes | Public web app URL used for recording detail links. |
| `PAPER_VERSION` | Optional | Returned by `/healthz`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Production email | Backend-owned auth mail from the Worker: OTP codes, welcome mail, and sign-in activity mail. If `RESEND_API_KEY` is absent in local dev, OTP codes are logged in the Worker terminal instead of being emailed. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional unless Worker routes enqueue jobs | Allows Worker routes to enqueue directly to Redis via Upstash REST. This is separate from `REDIS_URL`; the current Worker code cannot use a normal Redis TCP URL. |

Local Worker dev gets these values from the repo-root `.env` because `apps/workers/package.json` runs through `scripts/run-worker-with-root-env.mjs`.

`cd apps/workers && bun run dev` uses Wrangler's default local mode, so D1/R2 show as `[simulated locally]`. Use `cd apps/workers && bun run dev:remote` when you explicitly want a temporary Cloudflare preview Worker connected to the real remote D1/R2 bindings.

Production Worker secrets should be set outside `wrangler.toml`:

```bash
cd apps/workers
bunx wrangler secret put PAPER_INTERNAL_SECRET
bunx wrangler secret put PAPER_EXTENSION_JWT_SECRET
bunx wrangler secret put UPSTASH_REDIS_REST_TOKEN
```

Non-secret production values can live in `wrangler.toml` under `[vars]`, or be managed in the Cloudflare dashboard.

## Cloudflare CLI Credentials

These are used by Wrangler and setup scripts, not by app code at runtime:

| Variable | Needed For | Notes |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | `wrangler deploy`, resource lookup, CI | Keep in local shell/CI secrets. |
| `CLOUDFLARE_API_TOKEN` | Non-interactive Wrangler auth | Prefer a scoped token in CI. Local browser login can also work. |
| `DATABASE_ID` | Scripts or manual notes for D1 | The actual Worker binding uses `database_id` in `wrangler.toml`. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_JURISDICTION`, `R2_PUBLIC_URL` | S3-compatible R2 access outside Worker bindings | Worker code uses the `AUDIO_BUCKET` binding, so it does not need S3 keys at runtime. `R2_BUCKET` must match `bucket_name` in `wrangler.toml`; leave `R2_JURISDICTION` empty unless the bucket uses an R2 jurisdiction restriction. |
| `MINIO_ENDPOINT` | Optional local S3-compatible testing | Only relevant if using the Minio compose profile/scripts. |

Do not put Cloudflare API tokens or R2 S3 keys in `wrangler.toml`.

For local development, this is usually enough:

```bash
cd apps/workers
bunx wrangler login
bunx wrangler whoami
```

`wrangler login` stores an OAuth token on your machine. `wrangler whoami` confirms the account and permissions; it does not print an API key. Create `CLOUDFLARE_API_TOKEN` only when you need non-interactive auth, such as CI or a headless deploy machine.

## Redis Modes

`apps/jobs` reads `REDIS_URL` and uses a normal Redis TCP connection. Your `REDIS_URL` may point to Docker Redis (`redis://127.0.0.1:6379`) or to a hosted Redis provider, as long as that provider accepts standard Redis connections.

`apps/workers` runs on Cloudflare Workers and currently enqueues through Upstash-compatible REST only. If a Worker route needs to push directly into queues, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to a REST-compatible endpoint. A plain cloud Redis `redis://...` value in `REDIS_URL` is not enough for Worker runtime enqueueing.

## Matching Rules

These pairs must match exactly:

- `PAPER_INTERNAL_SECRET` in web/jobs callers and Worker runtime.
- `PAPER_EXTENSION_JWT_SECRET` in web and Worker runtime.
- `PAPER_API_BASE` must point at the Worker serving the same D1/R2 environment you are testing.
- `AUTH_URL` and `NEXT_PUBLIC_APP_URL` should match the web origin users actually open.

For local development, that usually means:

```bash
NEXT_PUBLIC_APP_URL=http://localhost:3000
AUTH_URL=http://localhost:3000
PAPER_API_BASE=http://127.0.0.1:8787
```

## Quick Checks

Check that package scripts can see the root `.env`:

```bash
cd apps/web
bun run dev
```

If `/api/auth/session` logs `MissingSecret`, `AUTH_SECRET` is missing from the repo-root `.env` or the dev server was started outside the package script.

If `/api/auth/otp/send` logs `DATABASE_URL is required for web auth`, `DATABASE_URL` is missing from the repo-root `.env` or Postgres migrations have not been run.
