import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  normalizeOpenRouterKeyInput,
  OPENROUTER_KEY_REQUIRED_CODE,
  OPENROUTER_KEY_REQUIRED_MESSAGE,
  OPENROUTER_KEY_UNAVAILABLE_CODE,
  OPENROUTER_KEY_UNAVAILABLE_MESSAGE,
  type WorkspaceAiKeyStatus,
} from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import {
  deleteWorkspaceOpenRouterKey,
  isByokAvailable,
  lookupWorkspaceOpenRouterKey,
  notifyOpenRouterKeyChanged,
  readWorkspaceAiKeyStatus,
  storeWorkspaceOpenRouterKey,
  verifyOpenRouterKey,
  requiresWorkspaceOpenRouterKey,
} from '../lib/workspace-ai-key';
import type { PaperBindings } from '../types';

/**
 * `/v1/internal/workspace/ai-key/*` — workspace OpenRouter key ("bring your own key").
 * - `status` / `set` / `remove`: web settings page (acts for `webUserId`; owners and admins edit).
 * - `resolve`: jobs, to learn which key a workspace's AI work must use. The only route that returns
 *   a plaintext key, and only to holders of `PAPER_INTERNAL_SECRET`.
 */
const app = new Hono<{ Bindings: PaperBindings }>();

type Ctx = Context<{ Bindings: PaperBindings }>;

const BYOK_UNAVAILABLE_ERROR = 'Bring-your-own OpenRouter key is not available on this server.';

function runInBackground(c: Ctx, p: Promise<unknown>): void {
  let ec: { waitUntil?: (p: Promise<unknown>) => void } | undefined;
  try {
    ec = c.executionCtx;
  } catch {
    ec = undefined;
  }
  if (typeof ec?.waitUntil === 'function') ec.waitUntil(p);
  else void p;
}

async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, res: c.json({ error: 'Invalid JSON' }, 400) };
  }
  const p = schema.safeParse(raw);
  if (!p.success) return { ok: false, res: c.json({ error: p.error.flatten() }, 400) };
  return { ok: true, data: p.data };
}

/** The caller's D1 user id and role in the workspace, or an error response. */
async function memberRole(
  c: Ctx,
  webUserId: string,
  workspaceId: string
): Promise<{ ok: true; userId: string; role: string } | { ok: false; res: Response }> {
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) return { ok: false, res: c.json({ error: 'User not linked' }, 404) };
  const mem = await c.env.DB.prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2')
    .bind(workspaceId, map.d1_user_id)
    .first<{ role: string }>();
  if (!mem) return { ok: false, res: c.json({ error: 'Not a workspace member' }, 403) };
  return { ok: true, userId: map.d1_user_id, role: mem.role };
}

/** Same rule as workspace settings / member roles: owners and admins manage the workspace. */
function canManageKey(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

async function statusBody(env: PaperBindings, workspaceId: string, role: string): Promise<WorkspaceAiKeyStatus> {
  const [stored, available] = await Promise.all([readWorkspaceAiKeyStatus(env.DB, workspaceId), isByokAvailable(env)]);
  return { available, ...stored, canEdit: canManageKey(role), required: requiresWorkspaceOpenRouterKey(env) };
}

const userWorkspaceBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1).max(128),
});

app.post('/status', requireInternal, async (c) => {
  const body = await readJson(c, userWorkspaceBody);
  if (!body.ok) return body.res;
  const mem = await memberRole(c, body.data.webUserId, body.data.workspaceId);
  if (!mem.ok) return mem.res;
  return c.json(await statusBody(c.env, body.data.workspaceId, mem.role));
});

const setBody = userWorkspaceBody.extend({ apiKey: z.string().min(1).max(1_024) });

app.post('/set', requireInternal, async (c) => {
  const body = await readJson(c, setBody);
  if (!body.ok) return body.res;
  const { webUserId, workspaceId } = body.data;
  const mem = await memberRole(c, webUserId, workspaceId);
  if (!mem.ok) return mem.res;
  if (!canManageKey(mem.role)) {
    return c.json({ error: 'Only workspace owners and admins can change the OpenRouter key.' }, 403);
  }
  if (!(await isByokAvailable(c.env))) {
    return c.json({ error: BYOK_UNAVAILABLE_ERROR, code: 'byok_unavailable' }, 503);
  }
  const apiKey = normalizeOpenRouterKeyInput(body.data.apiKey);
  if (!apiKey) {
    return c.json({ error: 'That does not look like an OpenRouter API key. Paste the whole key (it starts with sk-or-).' }, 400);
  }
  const verified = await verifyOpenRouterKey(c.env, apiKey);
  if (!verified.ok) {
    return c.json({ error: verified.error }, verified.status);
  }
  await storeWorkspaceOpenRouterKey(c.env, {
    workspaceId,
    apiKey,
    userId: mem.userId,
    verifiedAt: Math.floor(Date.now() / 1000),
  });
  runInBackground(c, notifyOpenRouterKeyChanged(c.env, workspaceId));
  return c.json(await statusBody(c.env, workspaceId, mem.role));
});

app.post('/remove', requireInternal, async (c) => {
  const body = await readJson(c, userWorkspaceBody);
  if (!body.ok) return body.res;
  const { webUserId, workspaceId } = body.data;
  const mem = await memberRole(c, webUserId, workspaceId);
  if (!mem.ok) return mem.res;
  if (!canManageKey(mem.role)) {
    return c.json({ error: 'Only workspace owners and admins can change the OpenRouter key.' }, 403);
  }
  // Allowed even when BYOK is unavailable, so an undecryptable key can always be cleared.
  if (await deleteWorkspaceOpenRouterKey(c.env.DB, workspaceId)) {
    runInBackground(c, notifyOpenRouterKeyChanged(c.env, workspaceId));
  }
  return c.json(await statusBody(c.env, workspaceId, mem.role));
});

const resolveBody = z.object({ workspaceId: z.string().min(1).max(128) });

/**
 * Jobs: which key to use for this workspace's AI work.
 * - `{ source: 'workspace', apiKey }`: the workspace's own key.
 * - `{ source: 'platform' }`: no workspace key; jobs use their own `OPENROUTER_API_KEY`.
 * - 409 `openrouter_key_unavailable`: a key is on file but cannot be decrypted. Jobs must fail the
 *   work, not fall back to the platform key.
 * - 409 `openrouter_key_required`: Paper Cloud (`PAPER_BILLING_REQUIRED`) and no workspace key.
 *   Jobs fail the work with that message; the platform key is not used.
 */
app.post('/resolve', requireInternal, async (c) => {
  const body = await readJson(c, resolveBody);
  if (!body.ok) return body.res;
  c.header('Cache-Control', 'no-store');
  const own = await lookupWorkspaceOpenRouterKey(c.env, body.data.workspaceId);
  if (own.kind === 'key') return c.json({ source: 'workspace', apiKey: own.apiKey });
  if (own.kind === 'unreadable') {
    return c.json({ error: OPENROUTER_KEY_UNAVAILABLE_MESSAGE, code: OPENROUTER_KEY_UNAVAILABLE_CODE }, 409);
  }
  if (requiresWorkspaceOpenRouterKey(c.env)) {
    return c.json({ error: OPENROUTER_KEY_REQUIRED_MESSAGE, code: OPENROUTER_KEY_REQUIRED_CODE }, 409);
  }
  return c.json({ source: 'platform' });
});

export { app as workspaceAiKeyRoutes };
