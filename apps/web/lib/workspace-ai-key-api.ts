import { workspaceAiKeyStatusSchema, type WorkspaceAiKeyStatus } from '@paper/shared';
import { postInternalResult } from '@/lib/workspace-api';

/**
 * Workspace OpenRouter key ("bring your own key") via the Worker's internal routes. The Worker never
 * returns the key itself, only {@link WorkspaceAiKeyStatus}; keys are verified and encrypted there.
 */

export type WorkspaceAiKeyResult =
  | { ok: true; status: WorkspaceAiKeyStatus }
  | { ok: false; status: number; error: string | null };

/** Saving checks the key against OpenRouter first (up to 10 s on the Worker). */
const SET_TIMEOUT_MS = 25_000;

async function call(
  action: 'status' | 'set' | 'remove',
  body: { webUserId: string; workspaceId: string; apiKey?: string }
): Promise<WorkspaceAiKeyResult> {
  const r = await postInternalResult<unknown>(
    `/v1/internal/workspace/ai-key/${action}`,
    body,
    action === 'set' ? SET_TIMEOUT_MS : undefined
  );
  if (!r.ok) {
    const e = (r.body as { error?: unknown } | null)?.error;
    return { ok: false, status: r.status, error: typeof e === 'string' && e.length <= 300 ? e : null };
  }
  const parsed = workspaceAiKeyStatusSchema.safeParse(r.data);
  if (!parsed.success) return { ok: false, status: 502, error: null };
  return { ok: true, status: parsed.data };
}

export function fetchWorkspaceAiKeyStatus(input: { webUserId: string; workspaceId: string }) {
  return call('status', input);
}

export function saveWorkspaceAiKey(input: { webUserId: string; workspaceId: string; apiKey: string }) {
  return call('set', input);
}

export function removeWorkspaceAiKey(input: { webUserId: string; workspaceId: string }) {
  return call('remove', input);
}
