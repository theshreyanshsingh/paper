import type { D1Database } from '@cloudflare/workers-types';
import {
  BILLING_REQUIRED_ERROR_CODE,
  billingIntervalSchema,
  isBillingEntitledStatus,
  workspaceBillingSettingsPath,
  type WorkspaceBillingState,
  type WorkspaceBillingSyncBody,
} from '@paper/shared';
import type { PaperBindings } from '../types';

/**
 * Paper Cloud billing (docs/billing.md). The web app owns Stripe; the Worker stores the per-workspace
 * subscription state it syncs here and, only when `PAPER_BILLING_REQUIRED` is on, refuses new
 * recordings and uploads for workspaces that are not paid up.
 */

type BillingRow = {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: string | null;
  interval: string | null;
  current_period_end: number | null;
  cancel_at_period_end: number;
  stripe_synced_at: number | null;
  updated_at: number;
};

/**
 * `code` in the 404 of `/internal/billing/sync` and `/lookup-customer` when there is no such workspace.
 * The web app treats only this 404 as "nothing to retry"; any other 404 (e.g. a Worker without the
 * route) fails the Stripe webhook so Stripe redelivers it.
 */
export const WORKSPACE_NOT_FOUND_CODE = 'workspace_not_found' as const;

/** Enforcement is opt-in: only `PAPER_BILLING_REQUIRED=true` (or `1`) turns it on. */
export function isBillingRequired(env: Pick<PaperBindings, 'PAPER_BILLING_REQUIRED'>): boolean {
  const v = env.PAPER_BILLING_REQUIRED?.trim().toLowerCase();
  return v === 'true' || v === '1';
}

export async function readWorkspaceBilling(
  db: D1Database,
  workspaceId: string
): Promise<WorkspaceBillingState | null> {
  const row = await db
    .prepare(
      `SELECT stripe_customer_id, stripe_subscription_id, status, interval, current_period_end,
              cancel_at_period_end, stripe_synced_at, updated_at
       FROM workspace_billing WHERE workspace_id = ?1`
    )
    .bind(workspaceId)
    .first<BillingRow>();
  if (!row) return null;
  const interval = billingIntervalSchema.safeParse(row.interval);
  return {
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    status: row.status,
    interval: interval.success ? interval.data : null,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end === 1,
    updatedAt: row.updated_at,
  };
}

export type BillingBlock = {
  error: string;
  code: typeof BILLING_REQUIRED_ERROR_CODE;
  billingUrl: string;
};

/**
 * Why a workspace may not create new content (a recording or an upload), or `null` when it may.
 * With enforcement off this returns `null` without touching D1, so deploying billing changes
 * nothing until the flag is set. Reads and deletes never call this.
 */
