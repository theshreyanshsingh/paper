import type { BillingInterval } from '@paper/shared';

/** The env vars these helpers read; `process.env` by default, a plain object in tests. */
type Env = Partial<Record<string, string | undefined>>;

/**
 * Paper Cloud billing switch (docs/billing.md). Off unless `STRIPE_SECRET_KEY` is set: self-hosted
 * installs get no billing UI, routes or Stripe calls. Enforcement is separate (`PAPER_BILLING_REQUIRED`
 * on the Worker).
 */
export function isBillingEnabled(env: Env = process.env): boolean {
  return Boolean(env.STRIPE_SECRET_KEY?.trim());
}

/** Stripe price id for the Paper Cloud plan at this interval, or `null` when not configured. */
export function stripePriceIdFor(interval: BillingInterval, env: Env = process.env): string | null {
  const raw = interval === 'month' ? env.STRIPE_PRICE_CLOUD_MONTHLY : env.STRIPE_PRICE_CLOUD_YEARLY;
  return raw?.trim() || null;
}

/** Public origin for Stripe return URLs: the configured app URL, else the request's own origin. */
export function appBaseUrl(requestUrl: string, env: Env = process.env): string {
  const configured = env.AUTH_URL?.trim() || env.NEXT_PUBLIC_APP_URL?.trim();
  return (configured || new URL(requestUrl).origin).replace(/\/+$/, '');
}

/** Metadata key on Stripe customers, Checkout Sessions and subscriptions naming the Paper workspace. */
export const STRIPE_WORKSPACE_METADATA_KEY = 'paper_workspace_id';
