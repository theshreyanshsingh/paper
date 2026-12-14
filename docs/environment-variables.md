# Environment variables

Every variable Paper's code reads, where to set it, and example files for each part. How the features behave is covered in [`configuration.md`](configuration.md), and how to get each key in [`credentials.md`](credentials.md).

Examples use `paper.example.com` (web app), `api.paper.example.com` (Worker) and `jobs.paper.example.com` (jobs server). Replace them with your own hosts.

## Where each part reads its settings

| Part | Local development | Production |
| --- | --- | --- |
| Web app (`apps/web`, Next.js) | Repo-root `.env` | Vercel: **Project → Settings → Environment Variables** (or the environment of your own server or container) |
| API Worker (`apps/workers`, Cloudflare) | Repo-root `.env`. `bun run dev` copies the Worker's variables into `apps/workers/.dev.vars`, so don't edit that file | Plain settings in `[vars]` of `apps/workers/wrangler.toml`; secrets with `wrangler secret put` |
| Jobs server (`apps/jobs`) | Repo-root `.env` | `apps/jobs/.env.production` on the server (PM2 runs `bun --env-file=apps/jobs/.env.production`), or the container's environment |
| Chrome extension (`apps/extension`) | Build-time flag only | Nothing; the store build has its hosts built in |
| Scripts and CI | Shell or repo-root `.env` | GitHub **Settings → Secrets and variables → Actions** |

Variables starting with `NEXT_PUBLIC_` are built into the web app's browser code. Changing one needs a new build, not just a restart.

## Values that must match

| Value | Must be the same in |
| --- | --- |
| `PAPER_INTERNAL_SECRET` | Web app, Worker and jobs |
| `PAPER_EXTENSION_JWT_SECRET` | Web app and Worker |
| `GOOGLE_CALENDAR_CLIENT_ID` | Web app and Worker (the Worker also has the client secret) |
| The Worker's URL | `PAPER_API_BASE` in the web app and jobs |
| The web app's URL | `NEXT_PUBLIC_APP_URL` and `AUTH_URL` (web app), `PAPER_APP_URL` (Worker and jobs) |
| The jobs enqueue address | `PAPER_ENQUEUE_BASE_URL` (Worker) must reach `PAPER_ENQUEUE_HTTP_PORT` (jobs), usually through a public HTTPS host in front of that port |
| The R2 bucket | `R2_BUCKET` (jobs) and `bucket_name` of the `AUDIO_BUCKET` binding in `wrangler.toml` |

## Generating secrets

Generate `AUTH_SECRET`, `PAPER_INTERNAL_SECRET`, `PAPER_EXTENSION_JWT_SECRET` and `PAPER_BYOK_ENCRYPTION_KEY` with:

```bash
openssl rand -base64 32
```

For Worker secrets, pipe the value straight in so it never shows on screen. Run this in `apps/workers`:

```bash
openssl rand -base64 32 | npx wrangler secret put PAPER_BYOK_ENCRYPTION_KEY
```

Generate `PAPER_BYOK_ENCRYPTION_KEY` once and never change it. A new value makes every workspace's saved OpenRouter key unreadable, and owners have to add their keys again. Google Calendar connections are encrypted with it too: after a change, each user has to reconnect.

## Web app (`apps/web`)

