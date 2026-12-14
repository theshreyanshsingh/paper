import { z } from 'zod';

/**
 * Bring-your-own OpenRouter key (per workspace). Shared by the Worker (storage, agent, translate),
 * jobs (STT, summaries, titles, embeddings) and the web settings page.
 */

/** User-visible reason when OpenRouter refuses a workspace's own key (401 / 402 / 403). */
export const OPENROUTER_KEY_REJECTED_MESSAGE =
  'Your OpenRouter key was rejected or is out of credits. A workspace owner or admin can update it in Settings → AI settings.';

/** The workspace has a key on file but the server cannot decrypt it (secret missing or changed). */
export const OPENROUTER_KEY_UNAVAILABLE_MESSAGE =
  "This workspace's OpenRouter key can't be used right now: the server can't decrypt it. Ask your Paper administrator to check PAPER_BYOK_ENCRYPTION_KEY, or remove and re-add the key in Settings → AI settings.";

/**
 * Paper Cloud (`PAPER_BILLING_REQUIRED` on): AI runs only on the workspace's own key, and this
 * workspace has none, so nothing falls back to the platform key.
 */
export const OPENROUTER_KEY_REQUIRED_MESSAGE =
  "Paper Cloud runs AI on your workspace's own OpenRouter key, and this workspace doesn't have one yet. A workspace owner or admin can add it in Settings → AI settings.";

/** Machine-readable codes carried on wire events, job failures and recording failure reasons. */
export const OPENROUTER_KEY_REJECTED_CODE = 'openrouter_key_rejected';
export const OPENROUTER_KEY_UNAVAILABLE_CODE = 'openrouter_key_unavailable';
export const OPENROUTER_KEY_REQUIRED_CODE = 'openrouter_key_required';

export const openRouterKeyFailureCodeSchema = z.enum([
  OPENROUTER_KEY_REJECTED_CODE,
  OPENROUTER_KEY_UNAVAILABLE_CODE,
  OPENROUTER_KEY_REQUIRED_CODE,
]);
export type OpenRouterKeyFailureCode = z.infer<typeof openRouterKeyFailureCodeSchema>;

export function openRouterKeyFailureMessage(code: OpenRouterKeyFailureCode): string {
  if (code === OPENROUTER_KEY_REJECTED_CODE) return OPENROUTER_KEY_REJECTED_MESSAGE;
  if (code === OPENROUTER_KEY_REQUIRED_CODE) return OPENROUTER_KEY_REQUIRED_MESSAGE;
  return OPENROUTER_KEY_UNAVAILABLE_MESSAGE;
}

/** Settings → AI settings for a workspace (where owners and admins add the OpenRouter key). */
export function workspaceAiSettingsPath(workspaceId: string): string {
  return `/w/${encodeURIComponent(workspaceId)}/settings?section=ai`;
}

/**
 * True when an OpenRouter response means the key itself was refused: 401 (invalid / disabled key),
 * 402 (no credits) or 403 (key or budget limit). A 403 for a moderation flag is about the input,
 * not the key, so it is left to the caller's normal error handling.
 * @see https://openrouter.ai/docs/api/reference/errors-and-debugging
 */
export function isOpenRouterKeyRejection(status: number, bodyText = ''): boolean {
  if (status === 401 || status === 402) return true;
  if (status === 403) return !/moderat|flagged/i.test(bodyText);
  return false;
}

/** `{ error: { code } }` inside a 200 stream (errors after the response started). */
export function isOpenRouterKeyRejectionErrorBody(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = Number((error as { code?: unknown }).code);
  const message = (error as { message?: unknown }).message;
  return Number.isFinite(code) && isOpenRouterKeyRejection(code, typeof message === 'string' ? message : '');
}

/** What the API returns about a workspace key: never the key itself. */
export const workspaceAiKeyStatusSchema = z.object({
  /** False when the server has no `PAPER_BYOK_ENCRYPTION_KEY` (keys cannot be stored). */
  available: z.boolean(),
  set: z.boolean(),
  /** Last 4 characters of the key, for recognising it. */
  last4: z.string().nullable(),
  /** Unix seconds. */
  addedAt: z.number().int().nullable(),
  /** Unix seconds of the last successful check against OpenRouter. */
  verifiedAt: z.number().int().nullable(),
  /** Workspace owners and admins only. */
  canEdit: z.boolean(),
  /** Paper Cloud: AI runs only on the workspace's own key (no platform-key fallback). */
  required: z.boolean().default(false),
});
export type WorkspaceAiKeyStatus = z.infer<typeof workspaceAiKeyStatusSchema>;

/** Loose shape check before asking OpenRouter; OpenRouter's answer is authoritative. */
export function normalizeOpenRouterKeyInput(raw: string): string | null {
  const key = raw.trim();
  if (key.length < 20 || key.length > 256 || /\s/.test(key)) return null;
  return key;
}
