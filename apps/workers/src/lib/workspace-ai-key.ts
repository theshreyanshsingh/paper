import {
  isOpenRouterKeyRejection,
  OPENROUTER_KEY_REJECTED_CODE,
  OPENROUTER_KEY_REJECTED_MESSAGE,
  OPENROUTER_KEY_REQUIRED_CODE,
  OPENROUTER_KEY_REQUIRED_MESSAGE,
  OPENROUTER_KEY_UNAVAILABLE_CODE,
  OPENROUTER_KEY_UNAVAILABLE_MESSAGE,
  workspaceAiSettingsPath,
} from '@paper/shared';
import type { PaperBindings } from '../types';
import { isBillingRequired } from './workspace-billing';
import { decryptSecret, encryptSecret, importByokEncryptionKey } from './byok-crypto';
import { getOpenRouterAttributionHeaders } from './openrouter-client';

/**
 * Workspace OpenRouter keys ("bring your own key"). A workspace with a key on file pays for its own
 * AI usage; every other workspace uses the platform key (`OPENROUTER_API_KEY`).
 *
 * Rule: once a workspace has a key, its AI calls never fall back to the platform key, not even when
 * the key cannot be decrypted or OpenRouter refuses it. That would bill the platform.
 *
 * Paper Cloud (`PAPER_BILLING_REQUIRED` on): every workspace must bring its own key. Without one,
 * AI work fails with `openrouter_key_required` and new recordings and uploads are refused up front
 * ({@link openRouterKeyBlockForNewContent}); the platform key is never used for workspace data.
 * Self-hosted installs (flag off) keep the platform-key fallback.
 */

/** Paper Cloud: AI for workspace data runs only on the workspace's own key. */
export function requiresWorkspaceOpenRouterKey(env: Pick<PaperBindings, 'PAPER_BILLING_REQUIRED'>): boolean {
  return isBillingRequired(env);
}

/** Which key an AI call runs on, and for which workspace (for rejection handling). */
export type OpenRouterCredential = {
  apiKey: string;
  source: 'workspace' | 'platform';
  workspaceId: string;
};

export type ResolveOpenRouterKeyResult =
  | { ok: true; credential: OpenRouterCredential }
  | {
      ok: false;
      code: typeof OPENROUTER_KEY_UNAVAILABLE_CODE | typeof OPENROUTER_KEY_REQUIRED_CODE | 'platform_key_missing';
      /** Safe to show to users. */
      message: string;
    };

/** Unchanged from before BYOK so existing clients / tests keep matching it. */
export const PLATFORM_KEY_MISSING_MESSAGE = 'OPENROUTER_API_KEY is not configured';

export type WorkspaceKeyLookup =
  | { kind: 'none' }
  | { kind: 'key'; apiKey: string }
  | { kind: 'unreadable' };

type KeyRow = {
  key_ciphertext: string;
  key_last4: string;
  created_at: number;
  verified_at: number | null;
};

/** Binds a ciphertext to its workspace (AES-GCM additional data). */
function keyAad(workspaceId: string): string {
  return `paper:workspace-ai-key:openrouter:${workspaceId}`;
}

async function readKeyRow(db: D1Database, workspaceId: string): Promise<KeyRow | null> {
  try {
    return await db
      .prepare(
        `SELECT key_ciphertext, key_last4, created_at, verified_at
         FROM workspace_ai_keys WHERE workspace_id = ?1 AND provider = 'openrouter'`
      )
      .bind(workspaceId)
      .first<KeyRow>();
  } catch (e) {
    // Migration 0030 not applied yet: no workspace can have a key, so the platform key is correct.
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) {
      console.warn('[byok] workspace_ai_keys table missing; apply D1 migration 0030');
      return null;
    }
    throw e;
  }
}

export async function isByokAvailable(env: PaperBindings): Promise<boolean> {
  return (await importByokEncryptionKey(env.PAPER_BYOK_ENCRYPTION_KEY)) != null;
}

/** The workspace's own key, if it has one. Throws only on D1 errors. */
export async function lookupWorkspaceOpenRouterKey(env: PaperBindings, workspaceId: string): Promise<WorkspaceKeyLookup> {
  const row = await readKeyRow(env.DB, workspaceId);
  if (!row) return { kind: 'none' };
  const key = await importByokEncryptionKey(env.PAPER_BYOK_ENCRYPTION_KEY);
  if (!key) {
    console.error('[byok] workspace has a key but PAPER_BYOK_ENCRYPTION_KEY is not usable', workspaceId);
    return { kind: 'unreadable' };
  }
  try {
    return { kind: 'key', apiKey: await decryptSecret(key, row.key_ciphertext, keyAad(workspaceId)) };
  } catch (e) {
    console.error('[byok] could not decrypt workspace key', workspaceId, e instanceof Error ? e.message : e);
    return { kind: 'unreadable' };
  }
}

/**
 * HTTP status for a failed {@link resolveOpenRouterKey}: 409 when the workspace's own key cannot be
 * read or is required and missing (a 4xx, so web proxies show the message to the user), 503 when
 * the platform key is missing.
 */
