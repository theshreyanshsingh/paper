import type Stripe from 'stripe';
import type { WorkspaceBillingSyncBody } from '@paper/shared';
import {
  billingSyncFromSubscription,
  stripeId,
  workspaceIdFromMetadata,
} from '@/lib/billing/subscription-state';

/** What the Worker did with a sync (`POST /v1/internal/billing/sync`). */
export type WorkerSyncOutcome = 'applied' | 'skipped' | 'workspace_not_found';

export type SubscriptionSyncDeps = {
  /** The subscription as Stripe has it now, or `null` if Stripe doesn't know it. */
  retrieveSubscription: (subscriptionId: string) => Promise<Stripe.Subscription | null>;
  findWorkspaceForCustomer: (stripeCustomerId: string) => Promise<string | null>;
  syncWorkspaceBilling: (body: WorkspaceBillingSyncBody) => Promise<WorkerSyncOutcome>;
  now?: () => number;
};

export type SubscriptionSyncResult =
  | { outcome: WorkerSyncOutcome; workspaceId: string; state: WorkspaceBillingSyncBody }
  | { outcome: 'subscription_not_found' | 'no_workspace' };

/**
 * Re-fetches a subscription from Stripe and stores its current state on its workspace. Webhook
 * events can be duplicated, stale or out of order, so their payloads are never stored: the
 * subscription as Stripe has it right now is. Safe to run any number of times.
 *
 * The workspace comes from the subscription's metadata (set by our Checkout), else the caller's
 * hint (a Checkout Session's `client_reference_id`), else the workspace that owns the customer.
 */
export async function syncStripeSubscription(
  subscriptionId: string,
  workspaceIdHint: string | null,
  deps: SubscriptionSyncDeps
): Promise<SubscriptionSyncResult> {
  // Taken before the fetch: the response reflects Stripe's state at this time or later.
  const fetchedAtMs = (deps.now ?? Date.now)();
  const sub = await deps.retrieveSubscription(subscriptionId);
  if (!sub) return { outcome: 'subscription_not_found' };
  const customerId = stripeId(sub.customer);
  const workspaceId =
    workspaceIdFromMetadata(sub.metadata) ??
    workspaceIdHint ??
    (customerId ? await deps.findWorkspaceForCustomer(customerId) : null);
  if (!workspaceId) return { outcome: 'no_workspace' };
  const state = billingSyncFromSubscription(sub, workspaceId, fetchedAtMs);
  return { outcome: await deps.syncWorkspaceBilling(state), workspaceId, state };
}
