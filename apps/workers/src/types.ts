export type PaperBindings = {
  DB: D1Database;
  AUDIO_BUCKET: R2Bucket;
  PAPER_VERSION?: string;
  /** Shared secret for jobs → Worker segment append. Set in [vars] and match jobs `PAPER_INTERNAL_SECRET`. */
  PAPER_INTERNAL_SECRET?: string;
  /** Upstash REST for `POST /v1/internal/queue` (optional). */
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
};
