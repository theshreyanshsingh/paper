# Paper

**Paper** is an open source (Apache-2.0) monorepo for a meeting copilot: browser capture, transcripts, D1 for app data, Postgres+pgvector for embeddings, R2 for media, and a workspace-scoped agent.

**Package manager:** [Bun](https://bun.sh) 1.3+ (`bun install`, `bun run build`). Lockfile: `bun.lock`.

## Repository layout

- `apps/web` — Next.js marketing site, **NextAuth (Auth.js v5)** sign-in at `/login` (email one-time code + optional Google / GitHub OAuth), and app routes under `/w/[workspaceId]` (server-side session required)
- `apps/workers` — Cloudflare Workers API (Hono) + SSE transcript stream
- `apps/jobs` — Redis/queue consumers, Resend, OpenRouter embeddings, LangGraph
- `apps/extension` — Chrome MV3 (Meet, Teams, Zoom web adapters)
- `packages/shared` — Zod types and shared contracts
- `apps/workers/migrations` — D1 SQL (no ORM); apply with `wrangler d1 migrations apply`
- `migrations/postgres` — pgvector, LangGraph checkpoints, and **web auth** tables (`web_users`, `web_otp_challenges`); `bun run migrate:pg` with `DATABASE_URL`
- `docker-compose.yml` — Postgres, Redis, optional Mailpit / Minio / jobs+web profiles

## Quickstart

```bash
cp .env.example .env
bun install
docker compose up -d --wait postgres redis
bun run migrate:pg
bun dev
```

If your Docker Compose version does not support `--wait`, run `docker compose up -d postgres redis`, wait until `docker compose ps` shows Postgres as healthy, then run `bun run migrate:pg`. The migration script also retries while Postgres is still finishing first-time initialization.

Local config is split intentionally:

- Repo-root `.env` is the local source of truth for `apps/web`, `apps/jobs`, and local Worker dev scripts.
- `apps/workers/wrangler.toml` defines Cloudflare bindings and non-secret defaults, not local secrets.
- Deployed Worker secrets such as `PAPER_INTERNAL_SECRET` and `PAPER_EXTENSION_JWT_SECRET` must be set with `wrangler secret put ...`.

`bun dev` runs the monorepo dev tasks through Turbo. You can also run apps individually: `bun run dev --filter=@paper/web` for the web app, `bun run dev --filter=@paper/jobs` for queue consumers, and `cd apps/workers && bun run dev` for the Worker API with D1/R2 bindings. Apply D1 migrations from `apps/workers` as described in `docs/self-hosting.md`.

## Documentation

- `docs/self-hosting.md` — end-to-end self-host (Postgres, Redis, **NextAuth** / OAuth, Workers, D1)
- `docs/configuration.md` — `.env`, `wrangler.toml`, Cloudflare credentials, and per-service variable ownership
- `docs/credentials.md` — step-by-step guide to obtain every required key/secret
- `docs/docker.md` — compose services
- `docs/extension.md` — build and **load the Chrome extension**
- `docs/openrouter.md` — OpenRouter API key + `HTTP-Referer` / `X-Title` headers
- `docs/api/streaming.md` — SSE and WebSocket
- `docs/rag/vectors.md` — retrieval and pgvector
- `docs/agents/meeting-copilot.md` — agent bootstrap and barge-in
- `docs/design/landing-paperclip-parity.md` — marketing checklist

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
