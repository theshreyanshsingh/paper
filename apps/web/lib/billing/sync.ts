import type Stripe from 'stripe';
import { isBillingEntitledStatus, type WorkspaceBillingSyncBody } from '@paper/shared';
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
  /** Every subscription of a Stripe customer, whatever its status. */
  listCustomerSubscriptions: (stripeCustomerId: string) => Promise<Stripe.Subscription[]>;
  findWorkspaceForCustomer: (stripeCustomerId: string) => Promise<string | null>;
  syncWorkspaceBilling: (body: WorkspaceBillingSyncBody) => Promise<WorkerSyncOutcome>;
  now?: () => number;
};

export type SubscriptionSyncResult =
  | { outcome: WorkerSyncOutcome; workspaceId: string; state: WorkspaceBillingSyncBody }
  | { outcome: 'subscription_not_found' | 'no_workspace' };

/**
 * Every subscription of a Stripe customer, any status. A workspace's customer has a handful at most,
 * so one page is enough.
 */
export async function listCustomerSubscriptions(
  stripe: Pick<Stripe, 'subscriptions'>,
  stripeCustomerId: string
): Promise<Stripe.Subscription[]> {
  const page = await stripe.subscriptions.list({
    customer: stripeCustomerId,
    status: 'all',
    limit: 100,
  });
  return page.data;
}

/** The customer's newest active or trialing subscription for this workspace, if any. */
async function payingSubscriptionOfWorkspace(
  stripeCustomerId: string,
  workspaceId: string,
  deps: SubscriptionSyncDeps
): Promise<Stripe.Subscription | null> {
  const paying = (await deps.listCustomerSubscriptions(stripeCustomerId)).filter(
    (s) =>
      isBillingEntitledStatus(s.status) &&
      (workspaceIdFromMetadata(s.metadata) ?? workspaceId) === workspaceId
  );
  paying.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  return paying[0] ?? null;
}

/**
 * Re-fetches a subscription from Stripe and stores its current state on its workspace. Webhook
 * events can be duplicated, stale or out of order, so their payloads are never stored: the
 * subscription as Stripe has it right now is. Safe to run any number of times.
 *
 * The workspace comes from the subscription's metadata (set by our Checkout), else the caller's
 * hint (a Checkout Session's `client_reference_id`), else the workspace that owns the customer.
 *
 * A workspace stores one subscription, but its owner can end up with two (two Checkouts). When this
 * one isn't active or trialing, the customer's newest paying subscription for the workspace is
 * stored instead: otherwise canceling the stored one would mark the workspace unpaid while the other
 * still bills it. (The Worker always lets a paying subscription replace another one.)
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
  const current =
    !isBillingEntitledStatus(sub.status) && customerId
      ? ((await payingSubscriptionOfWorkspace(customerId, workspaceId, deps)) ?? sub)
      : sub;
  const state = billingSyncFromSubscription(current, workspaceId, fetchedAtMs);
  return { outcome: await deps.syncWorkspaceBilling(state), workspaceId, state };
}
