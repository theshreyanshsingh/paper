import type Stripe from 'stripe';
import type { WorkspaceBillingState, WorkspaceBillingSyncBody } from '@paper/shared';
import { postInternalResult } from '@/lib/workspace-api';
import {
  listCustomerSubscriptions,
  type SubscriptionSyncDeps,
  type WorkerSyncOutcome,
} from '@/lib/billing/sync';

/** Worker client for `/v1/internal/billing/*` (workspace_billing in D1). */

export type WorkerResult<T> = { ok: true; data: T } | { ok: false; status: number; body: unknown };

export type WorkspaceBillingSnapshot = {
  workspaceId: string;
  workspaceName: string;
  viewerRole: string;
  /** `PAPER_BILLING_REQUIRED` on the Worker: unpaid workspaces can't start recordings. */
  billingRequired: boolean;
  billing: WorkspaceBillingState | null;
};

export function fetchWorkspaceBilling(input: {
  webUserId: string;
  workspaceId: string;
  /** Worker answers 403 unless the user owns the workspace. */
  requireOwner?: boolean;
}): Promise<WorkerResult<WorkspaceBillingSnapshot>> {
  return postInternalResult<WorkspaceBillingSnapshot>('/v1/internal/billing/get', input);
}

export function storeWorkspaceStripeCustomer(input: {
  webUserId: string;
  workspaceId: string;
  stripeCustomerId: string;
}): Promise<WorkerResult<{ stripeCustomerId: string }>> {
  return postInternalResult<{ stripeCustomerId: string }>(
    '/v1/internal/billing/set-customer',
    input
  );
}

/**
 * `code` in the Worker's 404 when the workspace doesn't exist (`WORKSPACE_NOT_FOUND_CODE` in
 * apps/workers/src/lib/workspace-billing.ts). Any other 404, such as a Worker without the billing
 * routes, is a failure: it throws, so the Stripe webhook answers 5xx and Stripe redelivers it.
 */
const WORKSPACE_NOT_FOUND_CODE = 'workspace_not_found';

function isWorkspaceNotFound(res: { status: number; body: unknown }): boolean {
  if (res.status !== 404 || !res.body || typeof res.body !== 'object') return false;
  return (res.body as { code?: unknown }).code === WORKSPACE_NOT_FOUND_CODE;
}

export async function syncWorkspaceBillingToWorker(
  body: WorkspaceBillingSyncBody
): Promise<WorkerSyncOutcome> {
  const res = await postInternalResult<{ ok: true; applied: boolean }>(
    '/v1/internal/billing/sync',
    body
  );
  if (res.ok) return res.data.applied ? 'applied' : 'skipped';
  if (isWorkspaceNotFound(res)) return 'workspace_not_found';
  throw new Error(`Worker billing sync failed (${res.status})`);
}

export async function findWorkspaceForStripeCustomer(
  stripeCustomerId: string
): Promise<string | null> {
  const res = await postInternalResult<{ workspaceId: string }>(
    '/v1/internal/billing/lookup-customer',
    {
      stripeCustomerId,
    }
  );
  if (res.ok) return res.data.workspaceId;
  if (isWorkspaceNotFound(res)) return null;
  throw new Error(`Worker billing lookup failed (${res.status})`);
}

/** The Worker calls billing actions need, as one object (swapped for fakes in tests). */
export const liveBillingWorker = {
  fetchBilling: fetchWorkspaceBilling,
  storeCustomer: storeWorkspaceStripeCustomer,
};
export type BillingWorkerDeps = typeof liveBillingWorker;

function isStripeNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { statusCode?: unknown }).statusCode === 404
  );
}

export function liveSubscriptionSyncDeps(stripe: Stripe): SubscriptionSyncDeps {
  return {
    retrieveSubscription: async (subscriptionId) => {
      try {
        return await stripe.subscriptions.retrieve(subscriptionId);
      } catch (error) {
        if (isStripeNotFound(error)) return null;
        throw error;
      }
    },
    listCustomerSubscriptions: (stripeCustomerId) =>
      listCustomerSubscriptions(stripe, stripeCustomerId),
    findWorkspaceForCustomer: findWorkspaceForStripeCustomer,
    syncWorkspaceBilling: syncWorkspaceBillingToWorker,
  };
}
