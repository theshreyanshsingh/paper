# Configuration

Paper has four different kinds of configuration. Keep them separate:

- **Repo-root `.env`** — local development values loaded by `apps/web`, `apps/jobs`, and local `apps/workers` scripts.
- **`apps/workers/wrangler.toml`** — Cloudflare Worker manifest: entrypoint, D1 binding, R2 binding, and non-secret defaults.
- **Cloudflare account credentials** — credentials for the Wrangler CLI to create, migrate, and deploy Cloudflare resources. These are not application runtime variables.
- **Cloudflare Worker secrets** — production runtime secrets set with `wrangler secret put ...` or in the Cloudflare dashboard.

There should be no separate `apps/web/.env` for normal local development. The web scripts load the repo-root `.env`.

For step-by-step instructions to obtain each key, token, and provider credential, see [`credentials.md`](credentials.md). For a list of every variable with its default and example files for each deployment, see [`environment-variables.md`](environment-variables.md).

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

### Dashboard Ask Paper (`/api/agent/*`)

The **Ask Paper** chat uses authenticated Next.js routes that proxy to the Worker (**requires `PAPER_API_BASE`, `PAPER_INTERNAL_SECRET`**, session user, and **`OPENROUTER_API_KEY`** on the Worker):

| Route (examples) | Purpose |
| --- | --- |
| `POST /api/agent/message` | Create or reuse a thread and stream SSE from Worker `POST /v1/internal/agent/threads/:id/messages`. |
| `GET/POST /api/agent/threads`, `/api/agent/threads/:id`, `/api/agent/threads/:id/messages` | Thread list, rename, fetch transcript. |
| `POST /api/agent/attachments` | R2-backed file refs for multimodal turns. |
| `POST /api/agent/follow-up-suggestions` | LLM-authored follow-up questions (Worker `POST /v1/internal/agent/follow-up-suggestions`). Uses a small JSON completion (`OPENROUTER_TITLE_MODEL`, else `OPENROUTER_FOLLOWUPS_MODEL`, else `openai/gpt-4o-mini`). The UI renders **immediate heuristic** chips, then optionally **replaces** them when the LLM responds. |

**Deep research:** When the user enables it for a message, `clientContext.deepResearch` is sent; the agent may call **`paper_web_search`** if **`TAVILY_API_KEY`** is set on the Worker.

**Suggested follow-ups toggle** (workspace settings UI) persists per-device in `localStorage` until server-side preferences absorb it.

## Jobs

