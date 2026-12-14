import { Hono } from 'hono';
import { z } from 'zod';
import { weeklyDigestRecipientSchema } from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import { claimWeeklyDigest, completeWeeklyDigest, unsubscribeWeeklyDigest } from '../lib/weekly-digest';
import type { PaperBindings } from '../types';

/** Mounted at `/v1/internal/weekly-digest` (jobs: claim/complete; web: signed unsubscribe). */
export const weeklyDigestInternalRoutes = new Hono<{ Bindings: PaperBindings }>();

const completeBody = weeklyDigestRecipientSchema.extend({
  outcome: z.enum(['sent', 'skipped', 'failed', 'released']),
  resendMessageId: z.string().max(256).optional(),
  error: z.string().max(2_000).optional(),
});

const unsubscribeBody = z.object({
  userId: z.string().min(1).max(128),
  token: z.string().min(1).max(256),
});

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

/** Jobs: take the send lease for (user, week) and get the digest data (or done / busy / skipped). */
weeklyDigestInternalRoutes.post('/claim', requireInternal, async (c) => {
  if (!c.env.DB) return c.json({ error: 'D1 not bound' }, 503);
  const p = weeklyDigestRecipientSchema.safeParse(await readJson(c));
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  return c.json(await claimWeeklyDigest(c.env, p.data));
});

/** Jobs: record the outcome of a claimed send. */
weeklyDigestInternalRoutes.post('/complete', requireInternal, async (c) => {
  if (!c.env.DB) return c.json({ error: 'D1 not bound' }, 503);
  const p = completeBody.safeParse(await readJson(c));
  if (!p.success) return c.json({ error: p.error.flatten() }, 400);
  return c.json({ ok: true, ...(await completeWeeklyDigest(c.env, p.data)) });
});

/** Web (public unsubscribe page / RFC 8058 one-click POST): verify the HMAC token and opt out. */
weeklyDigestInternalRoutes.post('/unsubscribe', requireInternal, async (c) => {
  if (!c.env.DB) return c.json({ error: 'D1 not bound' }, 503);
  const p = unsubscribeBody.safeParse(await readJson(c));
  if (!p.success) return c.json({ error: 'Invalid link' }, 400);
  const r = await unsubscribeWeeklyDigest(c.env, p.data);
  return r.ok ? c.json({ ok: true }) : c.json({ error: 'Invalid link' }, 400);
});
