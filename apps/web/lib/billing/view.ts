import { canManageWorkspaceBilling, type BillingInterval } from '@paper/shared';
import type { WorkspaceBillingSnapshot } from '@/lib/billing/worker';

/** What the Billing settings section renders. Stripe ids stay on the server. */
export type WorkspaceBillingView = {
  isOwner: boolean;
  /** Enforcement is on: without an active or trialing subscription, new recordings are blocked. */
  billingRequired: boolean;
  status: string | null;
  interval: BillingInterval | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  /** A Stripe customer exists, so the portal (card, invoices, cancel) can open. */
  hasBillingAccount: boolean;
};

export function billingViewFromSnapshot(snapshot: WorkspaceBillingSnapshot): WorkspaceBillingView {
  const b = snapshot.billing;
  return {
    isOwner: canManageWorkspaceBilling(snapshot.viewerRole),
    billingRequired: snapshot.billingRequired,
    status: b?.status ?? null,
    interval: b?.interval ?? null,
    currentPeriodEnd: b?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: b?.cancelAtPeriodEnd ?? false,
    hasBillingAccount: Boolean(b?.stripeCustomerId),
  };
}
