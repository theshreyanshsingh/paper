<div align="center">

# Paper

**Be in the meeting. Paper takes the notes.**

Paper records Google Meet, Microsoft Teams, and Zoom calls from your Chrome tab. When the call ends, you get the recording, a full transcript, and a summary with the action items and key decisions. No bot joins your call.

[Website](https://paper.nearzero.dev) · [Pricing](https://paper.nearzero.dev/pricing) · [Chrome extension](https://chromewebstore.google.com/detail/paper/dgdceeledcbapfbkedodikhdbnbepkik) · [Self-hosting guide](docs/self-hosting.md)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-black)](LICENSE)

<img src="docs/images/readme-hero.png" alt="Paper recording a Google Meet call from the Chrome tab, and the meeting notes it writes after the call" width="900" />

</div>

## What Paper does

- **Records from your own Chrome tab.** Google Meet, Microsoft Teams, and Zoom on the web. Nobody new joins the call.
- **Doesn't lose the recording.** It is saved on your computer as you record, and the upload resumes after a crash or a dropped connection.
- **Writes the notes.** A full transcript and a summary with a general summary, main topics, action items, and key decisions. Translate the summary and transcript into other languages.
- **Answers questions.** Ask Paper about any call, from the meeting itself or from your workspace.
- **Works for teams.** Shared workspaces, and sharing a meeting summary with attendees by email.
- **Sends a weekly recap.** Every Saturday evening, an email with your week's meetings, open action items, and decisions.

## Paper Cloud or self-hosted

Paper is open source. Every feature is in this repository.

| | Self-hosted | Paper Cloud |
| --- | --- | --- |
| Price | Free | $12 per workspace a month, or $120 a year |
| Features | All of them | All of them |
| AI | Your OpenRouter key | Your OpenRouter key, set in workspace settings |
| Hosting and updates | You run them | We run them |

On Paper Cloud you pay OpenRouter directly for the AI you use, and Paper adds nothing on top. See [pricing](https://paper.nearzero.dev/pricing).

## How it is built

A Bun + Turbo monorepo. App data flows through a Cloudflare Worker (**D1**, **R2**); web auth and embeddings use **Postgres + pgvector**; background work (transcription, summaries, email) runs in a jobs service on **Redis** queues. AI calls go through [OpenRouter](https://openrouter.ai), email through [Resend](https://resend.com), and optional billing through [Stripe](https://stripe.com).

**Package manager:** [Bun](https://bun.sh) 1.3+ (`bun install`, `bun run build`). Lockfile: `bun.lock`.

## Repository layout

- `apps/web` — Next.js marketing site + app (`/login`, `/dashboard`, `/w/[workspaceId]`). Production hosting is commonly **Vercel** (see [Deployment](#deployment)).
- `apps/workers` — Cloudflare Workers API (Hono), SSE transcripts, internal routes. Deploy with **Wrangler**.
- `apps/jobs` — Redis-backed consumers (STT, embeddings, email, LangGraph). Often run as a **long-lived Docker** or VM process next to Postgres/Redis.
- `apps/extension` — Chrome MV3 (Meet, Teams, Zoom web). Ship unpacked or zip **`apps/extension/dist`**. From **`apps/extension`**, **`bun run dev`** runs **`scripts/watch-all.mjs`** (initial build + parallel **`vite build --watch`** for main and inpage). Production bundles use HTTPS defaults from **`@paper/shared`** and drop stale **`localhost` / `127.0.0.1`** app/API overrides left in **`chrome.storage.local`** so browser login targets production; watch mode opts into keeping loopback overrides via **`VITE_ALLOW_LOOPBACK_APP_STORAGE`**. More: [`docs/extension.md`](docs/extension.md).
- `packages/shared` — Shared types and contracts (Zod).
- `apps/workers/migrations` — D1 SQL; apply with `wrangler d1 migrations apply`.
- `migrations/postgres` — Web auth tables, pgvector, LangGraph checkpoints; run `bun run migrate:pg` with `DATABASE_URL`.
- `docker-compose.yml` — Local **Postgres**, **Redis**, optional **Mailpit** / **Minio**, and optional **`paper-jobs`** / **`paper-web`** images (`docker/`).

## Quickstart

```bash
cp .env.example .env
bun install
docker compose up -d --wait postgres redis
bun run migrate:pg
bun dev
```

If your Docker Compose version does not support `--wait`, run `docker compose up -d postgres redis`, wait until `docker compose ps` shows Postgres as healthy, then run `bun run migrate:pg`. The migration script retries while Postgres finishes first-time initialization.

Local configuration:

- Repo-root `.env` is the usual source of truth for `apps/web`, `apps/jobs`, and local Worker helper scripts.
- `apps/workers/wrangler.toml` holds Cloudflare bindings and non-secret defaults.
- Deployed Worker secrets (`PAPER_INTERNAL_SECRET`, `PAPER_EXTENSION_JWT_SECRET`, etc.) are set with `wrangler secret put …`.

`bun dev` runs the monorepo via Turbo. Run apps individually when needed: `bun run dev --filter=@paper/web`, `bun run dev --filter=@paper/jobs`, `cd apps/workers && bun run dev`. See `docs/self-hosting.md` for D1 migrations and Worker setup.

**Chrome extension:** ship/load **`apps/extension/dist`** after **`bun run build --filter=@paper/extension`** (or a full monorepo **`bun run build`**). See [`docs/extension.md`](docs/extension.md) for install steps, permissions, and how the web app bridges auth into the extension.

**Recording pipeline:** Workers ingest uploads to **R2** and **D1**; **`apps/jobs`** consumers run transcription (part-level processing and provider hooks) and related queues. Schema additions live under **`apps/workers/migrations/`** — apply remote D1 migrations when deploying. Overview: [`docs/extension-backend-map.md`](docs/extension-backend-map.md).

## Deployment

The **Next.js app** (`apps/web`) and the **Cloudflare Worker** (`apps/workers`) are separate processes: the browser hits the web origin, and server routes proxy to the Worker using **`PAPER_API_BASE`** (see [`docs/configuration.md`](docs/configuration.md)). The Worker does not embed the Next.js server.

| Surface | Typical host | Notes |
| --- | --- | --- |
| **Web** (`apps/web`) | **Vercel** (recommended) or **Docker / EC2** | Same repo; production URL drives **`AUTH_URL`** / **`NEXT_PUBLIC_APP_URL`**. Set **`PAPER_API_BASE`** to your deployed Worker URL (`https://…workers.dev` or custom domain). |
| **Workers** (`apps/workers`) | **Cloudflare Workers** | D1 + R2 bindings in `wrangler.toml`; secrets via **`wrangler secret put`**; deploy with **`bun run deploy`** from `apps/workers`. |
| **Jobs** (`apps/jobs`) | **EC2**, Fly, Railway, etc. | Needs **`DATABASE_URL`**, **`REDIS_URL`**, Worker URL + secrets where jobs call the edge API. |
| **Extension** (`apps/extension`) | Direct download / sideload | Build ZIP from `apps/extension/dist`; host on GitHub Releases, S3, or your marketing site — see [`docs/extension.md`](docs/extension.md). |

**Docker:** `docker/jobs.Dockerfile` and `docker/web.Dockerfile` build runnable images for jobs and standalone Next.js (`output: 'standalone'`). Compose profiles `jobs` and `web` — see `docker-compose.yml`.

**GitHub Actions (manual):** `.github/workflows/deploy-workers.yml`, `.github/workflows/deploy-vercel.yml`, `.github/workflows/extension-artifact.yml`.

### Production checklist (step by step)

Do these in order the first time you go live.

1. **Postgres** — Provision a database (RDS, Neon, same EC2 as jobs, etc.). Set **`DATABASE_URL`**. From repo root run **`bun run migrate:pg`** against production so auth + pgvector tables exist (`migrations/postgres/`).

2. **Redis** — Provision Redis (ElastiCache, Upstash, or Redis on EC2). Set **`REDIS_URL`** for **`apps/jobs`**.

3. **Cloudflare D1 & R2** — In the Cloudflare dashboard, create a **D1** database and an **R2** bucket. Copy D1 **`database_id`** into **`apps/workers/wrangler.toml`**. Align **`bucket_name`** with your R2 bucket. Install Wrangler locally: **`cd apps/workers && bunx wrangler login`**.

4. **Apply D1 migrations (remote)** — From **`apps/workers`**: **`bunx wrangler d1 migrations apply DB --remote`** so schema matches `apps/workers/migrations/` (including agent threads / branch roots).

5. **Worker secrets** — Still under **`apps/workers`**, set production secrets (non-exhaustive; see **`docs/configuration.md`**):  
   **`wrangler secret put PAPER_INTERNAL_SECRET`**, **`PAPER_EXTENSION_JWT_SECRET`**, **`OPENROUTER_API_KEY`**, mail/auth-related vars your routes need, etc.

6. **Worker vars** — In **`wrangler.toml`** **`[vars]`** or dashboard, set **`PAPER_APP_URL`** (and related) to your **real web origin** (`https://app.example.com`). Deploy: **`bun run deploy`** (from **`apps/workers`**) or trigger **deploy-workers** workflow with **`CLOUDFLARE_API_TOKEN`**.

7. **Web app** — **Vercel:** New project → import repo → **Root Directory `apps/web`** → Environment variables: **`docs/environment-variables.md`** (every variable, with example files). Critical: **`AUTH_URL`**, **`NEXT_PUBLIC_APP_URL`**, **`DATABASE_URL`**, **`AUTH_SECRET`**, **`PAPER_API_BASE`** = Worker HTTPS URL, **`PAPER_INTERNAL_SECRET`** = same value as Worker. **EC2 / Docker:** Build **`docker/web.Dockerfile`** or run **`next build` / `next start`** with the same env vars.

8. **Jobs on EC2** — Run **`apps/jobs`** with **`DATABASE_URL`**, **`REDIS_URL`**, **`PAPER_API_BASE`**, **`PAPER_INTERNAL_SECRET`**, **`OPENROUTER_API_KEY`**, etc. Use **`docker/jobs.Dockerfile`** or **`bun run start`** (see **`apps/jobs/package.json`**). Point any callback URLs in docs to your Worker + web origins.

9. **Extension ZIP** — **`bun install && bun run build --filter=@paper/extension`**. Zip **`apps/extension/dist`** and publish a download link (release asset or static file). Users load **unpacked** or install from your hosted ZIP.

10. **Smoke test** — Sign in on the web app, open a workspace, run a flow that hits the Worker (e.g. Ask Paper / recordings), and confirm jobs process a queue item if you use STT/embeddings.

For deeper detail (OAuth redirect URLs, R2 S3 keys, mail), use **[`docs/self-hosting.md`](docs/self-hosting.md)** and **[`docs/configuration.md`](docs/configuration.md)**.

## Documentation

- `docs/self-hosting.md` — End-to-end self-host (Postgres, Redis, NextAuth / OAuth, Workers, D1).
- `docs/configuration.md` — `.env`, `wrangler.toml`, Cloudflare credentials, per-service ownership.
- `docs/credentials.md` — How to obtain keys and secrets.
- `docs/docker.md` — Compose services and profiles.
- `docs/extension.md` — Build and load the Chrome extension.
- `docs/openrouter.md` — OpenRouter API key and headers.
- `docs/billing.md` — Paper Cloud billing with Stripe (optional; self-hosted installs leave it off).
- `docs/api/streaming.md` — SSE and WebSocket.
- `docs/rag/vectors.md` — Retrieval and pgvector.
- `docs/agents/meeting-copilot.md` — Agent bootstrap and barge-in.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

Paper is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You can use, change, and self-host it freely. If you run a modified version of Paper for other people over a network, you must make your source code available to them under the same license. See [NOTICE](NOTICE) for details, including the earlier Apache-2.0 releases.
