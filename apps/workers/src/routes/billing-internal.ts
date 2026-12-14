import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { canManageWorkspaceBilling, workspaceBillingSyncBodySchema } from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import {
  WORKSPACE_NOT_FOUND_CODE,
  isBillingRequired,
  readWorkspaceBilling,
  setWorkspaceStripeCustomer,
  syncWorkspaceSubscription,
  workspaceIdForStripeCustomer,
} from '../lib/workspace-billing';
import type { PaperBindings } from '../types';

/**
 * `/v1/internal/billing/*`: Paper Cloud billing state for the web app (docs/billing.md). The web app
 * talks to Stripe; these routes only read and write `workspace_billing`.
 */
const app = new Hono<{ Bindings: PaperBindings }>();

type Ctx = Context<{ Bindings: PaperBindings }>;

async function readJson(c: Ctx): Promise<{ ok: true; raw: unknown } | { ok: false }> {
  try {
    return { ok: true, raw: await c.req.json() };
  } catch {
    return { ok: false };
  }
}

/** The signed-in web user's role in the workspace, or why there is none. */
async function viewerRole(
  db: PaperBindings['DB'],
  webUserId: string,
  workspaceId: string
): Promise<{ role: string } | 'unlinked' | 'not_member'> {
  const map = await db
    .prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) return 'unlinked';
  const mem = await db
    .prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2')
    .bind(workspaceId, map.d1_user_id)
    .first<{ role: string }>();
  return mem ? { role: mem.role } : 'not_member';
}

const OWNER_ONLY_ERROR = 'Only the workspace owner can manage billing';

const getBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  /** 403 unless the caller is the owner (checkout / portal). */
  requireOwner: z.boolean().optional(),
});

/** Billing state of one workspace, for any member (the owner alone may change it). */
app.post('/get', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const body = await readJson(c);
  if (!body.ok) return c.json({ error: 'Invalid JSON' }, 400);
  const p = getBody.safeParse(body.raw);
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  const b = p.data;
  const viewer = await viewerRole(c.env.DB, b.webUserId, b.workspaceId);
  if (viewer === 'unlinked') return c.json({ error: 'User not linked' }, 404);
  if (viewer === 'not_member') return c.json({ error: 'Not a workspace member' }, 403);
  if (b.requireOwner && !canManageWorkspaceBilling(viewer.role)) {
    return c.json({ error: OWNER_ONLY_ERROR }, 403);
  }
  const ws = await c.env.DB.prepare('SELECT name FROM workspaces WHERE id = ?1')
    .bind(b.workspaceId)
    .first<{ name: string }>();
  return c.json({
    workspaceId: b.workspaceId,
    workspaceName: ws?.name ?? 'Workspace',
    viewerRole: viewer.role,
    billingRequired: isBillingRequired(c.env),
    billing: await readWorkspaceBilling(c.env.DB, b.workspaceId),
  });
});

const setCustomerBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  stripeCustomerId: z.string().min(1).max(255),
});

/** Owner opening Checkout for the first time: remember the Stripe customer created for the workspace. */
app.post('/set-customer', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const body = await readJson(c);
  if (!body.ok) return c.json({ error: 'Invalid JSON' }, 400);
  const p = setCustomerBody.safeParse(body.raw);
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  const b = p.data;
  const viewer = await viewerRole(c.env.DB, b.webUserId, b.workspaceId);
  if (viewer === 'unlinked') return c.json({ error: 'User not linked' }, 404);
  if (viewer === 'not_member') return c.json({ error: 'Not a workspace member' }, 403);
  if (!canManageWorkspaceBilling(viewer.role)) return c.json({ error: OWNER_ONLY_ERROR }, 403);
  const now = Math.floor(Date.now() / 1000);
  const stripeCustomerId = await setWorkspaceStripeCustomer(
    c.env.DB,
    b.workspaceId,
    b.stripeCustomerId,
    now
  );
  return c.json({ stripeCustomerId });
});

/**
 * Stripe webhook (via the web app): store a subscription as just fetched from Stripe. Idempotent;
 * stale or superseded syncs answer `applied: false`.
 */
app.post('/sync', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const body = await readJson(c);
  if (!body.ok) return c.json({ error: 'Invalid JSON' }, 400);
  const p = workspaceBillingSyncBodySchema.safeParse(body.raw);
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  const ws = await c.env.DB.prepare('SELECT id FROM workspaces WHERE id = ?1')
    .bind(p.data.workspaceId)
    .first<{ id: string }>();
  if (!ws) return c.json({ error: 'Workspace not found', code: WORKSPACE_NOT_FOUND_CODE }, 404);
  const result = await syncWorkspaceSubscription(c.env.DB, p.data, Math.floor(Date.now() / 1000));
  if (result === 'contended') {
    return c.json({ error: 'Concurrent billing update; retry' }, 503);
  }
  return c.json({ ok: true, applied: result === 'applied' });
});

const lookupCustomerBody = z.object({ stripeCustomerId: z.string().min(1).max(255) });

/** Webhook fallback for a subscription without `workspaceId` metadata. */
app.post('/lookup-customer', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const body = await readJson(c);
  if (!body.ok) return c.json({ error: 'Invalid JSON' }, 400);
  const p = lookupCustomerBody.safeParse(body.raw);
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  const workspaceId = await workspaceIdForStripeCustomer(c.env.DB, p.data.stripeCustomerId);
  if (!workspaceId) {
    return c.json({ error: 'No workspace for this customer', code: WORKSPACE_NOT_FOUND_CODE }, 404);
  }
  return c.json({ workspaceId });
});

export { app as billingInternalRoutes };