| Variable | Required | Default | What it does |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Yes | | Public address of the web app. Base of links. |
| `AUTH_URL` | Yes | | Address used for sign-in callbacks, e.g. `{AUTH_URL}/api/auth/callback/google`. Use the exact host people type: `localhost` and `127.0.0.1` count as different sites. `NEXTAUTH_URL` is set from it automatically. |
| `AUTH_SECRET` | Yes | | Signs sign-in sessions. Missing it fails with `MissingSecret`. |
| `DATABASE_URL` | Yes | | Postgres for web users and email sign-in codes. Usually the same database as jobs. |
| `PAPER_API_BASE` | Yes | | Address of the Worker. |
| `PAPER_INTERNAL_SECRET` | Yes | | Lets the web app call the Worker's internal routes. |
| `PAPER_EXTENSION_JWT_SECRET` | Yes | | Signs the token handed to the extension at sign-in. |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | No | | Google sign-in. Without both, the button is hidden. |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | No | | GitHub sign-in. Without both, the button is hidden. |
| `GOOGLE_CALENDAR_CLIENT_ID` | No | | Lets each person connect their Google Calendar in **Settings → Integrations**. Must be the same as the Worker's; the Worker also needs the secret. Can be the same client as `AUTH_GOOGLE_ID`. See [Google Calendar](configuration.md#google-calendar). |
| `NEXT_PUBLIC_CHROME_EXTENSION_URL` | No | Paper's Chrome Web Store page | Where the "Add Paper to Chrome" buttons go. |
| `NEXT_PUBLIC_PAPER_EXTENSION_IDS` | No | | Extra extension IDs, comma-separated, allowed to receive the sign-in token. The store ID is always allowed, and development builds allow any ID. |
| `NEXT_PUBLIC_POSTHOG_KEY` | No | | PostHog project key. Empty turns analytics off. |
| `NEXT_PUBLIC_POSTHOG_HOST` | No | `https://us.i.posthog.com` | PostHog host. Use `https://eu.i.posthog.com` for the EU region. |
| `STRIPE_SECRET_KEY` | Paper Cloud only | | Turns billing on. Empty means no Billing tab and the billing routes answer 404. See [`billing.md`](billing.md). |
| `STRIPE_WEBHOOK_SECRET` | With Stripe | | Checks that webhook calls really come from Stripe. |
| `STRIPE_PRICE_CLOUD_MONTHLY` | With Stripe | | Stripe price ID of the monthly plan. |
| `STRIPE_PRICE_CLOUD_YEARLY` | With Stripe | | Stripe price ID of the yearly plan. |

`NODE_ENV` is set by the build tools; don't set it yourself.

Example for production (Vercel accepts this format pasted into its import box):

```dotenv
NEXT_PUBLIC_APP_URL=https://paper.example.com
AUTH_URL=https://paper.example.com
AUTH_SECRET=REPLACE_WITH_openssl_rand_base64_32
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/paper?sslmode=require

PAPER_API_BASE=https://api.paper.example.com
PAPER_INTERNAL_SECRET=REPLACE_SAME_AS_WORKER_AND_JOBS
PAPER_EXTENSION_JWT_SECRET=REPLACE_SAME_AS_WORKER

# Optional sign-in providers
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=
AUTH_GITHUB_ID=
AUTH_GITHUB_SECRET=

# Optional Google Calendar (same client id as the Worker's)
GOOGLE_CALENDAR_CLIENT_ID=

# Optional
NEXT_PUBLIC_CHROME_EXTENSION_URL=https://chromewebstore.google.com/detail/paper/dgdceeledcbapfbkedodikhdbnbepkik
NEXT_PUBLIC_POSTHOG_KEY=
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com

# Paper Cloud billing only. Leave empty when self-hosting.
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_CLOUD_MONTHLY=price_...
STRIPE_PRICE_CLOUD_YEARLY=price_...
```

## API Worker (`apps/workers`)

The Worker also needs two bindings and a schedule, all declared in `wrangler.toml`: `DB` (the D1 database), `AUDIO_BUCKET` (the R2 bucket for recordings) and a cron trigger every 10 minutes (finishing recordings that got stuck, removing deleted audio from storage, and the weekly digest).

"Kind" says where the value goes in production: **var** in `[vars]` of `wrangler.toml`, **secret** with `wrangler secret put`.