export async function billingBlockForNewContent(
  env: PaperBindings,
  workspaceId: string,
  what: 'recording' | 'upload'
): Promise<BillingBlock | null> {
  if (!isBillingRequired(env)) return null;
  const row = await env.DB.prepare('SELECT status FROM workspace_billing WHERE workspace_id = ?1')
    .bind(workspaceId)
    .first<{ status: string | null }>();
  if (isBillingEntitledStatus(row?.status)) return null;
  const appBase = (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const billingUrl = `${appBase}${workspaceBillingSettingsPath(workspaceId)}`;
  const paused = what === 'recording' ? 'new recordings are paused' : 'new uploads are paused';
  return {
    error: `This workspace doesn't have an active Paper Cloud subscription, so ${paused}. Your existing meetings are still available. Subscribe or update billing at ${billingUrl}`,
    code: BILLING_REQUIRED_ERROR_CODE,
    billingUrl,
  };
}

/**
 * Stores the workspace's Stripe customer unless it already has one, and returns the stored id. Two
 * owners racing to open Checkout both end up on the first customer written.
 */
export async function setWorkspaceStripeCustomer(
  db: D1Database,
  workspaceId: string,
  stripeCustomerId: string,
  now: number
): Promise<string> {
  await db
    .prepare(
      `INSERT INTO workspace_billing (workspace_id, stripe_customer_id, cancel_at_period_end, updated_at)
       VALUES (?1, ?2, 0, ?3)
       ON CONFLICT (workspace_id) DO UPDATE SET
         stripe_customer_id = COALESCE(workspace_billing.stripe_customer_id, excluded.stripe_customer_id),
         updated_at = excluded.updated_at`
    )
    .bind(workspaceId, stripeCustomerId, now)
    .run();
  const row = await db
    .prepare('SELECT stripe_customer_id FROM workspace_billing WHERE workspace_id = ?1')
    .bind(workspaceId)
    .first<{ stripe_customer_id: string | null }>();
  return row?.stripe_customer_id ?? stripeCustomerId;
}

export async function workspaceIdForStripeCustomer(
  db: D1Database,
  stripeCustomerId: string
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT workspace_id FROM workspace_billing WHERE stripe_customer_id = ?1
       ORDER BY updated_at DESC LIMIT 1`
    )
    .bind(stripeCustomerId)
    .first<{ workspace_id: string }>();
  return row?.workspace_id ?? null;
}

type StoredSubscription = {
  subscriptionId: string | null;
  status: string | null;
  syncedAtMs: number | null;
};

type IncomingSubscription = {
  subscriptionId: string;
  status: string;
  syncedAtMs: number;
};

function isEndedStatus(status: string | null): boolean {
  return status === 'canceled' || status === 'incomplete_expired';
}

/**
 * Whether a subscription fetched from Stripe should replace the stored state. Webhooks arrive out of
 * order and are retried, and every sync carries the subscription as fetched at `syncedAtMs`, so:
 * - same subscription: the later fetch wins (an older one is stale);
 * - another subscription of the same workspace (a duplicate Checkout, or a late event for an old
 *   one): a paying subscription always wins, and an ended one never replaces one still in play.
 */
export function shouldApplySubscriptionSync(
  stored: StoredSubscription | null,
  incoming: IncomingSubscription
): boolean {
  if (!stored?.subscriptionId) return true;
  if (stored.subscriptionId === incoming.subscriptionId) {
    return stored.syncedAtMs == null || incoming.syncedAtMs >= stored.syncedAtMs;
  }
  if (isBillingEntitledStatus(incoming.status)) return true;
  if (isBillingEntitledStatus(stored.status)) return false;
  return !isEndedStatus(incoming.status) || stored.status == null || isEndedStatus(stored.status);
}

export type SubscriptionSyncResult = 'applied' | 'skipped' | 'contended';

/**
 * Writes a subscription's state if `shouldApplySubscriptionSync` allows it. The write is a
 * compare-and-set on what was read, so a concurrent sync can't slip in between the check and the write.
 */
export async function syncWorkspaceSubscription(
  db: D1Database,
  body: WorkspaceBillingSyncBody,
  now: number
): Promise<SubscriptionSyncResult> {
  const incoming = {
    subscriptionId: body.stripeSubscriptionId,
    status: body.status,
    syncedAtMs: body.syncedAtMs,
  };
  const values = [
    body.workspaceId,
    body.stripeCustomerId,
    body.stripeSubscriptionId,
    body.status,
    body.interval,
    body.currentPeriodEnd,
    body.cancelAtPeriodEnd ? 1 : 0,
    body.syncedAtMs,
    now,
  ];
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await db
      .prepare(
        'SELECT stripe_subscription_id, status, stripe_synced_at FROM workspace_billing WHERE workspace_id = ?1'
      )
      .bind(body.workspaceId)
      .first<{
        stripe_subscription_id: string | null;
        status: string | null;
        stripe_synced_at: number | null;
      }>();
    const stored = row
      ? {
          subscriptionId: row.stripe_subscription_id,
          status: row.status,
          syncedAtMs: row.stripe_synced_at,
        }
      : null;
    if (!shouldApplySubscriptionSync(stored, incoming)) return 'skipped';
    const res = row
      ? await db
          .prepare(
            `UPDATE workspace_billing SET
               stripe_customer_id = COALESCE(?2, stripe_customer_id),
               stripe_subscription_id = ?3, status = ?4, interval = ?5, current_period_end = ?6,
               cancel_at_period_end = ?7, stripe_synced_at = ?8, updated_at = ?9
             WHERE workspace_id = ?1 AND stripe_subscription_id IS ?10 AND stripe_synced_at IS ?11`
          )
          .bind(...values, row.stripe_subscription_id, row.stripe_synced_at)
          .run()
      : await db
          .prepare(
            `INSERT INTO workspace_billing
               (workspace_id, stripe_customer_id, stripe_subscription_id, status, interval, current_period_end,
                cancel_at_period_end, stripe_synced_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT (workspace_id) DO NOTHING`
          )
          .bind(...values)
          .run();
    if ((res.meta?.changes ?? 0) > 0) return 'applied';
  }
  return 'contended';
}
