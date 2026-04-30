/**
 * PM2 entry for `apps/jobs` on a VPS (EC2, etc.).
 *
 * Prerequisites:
 *   - `bun` on PATH for the user PM2 runs as
 *   - `apps/jobs/.env.production` with REDIS_URL, DATABASE_URL, OPENROUTER_API_KEY, etc.
 *   - Built bundle: `bunx turbo run build --filter=@paper/shared --filter=@paper/jobs`
 *
 * Enqueue HTTP sidecar port: set `PAPER_ENQUEUE_HTTP_PORT` in `.env.production` (e.g. 8790).
 * That is NOT a fixed repo default — whatever you set is the port Node listens on for `POST /enqueue`.
 *
 * Why not `env_file` in PM2? Older PM2 ignores it. Bun loads vars via `--env-file`.
 */
module.exports = {
  apps: [
    {
      name: 'paper-jobs',
      cwd: __dirname,
      script: 'bun',
      args: ['--env-file=apps/jobs/.env.production', 'apps/jobs/dist/main.js'],
      interpreter: 'none',
      instances: 1,
      autorestart: true,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