| Variable | Kind | Required | Default | What it does |
| --- | --- | --- | --- | --- |
| `PAPER_INTERNAL_SECRET` | secret | Yes | | Guards `/v1/internal/*`. Also keys the unsubscribe links in emails, so changing it breaks links already sent. |
| `PAPER_EXTENSION_JWT_SECRET` | secret | Yes | | Checks extension sign-in tokens. |
| `PAPER_APP_URL` | var | Yes | | Web app address, used in email links, the weekly digest and unsubscribe pages. |
| `PAPER_ENQUEUE_BASE_URL` | var | Yes in production | `http://127.0.0.1:8790` in local dev | Address of the jobs server's enqueue port. Workers can't open a Redis connection, so they hand work to jobs over HTTP. Without it, recordings are never transcribed. |
| `OPENROUTER_API_KEY` | secret | Yes for AI | | Paper's own OpenRouter key: Ask Paper, titles, follow-ups, translation. A workspace with its own key uses that instead. |
| `PAPER_BYOK_ENCRYPTION_KEY` | secret | Yes for Paper Cloud | | Encrypts the OpenRouter keys workspaces save (AES-256-GCM). Must be base64 of exactly 32 bytes. Unset: nobody can save a key. Never change it once set. |
| `GOOGLE_CALENDAR_CLIENT_ID` | var | No | | Google OAuth client for the Google Calendar integration. Same value as the web app's. |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | secret | No | | That client's secret. Only the Worker has it: it exchanges and refreshes tokens. Without the id, the secret or `PAPER_BYOK_ENCRYPTION_KEY`, Settings says Google Calendar isn't set up. See [Google Calendar](configuration.md#google-calendar). |
| `PAPER_BILLING_REQUIRED` | var | No | Off | `true` or `1` turns on Paper Cloud rules: a workspace needs an active subscription to record or upload, and its own OpenRouter key for AI. Set the encryption key and Stripe first. Leave unset when self-hosting. |
| `RESEND_API_KEY` | secret | Yes in production | | Sends sign-in codes, welcome and sign-in alert emails. Without it in local dev, codes are printed in the Worker's terminal. |
| `EMAIL_FROM` | var or secret | Yes in production | | Sender, e.g. `Paper <notifications@paper.example.com>`. The domain must be verified in Resend. |
| `OPENROUTER_CHAT_MODEL` | var | No | `moonshotai/kimi-k2.6` | Ask Paper model when the workspace hasn't picked one. Must be one of the models listed in the app's AI settings. |
| `OPENROUTER_TITLE_MODEL` | var | No | `openai/gpt-4o-mini` | Model for conversation titles, and for follow-up suggestions unless the next one is set. |
| `OPENROUTER_FOLLOWUPS_MODEL` | var | No | `OPENROUTER_TITLE_MODEL`, then `openai/gpt-4o-mini` | Model for suggested follow-up questions. |
| `OPENROUTER_STT_MODEL` | var | No | `google/gemini-3.1-flash-lite` | Speech-to-text model; the Worker passes it along with transcription jobs. |
| `OPENROUTER_HTTP_REFERER` | secret | No | `OPENROUTER_APP_URL`, then `PAPER_APP_URL` | Site shown for your calls in OpenRouter's statistics. Keep it out of `wrangler.toml`: a deploy deletes vars that aren't listed there, but never secrets. |
| `OPENROUTER_X_TITLE` | secret | No | `Paper` | App name shown for your calls in OpenRouter's statistics. Set like the referer. |
| `OPENROUTER_APP_URL` | var | No | | Fallback for `OPENROUTER_HTTP_REFERER`. |
| `TAVILY_API_KEY` | secret | No | | Lets Ask Paper search the web when someone turns on deep research. Without it, web search answers "not configured". |
| `PAPER_VERSION` | var | No | | Version shown by `/healthz`. |
| `PAPER_R2_USE_S3_API` | local dev only | No | Off | `1` makes local `wrangler dev` use the real R2 bucket through its S3 API instead of a local copy. Needs the four `R2_*` values below. Deployed Workers always use the binding. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | local dev only | With the flag above | | R2 S3 API credentials for that flag. |

Example `[vars]` in `apps/workers/wrangler.toml`. These values are public, so they can live in the repository:

```toml
[vars]
PAPER_VERSION = "1.1.0"
PAPER_APP_URL = "https://paper.example.com"
PAPER_ENQUEUE_BASE_URL = "https://jobs.paper.example.com"
OPENROUTER_CHAT_MODEL = "moonshotai/kimi-k2.6"
# Optional Google Calendar (the secret goes in with `wrangler secret put`):
# GOOGLE_CALENDAR_CLIENT_ID = "123456789-abc.apps.googleusercontent.com"
# Paper Cloud only, after PAPER_BYOK_ENCRYPTION_KEY and Stripe are set:
# PAPER_BILLING_REQUIRED = "true"
```

Secrets, set once from `apps/workers` (each command asks for the value):

```bash
npx wrangler secret put PAPER_INTERNAL_SECRET
npx wrangler secret put PAPER_EXTENSION_JWT_SECRET
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
# Paper Cloud: generated and stored without showing it
openssl rand -base64 32 | npx wrangler secret put PAPER_BYOK_ENCRYPTION_KEY
# Optional
npx wrangler secret put TAVILY_API_KEY
# Optional OpenRouter attribution (app name and site in OpenRouter's statistics)
npx wrangler secret put OPENROUTER_X_TITLE
npx wrangler secret put OPENROUTER_HTTP_REFERER
# Optional Google Calendar (also needs PAPER_BYOK_ENCRYPTION_KEY)
npx wrangler secret put GOOGLE_CALENDAR_CLIENT_SECRET
```

