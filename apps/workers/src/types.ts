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
  /** Upstash REST for `POST /v1/internal/queue` (optional). */
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
};
