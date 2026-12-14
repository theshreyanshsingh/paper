import {
  isOpenRouterKeyRejection,
  OPENROUTER_KEY_REJECTED_CODE,
  OPENROUTER_KEY_REQUIRED_CODE,
  OPENROUTER_KEY_UNAVAILABLE_CODE,
  openRouterKeyFailureCodeSchema,
  openRouterKeyFailureMessage,
  type OpenRouterKeyFailureCode,
} from '@paper/shared';
import { errMessage, internalFetch, permanentError, retryableError, type JobError } from './http';

/**
 * Which OpenRouter key a workspace's AI work runs on ("bring your own key").
 *
 * The Worker owns the encrypted workspace keys; jobs ask it (`POST /v1/internal/workspace/ai-key/resolve`,
 * `X-Paper-Internal`) and cache the answer briefly. A workspace with its own key never falls back to
 * the platform key (`OPENROUTER_API_KEY`): not when the Worker is unreachable, not when the key cannot
 * be decrypted, not when OpenRouter refuses it. That would bill the platform.
 *
 * Invalidation: the Worker calls the enqueue sidecar (`POST /byok/invalidate`) when a key is set or
 * removed, which bumps `paper:byok:epoch:<workspaceId>` in Redis. A cached answer is used only while
 * that epoch is unchanged (and for at most {@link CACHE_TTL_MS}).
 */

export type OpenRouterCredential = {
  apiKey: string;
  source: 'workspace' | 'platform';
  workspaceId: string;
};

type WorkerAnswer = { source: 'workspace'; apiKey: string } | { source: 'platform' };

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { answer: WorkerAnswer; epoch: string; expiresAt: number }>();

/** Minimal Redis surface (ioredis `get`), injectable for tests. */
type EpochStore = { get: (key: string) => Promise<string | null> };
let epochStore: EpochStore | null = null;

export const openRouterKeyEpochKey = (workspaceId: string) => `paper:byok:epoch:${workspaceId}`;

/** Called once at startup with the shared Redis client (see `main.ts`). */
export function useRedisForOpenRouterKeyEpochs(store: EpochStore | null): void {
  epochStore = store;
}

/** Drop a cached answer (after OpenRouter refused the key, or in tests). */
export function invalidateOpenRouterCredential(workspaceId?: string): void {
  if (workspaceId) cache.delete(workspaceId);
  else cache.clear();
}

/** `null` = cannot tell (Redis error): do not trust the cache. */
async function currentEpoch(workspaceId: string): Promise<string | null> {
  if (!epochStore) return '0';
  try {
    return (await epochStore.get(openRouterKeyEpochKey(workspaceId))) ?? '0';
  } catch (e) {
    console.warn('[byok] epoch read failed; bypassing key cache', errMessage(e));
    return null;
  }
}

export type OpenRouterKeyJobError = JobError & { code: OpenRouterKeyFailureCode };

const KEY_FAILURE_NAMES: Record<OpenRouterKeyFailureCode, string> = {
  [OPENROUTER_KEY_REJECTED_CODE]: 'OpenRouterKeyRejectedError',
  [OPENROUTER_KEY_UNAVAILABLE_CODE]: 'OpenRouterKeyUnavailableError',
  [OPENROUTER_KEY_REQUIRED_CODE]: 'OpenRouterKeyRequiredError',
};

function keyFailure(code: OpenRouterKeyFailureCode): OpenRouterKeyJobError {
  const e = permanentError(openRouterKeyFailureMessage(code)) as OpenRouterKeyJobError;
  e.name = KEY_FAILURE_NAMES[code];
  e.code = code;
  return e;
}

/** The workspace key-related reason a job failed, if any (for user-visible failure reasons). */
export function openRouterKeyFailureCode(e: unknown): OpenRouterKeyFailureCode | undefined {
  const code = e instanceof Error ? (e as Partial<OpenRouterKeyJobError>).code : undefined;
  const parsed = openRouterKeyFailureCodeSchema.safeParse(code);
  return parsed.success ? parsed.data : undefined;
}

