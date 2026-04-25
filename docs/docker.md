# Docker (compose)

`docker-compose.yml` at the repository root provides optional local **Redis** and **Mailpit**; app data is **D1** and **R2** (see `apps/workers` and `wrangler`), not a local Postgres/Minio stack.

| Service  | Port | Notes                             |
| -------- | ---- | --------------------------------- |
| redis    | 6379 | queue consumers in `paper-jobs`  |
| mailpit  | 8025 | dev SMTP UI (profile `dev-tools`) |

`paper-jobs` and `paper-web` are behind compose **profiles** (`jobs`, `web`) to keep the default stack data-only for fast local iteration.

## Reset

```bash
docker compose down -v
```

## Troubleshooting

- **Port in use:** change host ports in `docker-compose.yml` and update `REDIS_URL` in `.env` if needed.
