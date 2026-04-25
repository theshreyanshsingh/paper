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
docker compose up -d postgres redis
bun run migrate:pg
bun dev
```

Run `bun run dev` in `apps/workers` for the edge API (D1 + R2 bindings), and the web app on port 3000 from the root `bun dev` (turbo) or `bun run dev --filter=@paper/web`. Apply D1 migrations from `apps/workers` as described in `docs/self-hosting.md`.

## Documentation

- `docs/self-hosting.md` — end-to-end self-host (Postgres, Redis, **NextAuth** / OAuth, Workers, D1)
- `docs/docker.md` — compose services
- `docs/extension.md` — build and **load the Chrome extension**
- `docs/openrouter.md` — OpenRouter API key + `HTTP-Referer` / `X-Title` headers
- `docs/api/streaming.md` — SSE and WebSocket
- `docs/rag/vectors.md` — retrieval and pgvector
- `docs/agents/meeting-copilot.md` — agent bootstrap and barge-in
- `docs/design/landing-paperclip-parity.md` — marketing checklist

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
