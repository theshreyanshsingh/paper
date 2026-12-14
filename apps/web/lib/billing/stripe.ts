import Stripe from 'stripe';

/**
 * Stripe API version this integration is written against. stripe-node types only describe the API
 * version the installed package was released for, so the pin must equal that version: upgrading
 * `stripe` to a new major fails typecheck here until the code is reviewed for the new version.
 */
export const STRIPE_API_VERSION = '2026-11-18.endive' satisfies Stripe.LatestApiVersion;

let client: Stripe | null = null;

/** Server-only Stripe client. Callers check `isBillingEnabled()` first. */
export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY is not set');
  }
  if (!client) {
    client = new Stripe(key, {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
      appInfo: { name: 'Paper' },
    });
  }
  return client;
}
