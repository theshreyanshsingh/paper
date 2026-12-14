import { describe, expect, it } from 'vitest';
import {
  billingSyncFromSubscription,
  workspaceIdFromMetadata,
} from '@/lib/billing/subscription-state';
import { fakeSubscription, PERIOD_END } from '@/lib/billing/test-fixtures';

const SYNCED_AT = 1_766_000_000_000;

describe('billingSyncFromSubscription', () => {
  it('maps an active monthly subscription', () => {
    expect(billingSyncFromSubscription(fakeSubscription(), 'ws_1', SYNCED_AT)).toEqual({
      workspaceId: 'ws_1',
      stripeCustomerId: 'cus_123',
      stripeSubscriptionId: 'sub_123',
      status: 'active',
      interval: 'month',
      currentPeriodEnd: PERIOD_END,
      cancelAtPeriodEnd: false,
      syncedAtMs: SYNCED_AT,
    });
  });

  it('maps yearly, trialing, and an expanded customer object', () => {
    const sub = fakeSubscription({
      interval: 'year',
      status: 'trialing',
      customer: { id: 'cus_obj', object: 'customer' } as never,
    });
    expect(billingSyncFromSubscription(sub, 'ws_1', SYNCED_AT)).toMatchObject({
      interval: 'year',
      status: 'trialing',
      stripeCustomerId: 'cus_obj',
    });
  });

  it('keeps statuses as Stripe reports them, including ones that are not paid', () => {
    for (const status of [
      'past_due',
      'unpaid',
      'incomplete',
      'incomplete_expired',
      'paused',
    ] as const) {
      expect(
        billingSyncFromSubscription(fakeSubscription({ status }), 'ws_1', SYNCED_AT).status
      ).toBe(status);
    }
  });

  it('treats cancel_at_period_end and a cancel_at within the period as "cancels at period end"', () => {
    const atPeriodEnd = billingSyncFromSubscription(
      fakeSubscription({ cancel_at_period_end: true }),
      'ws_1',
      SYNCED_AT
    );
    expect(atPeriodEnd).toMatchObject({ cancelAtPeriodEnd: true, currentPeriodEnd: PERIOD_END });

    // The customer portal may schedule the end with `cancel_at` instead.
    const cancelAt = billingSyncFromSubscription(
      fakeSubscription({ cancel_at: PERIOD_END }),
      'ws_1',
      SYNCED_AT
    );
    expect(cancelAt).toMatchObject({ cancelAtPeriodEnd: true, currentPeriodEnd: PERIOD_END });

    const early = billingSyncFromSubscription(
      fakeSubscription({ cancel_at: PERIOD_END - 86_400 }),
      'ws_1',
      SYNCED_AT
    );
    expect(early).toMatchObject({ cancelAtPeriodEnd: true, currentPeriodEnd: PERIOD_END - 86_400 });

    // A cancellation after this period: it still renews once, so not "at period end".
    const later = billingSyncFromSubscription(
      fakeSubscription({ cancel_at: PERIOD_END + 86_400 }),
      'ws_1',
      SYNCED_AT
    );
    expect(later).toMatchObject({ cancelAtPeriodEnd: false, currentPeriodEnd: PERIOD_END });
  });

  it('reports a canceled subscription as ended, not "cancels at period end"', () => {
    const sub = fakeSubscription({
      status: 'canceled',
      cancel_at_period_end: true,
      cancel_at: PERIOD_END,
    });
    expect(billingSyncFromSubscription(sub, 'ws_1', SYNCED_AT)).toMatchObject({
      status: 'canceled',
      cancelAtPeriodEnd: false,
      currentPeriodEnd: PERIOD_END,
    });
  });

  it('uses the latest item period end, and no interval for prices that are not monthly or yearly', () => {
    const multi = fakeSubscription({ periodEnds: [PERIOD_END - 10, PERIOD_END] });
    expect(billingSyncFromSubscription(multi, 'ws_1', SYNCED_AT).currentPeriodEnd).toBe(PERIOD_END);
    expect(
      billingSyncFromSubscription(fakeSubscription({ interval: 'week' }), 'ws_1', SYNCED_AT)
        .interval
    ).toBeNull();
    expect(
      billingSyncFromSubscription(
        fakeSubscription({ interval: 'month', intervalCount: 3 }),
        'ws_1',
        SYNCED_AT
      ).interval
    ).toBeNull();
    const noItems = fakeSubscription({ periodEnds: [] });
    expect(billingSyncFromSubscription(noItems, 'ws_1', SYNCED_AT)).toMatchObject({
      interval: null,
      currentPeriodEnd: null,
    });
  });
});

describe('workspaceIdFromMetadata', () => {
  it('reads the Paper workspace key only', () => {
    expect(workspaceIdFromMetadata({ paper_workspace_id: ' ws_9 ' })).toBe('ws_9');
    expect(workspaceIdFromMetadata({ workspaceId: 'ws_9' })).toBeNull();
    expect(workspaceIdFromMetadata(null)).toBeNull();
  });
});
