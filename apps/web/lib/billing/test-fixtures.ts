import type Stripe from 'stripe';
import { STRIPE_WORKSPACE_METADATA_KEY } from '@/lib/billing/config';

/** Test-only: a Stripe subscription with the fields Paper reads (API version 2026-11-18.endive). */
export const PERIOD_END = 1_767_225_600;

export function fakeSubscription(
  over: Partial<Omit<Stripe.Subscription, 'items'>> & {
    interval?: string;
    intervalCount?: number;
    periodEnds?: number[];
  } = {}
): Stripe.Subscription {
  const { interval = 'month', intervalCount = 1, periodEnds = [PERIOD_END], ...rest } = over;
  return {
    id: 'sub_123',
    object: 'subscription',
    customer: 'cus_123',
    status: 'active',
    cancel_at: null,
    cancel_at_period_end: false,
    metadata: { [STRIPE_WORKSPACE_METADATA_KEY]: 'ws_1' },
    items: {
      object: 'list',
      has_more: false,
      url: '/v1/subscription_items',
      data: periodEnds.map((end, i) => ({
        id: `si_${i}`,
        object: 'subscription_item',
        current_period_end: end,
        price: { id: 'price_x', recurring: { interval, interval_count: intervalCount } },
      })),
    },
    ...rest,
  } as unknown as Stripe.Subscription;
}