export function openRouterKeyFailureStatus(result: {
  code: 'openrouter_key_unavailable' | 'openrouter_key_required' | 'platform_key_missing';
}): 409 | 503 {
  return result.code === 'platform_key_missing' ? 503 : 409;
}

export type OpenRouterKeyBlock = {
  error: string;
  code: typeof OPENROUTER_KEY_REQUIRED_CODE;
  settingsUrl: string;
};

/**
 * Paper Cloud: why a workspace may not start new AI work (a recording or an upload) for lack of its
 * own OpenRouter key, or `null` when it may. With the flag off this returns `null` without touching
 * D1. A key that is on file but unreadable is not blocked here: that surfaces where the key is used.
 */
export async function openRouterKeyBlockForNewContent(
  env: PaperBindings,
  workspaceId: string,
  what: 'recording' | 'upload'
): Promise<OpenRouterKeyBlock | null> {
  if (!requiresWorkspaceOpenRouterKey(env)) return null;
  if (await readKeyRow(env.DB, workspaceId)) return null;
  const appBase = (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const settingsUrl = `${appBase}${workspaceAiSettingsPath(workspaceId)}`;
  const thing = what === 'recording' ? 'record' : 'upload documents';
  return {
    error: `Add your OpenRouter key before you ${thing}. Paper Cloud runs AI on your workspace's own key; a workspace owner or admin can add it at ${settingsUrl}`,
    code: OPENROUTER_KEY_REQUIRED_CODE,
    settingsUrl,
  };
}

/**
 * The key an AI call for `workspaceId` must use: the workspace's own, else the platform key (never
 * on Paper Cloud, where a workspace without its own key gets `openrouter_key_required`).
 */
export async function resolveOpenRouterKey(env: PaperBindings, workspaceId: string): Promise<ResolveOpenRouterKeyResult> {
  const own = await lookupWorkspaceOpenRouterKey(env, workspaceId);
  if (own.kind === 'key') {
    return { ok: true, credential: { apiKey: own.apiKey, source: 'workspace', workspaceId } };
  }
  if (own.kind === 'unreadable') {
    return { ok: false, code: OPENROUTER_KEY_UNAVAILABLE_CODE, message: OPENROUTER_KEY_UNAVAILABLE_MESSAGE };
  }
  if (requiresWorkspaceOpenRouterKey(env)) {
    return { ok: false, code: OPENROUTER_KEY_REQUIRED_CODE, message: OPENROUTER_KEY_REQUIRED_MESSAGE };
  }
  const platform = env.OPENROUTER_API_KEY?.trim();
  if (!platform) {
    return { ok: false, code: 'platform_key_missing', message: PLATFORM_KEY_MISSING_MESSAGE };
  }
  return { ok: true, credential: { apiKey: platform, source: 'platform', workspaceId } };
}

/** Thrown by OpenRouter callers when a workspace key is refused (never for the platform key). */
export type OpenRouterKeyRejectedError = Error & { code: typeof OPENROUTER_KEY_REJECTED_CODE; status: number };

export function openRouterKeyRejectedError(status: number): OpenRouterKeyRejectedError {
  const e = new Error(OPENROUTER_KEY_REJECTED_MESSAGE) as OpenRouterKeyRejectedError;
  e.name = 'OpenRouterKeyRejectedError';
  e.code = OPENROUTER_KEY_REJECTED_CODE;
  e.status = status;
  return e;
}

export function isOpenRouterKeyRejectedError(e: unknown): e is OpenRouterKeyRejectedError {
  return e instanceof Error && (e as Partial<OpenRouterKeyRejectedError>).code === OPENROUTER_KEY_REJECTED_CODE;
}

/** A workspace key refused by OpenRouter. Platform-key failures keep their existing handling. */
export function isWorkspaceKeyRejected(credential: OpenRouterCredential, status: number, bodyText = ''): boolean {
  return credential.source === 'workspace' && isOpenRouterKeyRejection(status, bodyText);
}

/** Throws {@link OpenRouterKeyRejectedError} for a refused workspace key; reads a clone of the body. */
export async function throwIfWorkspaceKeyRejected(credential: OpenRouterCredential, res: Response): Promise<void> {
  if (res.ok || credential.source !== 'workspace' || ![401, 402, 403].includes(res.status)) return;
  const body = await res
    .clone()
    .text()
    .catch(() => '');
  if (isOpenRouterKeyRejection(res.status, body)) {
    throw openRouterKeyRejectedError(res.status);
  }
}

export type WorkspaceAiKeyStoredStatus = {
  set: boolean;
  last4: string | null;
  addedAt: number | null;
  verifiedAt: number | null;
};

export async function readWorkspaceAiKeyStatus(db: D1Database, workspaceId: string): Promise<WorkspaceAiKeyStoredStatus> {
  const row = await readKeyRow(db, workspaceId);
  return {
    set: row != null,
    last4: row?.key_last4 ?? null,
    addedAt: row?.created_at ?? null,
    verifiedAt: row?.verified_at ?? null,
  };
}

/** Encrypts and stores (or replaces) the workspace key. Throws when BYOK is unavailable. */
export async function storeWorkspaceOpenRouterKey(
  env: PaperBindings,
  input: { workspaceId: string; apiKey: string; userId: string; verifiedAt: number }
): Promise<void> {
  const key = await importByokEncryptionKey(env.PAPER_BYOK_ENCRYPTION_KEY);
  if (!key) throw new Error('PAPER_BYOK_ENCRYPTION_KEY is not configured');
  const ciphertext = await encryptSecret(key, input.apiKey, keyAad(input.workspaceId));
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO workspace_ai_keys
       (workspace_id, provider, key_ciphertext, key_last4, created_by_user_id, created_at, verified_at, updated_at)
     VALUES (?1, 'openrouter', ?2, ?3, ?4, ?5, ?6, ?5)
     ON CONFLICT(workspace_id) DO UPDATE SET
       provider = excluded.provider,
       key_ciphertext = excluded.key_ciphertext,
       key_last4 = excluded.key_last4,
       created_by_user_id = excluded.created_by_user_id,
       created_at = excluded.created_at,
       verified_at = excluded.verified_at,
       updated_at = excluded.updated_at`
  )
    .bind(input.workspaceId, ciphertext, input.apiKey.slice(-4), input.userId, now, input.verifiedAt)
    .run();
}

export async function deleteWorkspaceOpenRouterKey(db: D1Database, workspaceId: string): Promise<boolean> {
  const r = await db.prepare('DELETE FROM workspace_ai_keys WHERE workspace_id = ?1').bind(workspaceId).run();
  return (r.meta?.changes ?? 0) > 0;
}

const OPENROUTER_KEY_INFO_URL = 'https://openrouter.ai/api/v1/key';
const VERIFY_TIMEOUT_MS = 10_000;

export type VerifyOpenRouterKeyResult = { ok: true } | { ok: false; status: 400 | 502; error: string };

/**
 * Checks a key against OpenRouter before it is stored (`GET /api/v1/key`, which any valid key may
 * call and which costs nothing).
 * @see https://openrouter.ai/docs/api/reference/limits
 */
export async function verifyOpenRouterKey(env: PaperBindings, apiKey: string): Promise<VerifyOpenRouterKeyResult> {
  let res: Response;
  try {
    res = await fetch(OPENROUTER_KEY_INFO_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterAttributionHeaders(env) },
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
  } catch (e) {
    console.warn('[byok] OpenRouter key check failed to connect', e instanceof Error ? e.message : e);
    return { ok: false, status: 502, error: 'Could not reach OpenRouter to check the key. Try again in a moment.' };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      status: 400,
      error: 'OpenRouter rejected this key. Copy the whole key from openrouter.ai/keys and check that it is not disabled.',
    };
  }
  if (res.status === 402) {
    return { ok: false, status: 400, error: 'This OpenRouter key has no credits left. Add credits at openrouter.ai, then try again.' };
  }
  if (!res.ok) {
    console.warn('[byok] OpenRouter key check returned', res.status);
    return { ok: false, status: 502, error: `OpenRouter could not check the key right now (${res.status}). Try again in a moment.` };
  }
  let data: Record<string, unknown> = {};
  try {
    const j = (await res.json()) as { data?: unknown };
    if (j.data && typeof j.data === 'object') data = j.data as Record<string, unknown>;
  } catch {
    return { ok: false, status: 502, error: 'OpenRouter returned an unexpected answer while checking the key. Try again.' };
  }
  if (data.is_management_key === true || data.is_provisioning_key === true) {
    return {
      ok: false,
      status: 400,
      error: 'This is an OpenRouter management key, which cannot run models. Create a regular API key at openrouter.ai/keys.',
    };
  }
  if (typeof data.limit_remaining === 'number' && data.limit_remaining <= 0) {
    return {
      ok: false,
      status: 400,
      error: 'This OpenRouter key has reached its credit limit. Raise the limit or use another key.',
    };
  }
  return { ok: true };
}

const INVALIDATE_TIMEOUT_MS = 5_000;

/**
 * Tells the jobs service (enqueue sidecar, `POST /byok/invalidate`) that a workspace key changed so
 * its short-lived key cache is dropped right away. Best effort: the cache also expires on its own.
 */
export async function notifyOpenRouterKeyChanged(env: PaperBindings, workspaceId: string): Promise<void> {
  const base = (env.PAPER_ENQUEUE_BASE_URL ?? '').replace(/\/$/, '');
  if (!base) return;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (env.PAPER_INTERNAL_SECRET) headers['X-Paper-Internal'] = env.PAPER_INTERNAL_SECRET;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(`${base}/byok/invalidate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ workspaceId }),
        signal: AbortSignal.timeout(INVALIDATE_TIMEOUT_MS),
      });
      if (r.ok) return;
      console.warn('[byok] jobs cache invalidate HTTP', r.status);
      if (r.status < 500) return;
    } catch (e) {
      console.warn('[byok] jobs cache invalidate failed', e instanceof Error ? e.message : e);
    }
  }
}
