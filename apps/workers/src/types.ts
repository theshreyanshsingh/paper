export type PaperBindings = {
  DB: D1Database;
  AUDIO_BUCKET: R2Bucket;
  PAPER_VERSION?: string;
  /** Shared secret for web/jobs -> Worker internal routes. Set as a Worker secret in production. */
  PAPER_INTERNAL_SECRET?: string;
  /** HMAC key for extension JWTs; must match `PAPER_EXTENSION_JWT_SECRET` in the web app. */
  PAPER_EXTENSION_JWT_SECRET?: string;
  /** Public web app base URL for recording detail links. */
  PAPER_APP_URL?: string;
  /** Resend API key for backend-owned transactional mail. */
  RESEND_API_KEY?: string;
  /** Sender address for transactional mail. */
  EMAIL_FROM?: string;
  /**
   * Base URL for the jobs enqueue sidecar (`POST /enqueue` → Redis `LPUSH`).
   * Workers cannot use `REDIS_URL` (TCP); jobs use `REDIS_URL` + optional `PAPER_ENQUEUE_HTTP_PORT`.
   */
  PAPER_ENQUEUE_BASE_URL?: string;
  /**
   * When set to `true` or `1` along with R2 S3 API env vars, writes use the S3 HTTP API to the
   * real bucket (e.g. for local `wrangler dev` without Miniflare R2 sim or without `remote` R2).
   */
  PAPER_R2_USE_S3_API?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_ACCOUNT_ID?: string;
  /** Bucket name; must match `paper` in wrangler.toml and your Cloudflare R2 bucket. */
  R2_BUCKET?: string;
};
