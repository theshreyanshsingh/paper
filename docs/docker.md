# Docker (compose)

`docker-compose.yml` at the repository root provides local **Postgres** and **Redis**, plus optional **Mailpit** and **Minio** profiles. Product app data is still **D1** and **R2** at runtime through the Worker; Postgres is used for web auth, pgvector embeddings, and LangGraph checkpoints.

| Service | Port | Notes |
| --- | --- | --- |
| postgres | 5432 | Web auth tables, pgvector embeddings, LangGraph checkpoints. |
| redis | 6379 | Queue consumers in `paper-jobs`. |
| mailpit | 8025 | Dev email UI (profile `dev-tools`). |
| minio | 9000 / 9001 | Optional S3-compatible local object storage (profile `s3`). |

`paper-jobs` and `paper-web` are behind compose **profiles** (`jobs`, `web`) to keep the default stack data-only for fast local iteration.

## Reset

```bash
docker compose down -v
```

## Troubleshooting

- **Port in use:** change host ports in `docker-compose.yml` and update `REDIS_URL` in `.env` if needed.
- **First migration exits with `Connection terminated unexpectedly`:** on a brand-new Postgres volume, Docker starts a temporary initialization server and then restarts into the real server. Prefer `docker compose up -d --wait postgres redis` before `bun run migrate:pg`; if your Compose version lacks `--wait`, check `docker compose ps` and wait until Postgres is healthy. The migration script also retries the initial connection.
- **Using cloud Redis instead of local Redis:** set `REDIS_URL` in the repo-root `.env` to your cloud Redis URL and skip the local Redis container if you want. This is for `apps/jobs`, which uses a normal Redis TCP connection. The Worker enqueue helper is different: it only uses `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` because Cloudflare Workers cannot use the current `ioredis` TCP path.
