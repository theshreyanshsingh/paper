import type Stripe from 'stripe';
import { stripeId, workspaceIdFromMetadata } from '@/lib/billing/subscription-state';
import { syncStripeSubscription, type SubscriptionSyncDeps } from '@/lib/billing/sync';

/** Events Paper acts on (enable these on the webhook endpoint; see docs/billing.md). */
export const STRIPE_WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.payment_failed',
] as const;

/** The subscription an event is about, and the workspace the event itself names (if any). */
export function subscriptionRefFromEvent(
  event: Stripe.Event
): { subscriptionId: string; workspaceIdHint: string | null } | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const subscriptionId =
        session.mode === 'subscription' ? stripeId(session.subscription) : null;
      if (!subscriptionId) return null;
      return {
        subscriptionId,
        workspaceIdHint:
          session.client_reference_id?.trim() || workspaceIdFromMetadata(session.metadata),
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const sub = event.data.object;
      return { subscriptionId: sub.id, workspaceIdHint: workspaceIdFromMetadata(sub.metadata) };
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object;
      const details = invoice.parent?.subscription_details;
      // Endpoints on API versions before 2025-03-31 send `invoice.subscription` instead of `parent`.
      const legacy = (invoice as { subscription?: string | { id: string } | null }).subscription;
      const subscriptionId = stripeId(details?.subscription) ?? stripeId(legacy);
      if (!subscriptionId) return null;
      return { subscriptionId, workspaceIdHint: workspaceIdFromMetadata(details?.metadata) };
    }
    default:
      return null;
  }
}

export type StripeWebhookResponse = { status: number; body: Record<string, unknown> };

/**
 * Verifies a Stripe webhook against the raw request body and syncs the subscription it concerns.
 * 400 for a missing or bad signature; 200 once handled or deliberately ignored. Failures to reach
 * Stripe or the Worker throw, so the route answers 5xx and Stripe redelivers later.
 */
export async function handleStripeWebhook(
  input: {
    rawBody: string;
    signature: string | null;
    webhookSecret: string;
    webhooks: Pick<Stripe['webhooks'], 'constructEvent'>;
  },
  deps: SubscriptionSyncDeps
): Promise<StripeWebhookResponse> {
  if (!input.signature) {
    return { status: 400, body: { error: 'Missing Stripe-Signature header' } };
  }
  let event: Stripe.Event;
  try {
    event = input.webhooks.constructEvent(input.rawBody, input.signature, input.webhookSecret);
  } catch {
    return { status: 400, body: { error: 'Invalid Stripe signature' } };
  }
  const ref = subscriptionRefFromEvent(event);
  if (!ref) {
    return { status: 200, body: { received: true, ignored: event.type } };
  }
  const result = await syncStripeSubscription(ref.subscriptionId, ref.workspaceIdHint, deps);
  if (
    result.outcome === 'no_workspace' ||
    result.outcome === 'workspace_not_found' ||
    result.outcome === 'subscription_not_found'
  ) {
    // Nothing to retry: acknowledge so Stripe stops redelivering, and leave a trail.
    console.warn('[billing/webhook] subscription not attributable', {
      eventId: event.id,
      type: event.type,
      subscriptionId: ref.subscriptionId,
      outcome: result.outcome,
    });
  }
  return { status: 200, body: { received: true, outcome: result.outcome } };
}