`npx wrangler secret list` shows which secrets are set (names only). Secrets take effect at once; a change to `[vars]` needs `bun run deploy`.

## Jobs server (`apps/jobs`)

Jobs does the slow work: transcription, summaries, search indexing and emails. When it's down, recordings stay "processing" and no emails go out.

| Variable | Required | Default | What it does |
| --- | --- | --- | --- |
| `REDIS_URL` | Yes | | Redis for the job queues, e.g. `redis://:PASSWORD@HOST:6379`. Write `@` in a password as `%40`. |
| `DATABASE_URL` | Yes | | Postgres with pgvector: transcript search and Ask Paper's saved conversation state. |
| `PAPER_API_BASE` | Yes | | Address of the Worker. |
| `PAPER_INTERNAL_SECRET` | Yes | | Calls the Worker, and guards the enqueue port so only the Worker can add jobs. |
| `PAPER_ENQUEUE_HTTP_PORT` | Yes in production | Off | Opens the enqueue port (`POST /enqueue`) the Worker sends work to. Pair it with the Worker's `PAPER_ENQUEUE_BASE_URL`. |
| `PAPER_ENQUEUE_ALLOW_UNAUTHENTICATED` | Local dev only | Off | `1` accepts enqueue calls without the secret, but only when `PAPER_INTERNAL_SECRET` is unset. Never in production. |
| `PAPER_APP_URL` | Yes in production | `NEXT_PUBLIC_APP_URL`, then `http://localhost:3000` | Web app address used in email links. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Yes | | R2 API token that can read the recordings bucket. |
| `R2_BUCKET` | Yes | | Bucket name, the same as the Worker's `AUDIO_BUCKET`. |
| `OPENROUTER_API_KEY` | Yes, unless every workspace brings its own key | | Paper's own OpenRouter key for transcription, summaries and search. Workspaces with their own key use that; jobs fetch it from the Worker. |
| `OPENROUTER_BASE_URL` | No | `https://openrouter.ai/api/v1` | OpenRouter API address. |
| `OPENROUTER_STT_MODEL` | No | `google/gemini-3.1-flash-lite` | Speech-to-text model. It must accept audio and video input. |
| `OPENROUTER_SUMMARY_MODEL` | No | `OPENROUTER_TITLE_MODEL`, then `openai/gpt-4o-mini` | Meeting notes and the weekly "week in review". |
| `OPENROUTER_TITLE_MODEL` | No | `openai/gpt-4o-mini` | Recording titles when the user left the title empty. |
| `OPENROUTER_EMBEDDING_MODEL` | No | `openai/text-embedding-3-small` | Model for transcript search. Keep it unchanged once recordings exist: search data from two different models doesn't mix. |
| `OPENROUTER_HTTP_REFERER` | No | First of `OPENROUTER_APP_URL`, `PAPER_APP_URL`, `NEXT_PUBLIC_APP_URL` | Site shown in OpenRouter's statistics. |
| `OPENROUTER_X_TITLE` | No | `Paper` | App name shown in OpenRouter's statistics. |
| `RESEND_API_KEY` | Yes in production | | Sends "transcript ready" emails and the weekly digest. Without it, digests are marked skipped. |
| `EMAIL_FROM` | Yes in production | | Sender address, the same as the Worker's. |
| `PAPER_JOBS_CONCURRENCY` | No | `4` | Jobs run at the same time, 1 to 16. Raise it on a bigger server. |
| `PAPER_JOBS_MAX_ATTEMPTS` | No | `6` | Tries before a failed job is set aside. |
| `NODE_ENV` | Yes in production | | `production`. |

Example `apps/jobs/.env.production`:

```dotenv
NODE_ENV=production
REDIS_URL=redis://:PASSWORD@HOST:6379
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/paper?sslmode=require

PAPER_API_BASE=https://api.paper.example.com
PAPER_INTERNAL_SECRET=REPLACE_SAME_AS_WEB_AND_WORKER
PAPER_APP_URL=https://paper.example.com

# Put an HTTPS host (jobs.paper.example.com) in front of this port and set it as the
# Worker's PAPER_ENQUEUE_BASE_URL.
PAPER_ENQUEUE_HTTP_PORT=8790

R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=paper

OPENROUTER_API_KEY=
OPENROUTER_HTTP_REFERER=https://paper.example.com
OPENROUTER_X_TITLE=Paper

RESEND_API_KEY=
EMAIL_FROM=Paper <notifications@paper.example.com>

# Optional tuning
# PAPER_JOBS_CONCURRENCY=4
# PAPER_JOBS_MAX_ATTEMPTS=6
```

