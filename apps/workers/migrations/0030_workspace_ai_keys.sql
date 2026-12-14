-- Bring-your-own OpenRouter key, one per workspace. When a row exists, every AI call for that
-- workspace's data uses this key instead of the platform OPENROUTER_API_KEY (and never falls back).
-- `key_ciphertext` is AES-256-GCM from the Worker (`v1.<iv>.<ciphertext>`, key = Worker secret
-- PAPER_BYOK_ENCRYPTION_KEY, additional data = workspace id). The plaintext key is never stored and
-- never returned to clients; only `key_last4` and the timestamps are shown.
CREATE TABLE IF NOT EXISTS workspace_ai_keys (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'openrouter' CHECK (provider IN ('openrouter')),
  key_ciphertext TEXT NOT NULL,
  key_last4 TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  verified_at INTEGER,
  updated_at INTEGER NOT NULL
);
