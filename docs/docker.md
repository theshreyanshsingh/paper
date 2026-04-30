# Docker (compose)

`docker-compose.yml` at the repository root provides local **Postgres** and **Redis**, plus optional **Mailpit** and **Minio** profiles. Product app data is still **D1** and **R2** at runtime through the Worker; Postgres is used for web auth, pgvector embeddings, and LangGraph checkpoints.

| Service | Port | Notes |
| --- | --- | --- |
| postgres | 5432 | Web auth tables, pgvector embeddings, LangGraph checkpoints. |
| redis | 6379 | Queue consumers in `paper-jobs`. |
| mailpit | 8025 | Dev email UI (profile `dev-tools`). |
| minio | 9000 / 9001 | Optional S3-compatible local object storage (profile `s3`). |

`paper-jobs` and `paper-web` are behind compose **profiles** (`jobs`, `web`) to keep the default stack data-only for fast local iteration.

**`paper-web`:** the image runs Next.js `standalone` output. At runtime pass the same variables you would use on Vercel or Node (`DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`, `NEXT_PUBLIC_APP_URL`, Worker/API URLs and secrets—see `.env.example` and `docs/configuration.md`). Compose does not inject `.env` automatically for `paper-web`; use `-e`, `--env-file`, or your orchestrator’s secret store.

## Reset

```bash
docker compose down -v
```

## Troubleshooting

- **Port in use:** change host ports in `docker-compose.yml` and update `REDIS_URL` in `.env` if needed.
- **First migration exits with `Connection terminated unexpectedly`:** on a brand-new Postgres volume, Docker starts a temporary initialization server and then restarts into the real server. Prefer `docker compose up -d --wait postgres redis` before `bun run migrate:pg`; if your Compose version lacks `--wait`, check `docker compose ps` and wait until Postgres is healthy. The migration script also retries the initial connection.
- **Using cloud Redis instead of local Redis:** set `REDIS_URL` in the repo-root `.env` to your cloud Redis URL and skip the local Redis container if you want. `apps/jobs` uses TCP. The Worker enqueues by HTTP (`PAPER_ENQUEUE_BASE_URL` → jobs `PAPER_ENQUEUE_HTTP_PORT` → same Redis).
