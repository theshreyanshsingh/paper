import type Stripe from 'stripe';
import type { BillingInterval, WorkspaceBillingSyncBody } from '@paper/shared';
import { STRIPE_WORKSPACE_METADATA_KEY } from '@/lib/billing/config';

function normalizeInterval(raw: string | null | undefined): BillingInterval | null {
  return raw === 'month' || raw === 'year' ? raw : null;
}

/** The Paper workspace named in Stripe metadata (set by our Checkout), if any. */
export function workspaceIdFromMetadata(
  metadata: Stripe.Metadata | null | undefined
): string | null {
  const v = metadata?.[STRIPE_WORKSPACE_METADATA_KEY]?.trim();
  return v ? v : null;
}

export function stripeId(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

/**
 * The state Paper stores for a workspace, from a subscription as just fetched from Stripe.
 *
 * In the pinned API version the billing period lives on subscription items, so the period end is
 * the latest item's. A scheduled cancellation is either `cancel_at_period_end` or a `cancel_at` date
 * (the customer portal may set either); when the subscription ends by the end of this period that is
 * shown as "cancels on <date>" with the date it actually ends.
 */
export function billingSyncFromSubscription(
  sub: Stripe.Subscription,
  workspaceId: string,
  syncedAtMs: number
): WorkspaceBillingSyncBody {
  const items = sub.items?.data ?? [];
  const periodEnds = items
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n === 'number');
  const periodEnd = periodEnds.length > 0 ? Math.max(...periodEnds) : null;
  const endsThisPeriod =
    sub.status !== 'canceled' &&
    sub.cancel_at != null &&
    (periodEnd == null || sub.cancel_at <= periodEnd);
  const recurring = items[0]?.price?.recurring;
  return {
    workspaceId,
    stripeCustomerId: stripeId(sub.customer),
    stripeSubscriptionId: sub.id,
    status: sub.status,
    // Only Paper's month/year plans map; anything else (or a multi-month count) shows no interval.
    interval:
      recurring && (recurring.interval_count ?? 1) === 1
        ? normalizeInterval(recurring.interval)
        : null,
    currentPeriodEnd: endsThisPeriod ? sub.cancel_at : periodEnd,
    cancelAtPeriodEnd: sub.status !== 'canceled' && (sub.cancel_at_period_end || endsThisPeriod),
    syncedAtMs,
  };
}
