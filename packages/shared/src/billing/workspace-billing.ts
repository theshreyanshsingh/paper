import { z } from 'zod';

/**
 * Paper Cloud: one plan with every feature, billed per workspace (see docs/billing.md). The amounts
 * here are display labels; the charged prices are the Stripe prices the web app is configured with.
 */
export const PAPER_CLOUD_PLAN = {
  name: 'Paper Cloud',
  month: { amountUsd: 12, label: '$12/month', shortLabel: '$12/mo' },
  year: { amountUsd: 120, label: '$120/year', shortLabel: '$120/yr' },
} as const;

export const billingIntervalSchema = z.enum(['month', 'year']);
export type BillingInterval = z.infer<typeof billingIntervalSchema>;

/** Stripe subscription statuses that pay for a workspace. Only these pass enforcement. */
export function isBillingEntitledStatus(status: string | null | undefined): boolean {
  return status === 'active' || status === 'trialing';
}

/**
 * Statuses of a subscription the owner still manages in the Stripe customer portal (update the card,
 * switch interval, cancel). Starting a second Checkout for such a workspace would double-bill it.
 * `incomplete` is left out: it expires on its own, and a fresh Checkout is how the owner retries.
 */
export function isBillingManagedStatus(status: string | null | undefined): boolean {
  return (
    status === 'active' ||
    status === 'trialing' ||
    status === 'past_due' ||
    status === 'unpaid' ||
    status === 'paused'
  );
}

/**
 * Only the workspace owner starts Checkout or opens the billing portal. Admins manage people, not
 * the card on file (the owner role can't be removed or demoted by them).
 */
export function canManageWorkspaceBilling(role: string | null | undefined): boolean {
  return role === 'owner';
}

/** `code` in the Worker's 402 response when enforcement blocks a new recording or upload. */
export const BILLING_REQUIRED_ERROR_CODE = 'billing_required' as const;

/** Workspace settings, opened on the Billing section. */
export function workspaceBillingSettingsPath(workspaceId: string, plan?: BillingInterval): string {
  const base = `/w/${encodeURIComponent(workspaceId)}/settings?section=billing`;
  return plan ? `${base}&plan=${plan}` : base;
}

/** `?interval=` / `?plan=` from a link (`monthly`/`month`, `yearly`/`year`), else undefined. */
export function parseBillingIntervalParam(value: unknown): BillingInterval | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  if (v === 'month' || v === 'monthly') return 'month';
  if (v === 'year' || v === 'yearly' || v === 'annual') return 'year';
  return undefined;
}

/** Billing state stored for a workspace (`billing` in `POST /v1/internal/billing/get`). */
export type WorkspaceBillingState = {
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /** Raw Stripe subscription status; `null` when the workspace never subscribed. */
  status: string | null;
  interval: BillingInterval | null;
  /** Unix seconds: renewal date, or the scheduled end when the subscription is set to cancel. */
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  updatedAt: number | null;
};

/** Body of `POST /v1/internal/billing/sync`: a subscription as just fetched from Stripe. */
export const workspaceBillingSyncBodySchema = z.object({
  workspaceId: z.string().min(1).max(128),
  stripeCustomerId: z.string().min(1).max(255).nullable(),
  stripeSubscriptionId: z.string().min(1).max(255),
  status: z.string().min(1).max(64),
  interval: billingIntervalSchema.nullable(),
  currentPeriodEnd: z.number().int().nonnegative().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  /** When the subscription was fetched from Stripe (Unix ms); older fetches never overwrite newer ones. */
  syncedAtMs: z.number().int().nonnegative(),
});
export type WorkspaceBillingSyncBody = z.infer<typeof workspaceBillingSyncBodySchema>;
