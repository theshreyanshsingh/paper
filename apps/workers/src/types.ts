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
  /**
   * Platform OpenRouter API key (optional). Used for workspaces without their own key; AI routes
   * 503 for such workspaces when it is absent.
   */
  OPENROUTER_API_KEY?: string;
  /**
   * Base64 of 32 random bytes (`openssl rand -base64 32`): AES-GCM key for workspace OpenRouter
   * keys at rest. Unset ⇒ "bring your own key" reports itself unavailable (nothing stored in plaintext).
   */
  PAPER_BYOK_ENCRYPTION_KEY?: string;
  /**
   * Google OAuth client for the per-user Google Calendar integration (may be the same client as the
   * web app's `AUTH_GOOGLE_ID`). The secret stays on the Worker: it exchanges and refreshes tokens.
   * Either one unset, or no `PAPER_BYOK_ENCRYPTION_KEY` ⇒ the integration reports itself unavailable.
   */
  GOOGLE_CALENDAR_CLIENT_ID?: string;
  GOOGLE_CALENDAR_CLIENT_SECRET?: string;
  /** Default chat model id for `/v1/internal/agent` (e.g. `openai/gpt-4o-mini`). */
  OPENROUTER_CHAT_MODEL?: string;
  /** Optional smaller/cheaper model for agent thread titles (defaults to `openai/gpt-4o-mini`). */
  OPENROUTER_TITLE_MODEL?: string;
  /** Optional model for dashboard follow-up suggestion chips (defaults to TITLE_MODEL then `openai/gpt-4o-mini`). */
  OPENROUTER_FOLLOWUPS_MODEL?: string;
  /** OpenRouter model for extension live tab-audio chunk STT (e.g. `google/gemini-2.0-flash-001`). */
  OPENROUTER_STT_MODEL?: string;
  /** Public site URL for OpenRouter `HTTP-Referer` attribution (first choice). */
  OPENROUTER_HTTP_REFERER?: string;
  /** App name for OpenRouter `X-Title` attribution. */
  OPENROUTER_X_TITLE?: string;
  /** Alias for referer when `OPENROUTER_HTTP_REFERER` is unset. */
  OPENROUTER_APP_URL?: string;
  /** Tavily API key for dashboard agent `paper_web_search` (optional; missing key returns a clear tool message). */
  TAVILY_API_KEY?: string;
  /**
   * Paper Cloud billing enforcement (docs/billing.md). `true`/`1` blocks new recordings and uploads for
   * workspaces without an active or trialing subscription. Unset (default): nothing is blocked.
   */
  PAPER_BILLING_REQUIRED?: string;
};