## Chrome extension (`apps/extension`)

The extension has no `.env`. Its addresses are built in: `https://papi.nearzero.dev` for the API and `https://paper.nearzero.dev` for the web app, in `packages/shared/src/extension/recording.ts`, plus the host lists in `apps/extension/vite.config.ts`. A self-hosted install that ships its own extension changes those two files.

| Variable | When | What it does |
| --- | --- | --- |
| `VITE_ALLOW_LOOPBACK_APP_STORAGE` | Build time | `1` builds a development extension that can talk to `localhost`. `bun run dev` sets it. Leave it unset for a store build, which only allows the production hosts. |
| `EXTENSION_WATCH_ALL` | Build time | Used internally by `bun run dev` to rebuild several bundles together. Don't set it. |

Store build:

```bash
cd apps/extension && env -u VITE_ALLOW_LOOPBACK_APP_STORAGE bun run build
```

## Scripts, command line and CI

| Variable | Where | What it does |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Shell, or GitHub secret | Lets Wrangler deploy and run migrations without `wrangler login`. Needs Workers and D1 edit rights. Used by `.github/workflows/deploy-workers.yml`. |
| `CLOUDFLARE_ACCOUNT_ID` | Shell, or GitHub secret | Your Cloudflare account, for the same workflow. |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | GitHub secrets | Used by `.github/workflows/deploy-vercel.yml`. Not needed when Vercel deploys from its own Git connection. |
| `PAPER_D1_MIGRATIONS_TARGET` | Repo-root `.env` | Where `bun run dev` in `apps/workers` applies database migrations first: `local` (default) or `remote` (production). |
| `PAPER_SKIP_D1_MIGRATIONS` | Shell | `1` skips that step. Not recommended. |
| `PAPER_PG_CONNECT_ATTEMPTS` | Shell | Connection tries for `bun run migrate:pg`. Default `30`. |
| `PAPER_PG_CONNECT_RETRY_MS` | Shell | Wait between those tries in milliseconds. Default `1000`. |
| `MINIO_ENDPOINT` | Shell | Address used by `docker/scripts/init-minio.sh` for local S3 storage. |

To apply database migrations to production by hand:

```bash
cd apps/workers && npx wrangler d1 migrations apply DB --remote
```

## Local development

Copy the example and fill in the blanks:

```bash
cp .env.example .env
```

A minimal working `.env` for running everything on one machine:

```dotenv
NEXT_PUBLIC_APP_URL=http://localhost:3000
AUTH_URL=http://localhost:3000
AUTH_SECRET=REPLACE_WITH_openssl_rand_base64_32
PAPER_EXTENSION_JWT_SECRET=REPLACE_WITH_openssl_rand_base64_32

DATABASE_URL=postgresql://paper:paper@127.0.0.1:5432/paper
REDIS_URL=redis://127.0.0.1:6379

PAPER_API_BASE=http://127.0.0.1:8787
PAPER_INTERNAL_SECRET=paper-dev-internal
PAPER_APP_URL=http://localhost:3000
PAPER_ENQUEUE_BASE_URL=http://127.0.0.1:8790
PAPER_ENQUEUE_HTTP_PORT=8790

OPENROUTER_API_KEY=
# Without Resend, sign-in codes are printed in the Worker's terminal.
RESEND_API_KEY=
EMAIL_FROM=Paper <notifications@example.com>
```

`docker compose up -d` starts the matching Postgres and Redis. Restart `bun run dev` in `apps/workers` after editing `.env`, so `.dev.vars` is regenerated.

## Turning on Paper Cloud billing

In this order, so nobody loses AI in between:

1. Set `PAPER_BYOK_ENCRYPTION_KEY` on the Worker (see [Generating secrets](#generating-secrets)).
2. Set the four `STRIPE_*` variables on the web app and redeploy it. Stripe setup is in [`billing.md`](billing.md).
3. Add `PAPER_BILLING_REQUIRED = "true"` to the Worker's `[vars]` and run `bun run deploy` in `apps/workers`.

To turn it off again, remove `PAPER_BILLING_REQUIRED` and deploy the Worker.

## Listed elsewhere but not read

`R2_JURISDICTION`, `R2_PUBLIC_URL` and `DATABASE_ID` appear in `.env.example` and `turbo.json`, but no code reads them. They are notes for your own reference.