Used by `apps/jobs`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `REDIS_URL` | Yes | Normal Redis TCP URL for background consumers. This can point to local Docker Redis or your own cloud Redis. |
| `DATABASE_URL` | Required for embeddings/agent checkpoints | Postgres with pgvector and LangGraph checkpoint tables. |
| `PAPER_API_BASE` | Required for STT/email callbacks | Worker API URL. |
| `PAPER_INTERNAL_SECRET` | Required for STT/email callbacks | Shared secret used by jobs when calling Worker internal routes. Must match the Worker runtime value. |
| `OPENROUTER_API_KEY` | Required for STT + embeddings | Jobs: transcription via `chat/completions` + `video_url` (WebM data URL) and embeddings. If absent, those steps fail or skip. Workspaces with their own OpenRouter key (see [Bring your own OpenRouter key](#bring-your-own-openrouter-key)) use that key instead; jobs fetch it from the Worker. |
| `OPENROUTER_BASE_URL` | Optional | Defaults to `https://openrouter.ai/api/v1`. |
| `OPENROUTER_EMBEDDING_MODEL` | Optional | Defaults to `openai/text-embedding-3-small`. |
| `OPENROUTER_HTTP_REFERER`, `OPENROUTER_APP_URL`, `PAPER_APP_URL`, `NEXT_PUBLIC_APP_URL` | Optional | OpenRouter attribution URL, first non-empty value wins. |
| `OPENROUTER_X_TITLE` | Optional | OpenRouter attribution title. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Production email | Transcript-ready emails and the [weekly digest](#weekly-digest). |
| `PAPER_ENQUEUE_HTTP_PORT` | Optional but required for Worker→Redis enqueue | Starts `POST /enqueue` in jobs; pair with `PAPER_ENQUEUE_BASE_URL` in Worker env. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Required in jobs for STT | Same as Worker S3 path: jobs read `part-*.webm` from R2 for transcription. |
| `OPENROUTER_STT_MODEL` | Optional | STT default: `google/gemini-3.1-flash-lite` (must accept video input for `data:video/webm` URLs where used). |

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
| `PAPER_ENQUEUE_BASE_URL` | Required for finalize/queue routes that LPUSH | HTTP base of the jobs enqueue sidecar (e.g. `http://127.0.0.1:8790`). The Worker `fetch`es `POST /enqueue`; jobs use `REDIS_URL` + `ioredis` to `LPUSH`. Cloudflare Workers cannot open raw Redis TCP, so this bridges to the same Redis as `apps/jobs`. |
| `OPENROUTER_API_KEY` | Yes for `/v1/internal/agent/*` (dashboard chat) | Platform OpenRouter key for the agent loop, follow-ups, titles and translation (workspaces with their own key use that instead). In local dev, put it in the repo-root `.env`; `scripts/run-worker-with-root-env.mjs` copies it into `apps/workers/.dev.vars`. In production use `wrangler secret put OPENROUTER_API_KEY`. |
| `PAPER_BYOK_ENCRYPTION_KEY` | Optional (required for bring-your-own OpenRouter keys) | Base64 of exactly 32 random bytes (`openssl rand -base64 32`). Encrypts workspace OpenRouter keys at rest (AES-256-GCM). Unset: **Settings → AI settings** shows the feature as unavailable and no key can be saved. Keep it stable: if it changes or is lost, saved workspace keys can no longer be decrypted and that workspace's AI work fails (it never falls back to `OPENROUTER_API_KEY`) until an owner or admin removes and re-adds the key. Production: `wrangler secret put PAPER_BYOK_ENCRYPTION_KEY`. |
| `OPENROUTER_HTTP_REFERER`, `OPENROUTER_X_TITLE` | Recommended | OpenRouter attribution headers on every Worker OpenRouter call (`HTTP-Referer`, `X-Title`). Synced from repo-root `.env` into `.dev.vars` for local dev; for deploy, set them in the Worker's environment with `wrangler secret put` (not in `wrangler.toml`). |
| `OPENROUTER_CHAT_MODEL` | Optional | Fallback when the user has not saved a choice in **Settings → AI settings → Dashboard chat model** (must be an allowlisted id). Deployed default is `moonshotai/kimi-k2.6` in `wrangler.toml` `[vars]`. |
| `TAVILY_API_KEY` | Optional | Tavily Search API key for dashboard agent **`paper_web_search`** (live web lookups). Omit locally if you don’t enable web search; the tool replies with “not configured” instead of failing the turn. |
| `OPENROUTER_TITLE_MODEL` | Optional | Cheaper OpenRouter model id for **agent thread titles** (derived from first user message). Defaults to **`openai/gpt-4o-mini`**. Same model is preferred for **follow-up suggestions** unless `OPENROUTER_FOLLOWUPS_MODEL` is set. |
| `OPENROUTER_FOLLOWUPS_MODEL` | Optional | Model id for **`/v1/internal/agent/follow-up-suggestions`** JSON output. Defaults to **`OPENROUTER_TITLE_MODEL`**, then **`openai/gpt-4o-mini`**. |

Agent persistence (threads, streamed events, attachments metadata) lives in **D1**; apply migrations under `apps/workers/migrations` (includes `agent_threads` and related tables).

Local Worker dev gets these values from the repo-root `.env` because `apps/workers/package.json` runs through `scripts/run-worker-with-root-env.mjs`.

Secrets such as `OPENROUTER_API_KEY` are written to `apps/workers/.dev.vars` **whenever Wrangler runs via that script** (including `wrangler deploy --dry-run`). Restart `bun run dev:workers` after editing `.env` so `.dev.vars` is regenerated.

**Note:** Values already present in the shell environment **before** Node loads are not overwritten by `.env` (same rule as typical dotenv tooling). Avoid exporting `OPENROUTER_API_KEY=` empty in your shell while debugging locally.

**Default: `bun run dev:workers`**

The Worker runs **locally** (Miniflare). **D1** defaults to **`remote = false`** in `wrangler.toml`, so the dev database lives under `apps/workers/.wrangler/state` — **not** the same file as production. That avoids Wrangler’s **remote proxy** to D1, which calls `/workers/subdomain/edge-preview` and often errors (“Failed to start the remote proxy session”) unless your API token and account can create that session.

- To **migrate production D1** from your machine, run `cd apps/workers && npx wrangler d1 migrations apply DB --remote`, or set **`PAPER_D1_MIGRATIONS_TARGET=remote`** in root `.env` so the pre-dev hook applies to remote (default is `local`).

- To try **live D1 during `wrangler dev`**, set **`remote = true`** on `[[d1_databases]]` (you need a working edge-preview / remote binding session; use `wrangler login` and a token with Workers + D1 access).

**R2:** the Miniflare binding is still “local”; for **real** objects in the `paper` bucket, set **`PAPER_R2_USE_S3_API=1`** and R2 API credentials in the repo-root `.env` (synced to `.dev.vars`). `deploy` uses the real R2 binding.

**`dev:workers:local`:** `wrangler dev --local` (fully local stack).

**`dev:workers:remote`:** `wrangler dev` with [`apps/workers/wrangler.contrib.toml`](apps/workers/wrangler.contrib.toml) — **no** `papi.nearzero.dev` custom route, so you do **not** need the `nearzero.dev` zone on your Cloudflare account. The dev server uses a **`*.workers.dev`** URL (printed in the terminal). Point local clients (e.g. extension API base) at that URL if you test against this Worker.

**`dev:workers:edge`:** `wrangler dev --remote` (Worker runs in Cloudflare’s edge preview with production-style routing). Requires your Wrangler login to **control the zone** referenced in [`wrangler.toml`](apps/workers/wrangler.toml) `[[routes]]` (e.g. `nearzero.dev`). If you see “Could not find zone for `nearzero.dev`”, use `dev:workers:remote` instead or log in with an account that has that zone.

**Inspect purely local R2 (when using `dev:workers:local`)**: data under `apps/workers/.wrangler/state/`, or Wrangler R2 object commands with `--local`.

Production Worker secrets should be set outside `wrangler.toml`:

```bash
cd apps/workers
bunx wrangler secret put PAPER_INTERNAL_SECRET
bunx wrangler secret put PAPER_EXTENSION_JWT_SECRET
# Agent dashboard chat (`/v1/internal/agent`): OpenRouter billing key — same jobs key is fine locally.
bunx wrangler secret put OPENROUTER_API_KEY
# Optional: bring-your-own OpenRouter keys per workspace (value: `openssl rand -base64 32`)
# bunx wrangler secret put PAPER_BYOK_ENCRYPTION_KEY
# Optional: Tavily (`paper_web_search` web lookup in dashboard agent)
# bunx wrangler secret put TAVILY_API_KEY
# Optional: Google Calendar (see "Google Calendar" below; needs PAPER_BYOK_ENCRYPTION_KEY too)
# bunx wrangler secret put GOOGLE_CALENDAR_CLIENT_SECRET
# If jobs enqueue is on a public URL in production (required for a deployed Worker):
# bunx wrangler secret put PAPER_ENQUEUE_BASE_URL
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

## Redis and enqueue

- **`REDIS_URL`** is used only by **Node** (`apps/jobs`) with a normal TCP connection (`ioredis`).
- The **Worker** cannot use `REDIS_URL` (no raw TCP in Workers). It sends **`POST` JSON to `PAPER_ENQUEUE_BASE_URL/enqueue`**, and the **jobs** process (when started with `PAPER_ENQUEUE_HTTP_PORT`) performs **`LPUSH`** to the **same** Redis. No Upstash: one Redis, one `REDIS_URL` for jobs, one HTTP base URL for the Worker to reach the sidecar.

## Weekly digest

Every Saturday at 18:00 in each user's own timezone, Paper emails a recap of the meetings they recorded that week. There are **no new environment variables or secrets**: it runs on what the Worker, jobs and web already use.

**What it needs**

| Where | Variables | Why |
| --- | --- | --- |
| Worker | `PAPER_APP_URL`, `PAPER_INTERNAL_SECRET`, `PAPER_ENQUEUE_BASE_URL` | Meeting / settings / unsubscribe links point at `PAPER_APP_URL`; the unsubscribe token is an HMAC-SHA256 keyed by `PAPER_INTERNAL_SECRET`; batches are enqueued through the jobs sidecar. |
| Jobs | `PAPER_API_BASE`, `PAPER_INTERNAL_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `REDIS_URL` | Claims and completes sends through the Worker, sends through Resend. Without `RESEND_API_KEY` the week is marked `skipped` (nothing is retried). |
| Jobs (optional) | `OPENROUTER_API_KEY`, `OPENROUTER_SUMMARY_MODEL` → `OPENROUTER_TITLE_MODEL` → `openai/gpt-4o-mini` | The "Week in review" section: one call per user per week, same key and model settings as meeting summaries. Without a key, or if the call fails, the email goes out without that section. |
| Web | `PAPER_API_BASE`, `PAPER_INTERNAL_SECRET` | Timezone capture, the settings toggle and the public unsubscribe endpoint call the Worker. |

Turn **off open and click tracking** for the sending domain in Resend: the digest has no tracking pixel and its links should stay as written.

**Schedule and window.** The existing `*/10 * * * *` cron (`scheduled()` in `apps/workers/src/index.ts`) runs `runWeeklyDigestTick`. A user is due when their local time is Saturday 18:00–18:59, so each user gets up to six chances in that hour (the first tick usually wins). The digest covers recordings where the user is the owner (`recordings.user_id`) and is still a member of the recording's workspace, `status = 'ready'`, and the recording time `COALESCE(started_at, created_at)` falls in the half-open interval **[previous Saturday 18:00, this Saturday 18:00)** in the user's timezone. Both ends are computed in local wall time, so the window is 167 or 169 hours long across a DST change and consecutive weeks never overlap or leave a gap. The week is identified by the local date of that Saturday (`week_key`, e.g. `2026-12-19`). If the user changed timezone since the last digest, the window starts where the last sent one ended: later after a move east, so no meeting is listed twice, or earlier after a move west (when that digest was last week's), so none is skipped. The math lives in `packages/shared/src/digest/weekly-digest-schedule.ts`.

**Timezone.** `user_preferences.timezone` holds an IANA name, captured from the browser (`Intl.DateTimeFormat().resolvedOptions().timeZone`) on dashboard load when it differs from the last value that browser saved (and at most daily otherwise). The web route and the Worker both validate it with `Intl` and store the canonical name. Users with no stored value get UTC.

**Sending and idempotency.**

1. The tick inserts one `weekly_digest_sends` row per (user, week) (primary key, `INSERT … ON CONFLICT DO NOTHING`) for due users who have at least one meeting to list and have not opted out; up to 1,000 new users per tick, with a separate budget of 500 re-enqueued rows (step 5) so a backlog never starves new claims. Users with no meetings get no row and no email.
2. It enqueues `weekly.digest.batch` events (200 recipients each) to `paper:queue:email`; jobs fans them out as one `weekly.digest.requested` per user.
3. Jobs calls `POST /v1/internal/weekly-digest/claim`, which takes a 15-minute lease on the row (`queued` → `sending`) and returns the week's meetings and stored summaries. The first claim fixes which recordings the digest covers (`weekly_digest_sends.meeting_ids`), so a retry lists the same ones. A second job for the same row gets `busy` (deferred) and a finished row gets `done`, so only one job ever sends.
4. Jobs builds the email from the stored summaries (meeting gist, "Action items" and "Key decisions" sections), adds the AI week in review (one call, on the key of the workspace holding most of the summarized meetings, with only that workspace's meetings), sends it through Resend with `Idempotency-Key: weekly-digest-<user>-<week>`, and reports `sent` / `failed` / `released` to `/v1/internal/weekly-digest/complete`. The rendered email is cached in Redis for two days, so a retry sends the identical message and does not call the model again.
5. Rows that stall (enqueue failed, jobs down, job lost) are re-enqueued by later ticks after an hour, at most three times, and marked `failed` 24 hours after the claim.

If no tick runs during a user's 18:00 hour (Worker or cron outage), that week's digest is not sent. A recording still processing at send time is listed the next week instead: once a user has had a digest, the next one also reaches back one week for ready recordings that no earlier digest covered.

**Opt-out.** `user_preferences.weekly_digest_enabled` (default on) is toggled in **Settings → Notifications**. Every digest carries a signed link `PAPER_APP_URL/unsubscribe/weekly-digest?u=<user>&t=<token>` (a confirmation page; a GET changes nothing because mail scanners prefetch links) plus `List-Unsubscribe: <PAPER_APP_URL/api/email/unsubscribe/weekly-digest?u=…&t=…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, so mail clients can unsubscribe with one POST. Neither needs a login. Rotating `PAPER_INTERNAL_SECRET` invalidates links in emails already sent; the settings toggle still works.

## Matching Rules

These pairs must match exactly:

- `PAPER_INTERNAL_SECRET` in web/jobs callers and Worker runtime.
- `PAPER_EXTENSION_JWT_SECRET` in web and Worker runtime.
- `GOOGLE_CALENDAR_CLIENT_ID` in web and Worker runtime (when Google Calendar is on).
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

## Bring your own OpenRouter key

Workspace owners and admins can save their own OpenRouter key in **Settings → AI settings**. Every AI call for that workspace's data then uses it instead of the platform `OPENROUTER_API_KEY`: speech-to-text, recording titles and summaries, translation, embeddings (search), Ask Paper and its follow-up suggestions and thread titles.

- **Storage:** D1 table `workspace_ai_keys` (migration `0030_workspace_ai_keys.sql`), encrypted with `PAPER_BYOK_ENCRYPTION_KEY` (AES-256-GCM, bound to the workspace id). The API only ever returns whether a key is set, its last 4 characters and when it was added and verified.
- **Validation:** keys are checked against `GET https://openrouter.ai/api/v1/key` before they are saved.
- **Jobs:** `apps/jobs` asks the Worker for a workspace's key (`POST /v1/internal/workspace/ai-key/resolve`, `X-Paper-Internal`) and caches it for up to 60 seconds. When a key is saved or removed, the Worker calls the jobs enqueue sidecar (`POST {PAPER_ENQUEUE_BASE_URL}/byok/invalidate`), which bumps a Redis epoch so every jobs process drops its cached copy at once.
- **No fallback:** a workspace with its own key never runs on the platform key. If OpenRouter rejects the key (HTTP 401/402/403), the work stops without retries and the user sees "Your OpenRouter key was rejected or is out of credits" (on the recording, in Ask Paper, or on translate). Other errors keep the normal retry and backoff behaviour.
- **Paper Cloud (`PAPER_BILLING_REQUIRED` on):** the key is required. A workspace without one cannot record or upload, and its AI work fails with `openrouter_key_required` instead of using the platform key. See [`billing.md`](billing.md).
- **Self-hosting without it:** leave `PAPER_BYOK_ENCRYPTION_KEY` unset; everything keeps using `OPENROUTER_API_KEY`.

## Google Calendar

Each person can connect their own Google Calendar in **Settings → Integrations**. When they start a recording during a meeting that's on that calendar, the recording is named after the event (unless they typed a title) and shows the event's attendee list. The list is display only: attendees are never invited, given access or emailed.

### Setup

1. In [Google Cloud Console](https://console.cloud.google.com/), pick a project. It can be the one that holds the sign-in client (`AUTH_GOOGLE_ID`).
2. **APIs & Services → Library:** enable the **Google Calendar API**.
3. **Google Auth Platform → Data access** (older consoles: **OAuth consent screen → Scopes**): add `https://www.googleapis.com/auth/calendar.events.readonly`. Paper also asks for `openid` and `email`, to show which account is connected.
4. **Google Auth Platform → Clients** (or **Credentials**): use a **Web application** OAuth client. You can reuse the sign-in client or create a new one. Under **Authorized redirect URIs** add `{AUTH_URL}/api/integrations/google-calendar/callback`, for example `https://paper.example.com/api/integrations/google-calendar/callback` and `http://localhost:3000/api/integrations/google-calendar/callback` for local development.
5. Set the values:
   - Web app: `GOOGLE_CALENDAR_CLIENT_ID`.
   - Worker: `GOOGLE_CALENDAR_CLIENT_ID` (a var) and `GOOGLE_CALENDAR_CLIENT_SECRET` (`bunx wrangler secret put GOOGLE_CALENDAR_CLIENT_SECRET`).
   - Worker: `PAPER_BYOK_ENCRYPTION_KEY`, if it isn't set already. Refresh tokens are encrypted with it.
   - Locally, put all three in the repo-root `.env`; `bun run dev` passes them to the Worker.
6. Apply the D1 migration `0034_google_calendar.sql`.

`calendar.events.readonly` is a sensitive scope. While the consent screen is in **Testing**, only the test users you list can connect, and their access expires after 7 days. Before more than 100 people can use it, Google has to verify the app (publish the consent screen, then submit it for verification with a privacy policy link and a short video of the flow).

Without the client id, the client secret or `PAPER_BYOK_ENCRYPTION_KEY`, the card says Google Calendar isn't set up on this server, and recordings start as before.

### How it works

- **Connect:** `GET /api/integrations/google-calendar/connect` sends the browser to Google with a signed `state` (bound to the signed-in user, expires after 10 minutes) and a PKCE challenge. The nonce and PKCE verifier sit in an httpOnly cookie. The callback checks the state, the cookie and the session, then hands the code to the Worker (`POST /v1/internal/google-calendar/connect`). The Worker exchanges it (the client secret never leaves the Worker) and stores the refresh token in `google_calendar_connections`: one row per user, AES-256-GCM, bound to the user id.
- **Disconnect:** the Worker revokes the token at `https://oauth2.googleapis.com/revoke` and deletes the row.
- **Reconnect:** when Google rejects the refresh token (`invalid_grant`: access removed, password changed, testing-mode expiry), the connection is marked and the card asks the person to reconnect. Recordings start as usual in the meantime.
- **Matching:** after the recording row is created, in the background (`waitUntil`), the Worker gets a fresh access token and lists events on the primary calendar from an hour before to an hour after. Cancelled events, all-day events and events the person declined are ignored. In order:
  1. **Google Meet:** an event with the same meeting code.
  2. **Zoom:** an event with the same meeting number (`/j/<digits>` or `/wc/<digits>/` in the location, description or conference entry points).
  3. **Microsoft Teams:** the one in-progress event with a Teams link.
  4. **Anything else:** the one in-progress event with any video link.

  "In progress" means from 10 minutes before the start until the end. If two events share the meeting code, the in-progress one wins. Otherwise, if there are no candidates or more than one, nothing happens.
- **What's stored:** `recording_calendar_events` holds the event id, its title and up to 100 attendees (name, email, response status, organizer). Meeting rooms and other resources are skipped.
- **Title:** the event title fills the recording's title only when it's empty. A typed title, at start or later, is never replaced, and the AI title only fills a title that is still empty.
- **Who sees it:** the person who recorded and members of the recording's workspace who can open it. Share links outside the workspace don't show it.