export function isOpenRouterKeyRejectedError(e: unknown): boolean {
  return openRouterKeyFailureCode(e) === OPENROUTER_KEY_REJECTED_CODE;
}

async function askWorker(workspaceId: string): Promise<WorkerAnswer> {
  const res = await internalFetch(
    '/v1/internal/workspace/ai-key/resolve',
    { method: 'POST', body: { workspaceId } },
    { attempts: 3, timeoutMs: 10_000, baseDelayMs: 500, label: 'internal ai-key/resolve' }
  );
  if (res.status === 409) {
    // A key is on file but the Worker cannot decrypt it, or (Paper Cloud) the workspace has no key:
    // fail the work, never use the platform key.
    const j = (await res.json().catch(() => null)) as { code?: unknown } | null;
    throw keyFailure(j?.code === OPENROUTER_KEY_REQUIRED_CODE ? OPENROUTER_KEY_REQUIRED_CODE : OPENROUTER_KEY_UNAVAILABLE_CODE);
  }
  if (!res.ok) {
    // Includes 404 from a Worker that predates this route (deploy the Worker first): retry later.
    const body = (await res.text().catch(() => '')).slice(0, 300);
    throw retryableError(`ai-key/resolve HTTP ${res.status}: ${body}`);
  }
  const j = (await res.json().catch(() => null)) as { source?: unknown; apiKey?: unknown } | null;
  if (j?.source === 'workspace' && typeof j.apiKey === 'string' && j.apiKey.length > 0) {
    return { source: 'workspace', apiKey: j.apiKey };
  }
  if (j?.source === 'platform') return { source: 'platform' };
  throw retryableError('ai-key/resolve returned an unexpected body');
}

/**
 * The key for `workspaceId`'s AI work: its own key, else the platform key. `null` when it has no
 * key and the platform key is not configured (callers skip or fail as they did before BYOK).
 * Throws `RetryableError` when the Worker cannot answer, `PermanentError` (code
 * `openrouter_key_unavailable`) when the workspace key exists but cannot be read.
 */
export async function resolveOpenRouterCredential(workspaceId: string): Promise<OpenRouterCredential | null> {
  const epoch = await currentEpoch(workspaceId);
  const hit = cache.get(workspaceId);
  let answer: WorkerAnswer;
  if (hit && epoch !== null && hit.epoch === epoch && hit.expiresAt > Date.now()) {
    answer = hit.answer;
  } else {
    answer = await askWorker(workspaceId);
    if (epoch !== null) cache.set(workspaceId, { answer, epoch, expiresAt: Date.now() + CACHE_TTL_MS });
  }
  if (answer.source === 'workspace') {
    return { apiKey: answer.apiKey, source: 'workspace', workspaceId };
  }
  const platform = process.env.OPENROUTER_API_KEY?.trim();
  return platform ? { apiKey: platform, source: 'platform', workspaceId } : null;
}

/**
 * After an OpenRouter call: a workspace key refused with 401/402/403 becomes a permanent
 * `OpenRouterKeyRejectedError` (no retries, no platform fallback) and drops the cached answer.
 * Anything else (including platform-key errors) is left to the caller's existing handling.
 * Reads a clone, so the caller can still consume `res`.
 */
export async function throwIfOpenRouterKeyRejected(credential: OpenRouterCredential, res: Response): Promise<void> {
  if (res.ok || credential.source !== 'workspace' || ![401, 402, 403].includes(res.status)) return;
  const body = await res
    .clone()
    .text()
    .catch(() => '');
  if (!isOpenRouterKeyRejection(res.status, body)) return;
  invalidateOpenRouterCredential(credential.workspaceId);
  console.warn('[byok] OpenRouter refused the workspace key', credential.workspaceId, res.status);
  throw keyFailure(OPENROUTER_KEY_REJECTED_CODE);
}
