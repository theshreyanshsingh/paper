import { NextResponse } from 'next/server';
import { isBillingEnabled } from '@/lib/billing/config';
import { getStripe } from '@/lib/billing/stripe';
import { handleStripeWebhook } from '@/lib/billing/webhook';
import { liveSubscriptionSyncDeps } from '@/lib/billing/worker';

// Signature verification needs the exact raw body and Node's crypto.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Stripe webhook endpoint for Paper Cloud billing (events listed in docs/billing.md). */
export async function POST(req: Request): Promise<NextResponse> {
  if (!isBillingEnabled()) {
    return NextResponse.json({ error: 'Billing is not enabled' }, { status: 404 });
  }
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    console.error('[billing/webhook] STRIPE_WEBHOOK_SECRET is not set');
    return NextResponse.json({ error: 'Webhook is not configured' }, { status: 503 });
  }
  const rawBody = await req.text();
  const stripe = getStripe();
  try {
    const out = await handleStripeWebhook(
      {
        rawBody,
        signature: req.headers.get('stripe-signature'),
        webhookSecret,
        webhooks: stripe.webhooks,
      },
      liveSubscriptionSyncDeps(stripe)
    );
    return NextResponse.json(out.body, { status: out.status });
  } catch (error) {
    // Stripe or the Worker failed: answer 5xx so Stripe redelivers the event later.
    console.error(
      '[billing/webhook] handling failed',
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 });
  }
}
