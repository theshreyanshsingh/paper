import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceBillingSyncBody } from '@paper/shared';
import { POST as webhookRoute } from '@/app/api/billing/webhook/route';
import { STRIPE_API_VERSION } from '@/lib/billing/stripe';
import type { SubscriptionSyncDeps } from '@/lib/billing/sync';
import { handleStripeWebhook } from '@/lib/billing/webhook';
import { fakeSubscription } from '@/lib/billing/test-fixtures';

const SECRET = 'whsec_test_secret';
const stripe = new Stripe('sk_test_dummy', { apiVersion: STRIPE_API_VERSION });

function signed(event: object, secret = SECRET): { rawBody: string; signature: string } {
  const rawBody = JSON.stringify(event);
  return {
    rawBody,
    signature: stripe.webhooks.generateTestHeaderString({ payload: rawBody, secret }),
  };
}

function event(type: string, object: object): object {
  return { id: `evt_${type}`, object: 'event', type, data: { object } };
}

function fakeDeps(sub: Stripe.Subscription | null = fakeSubscription()) {
  const synced: WorkspaceBillingSyncBody[] = [];
  const deps: SubscriptionSyncDeps = {
    retrieveSubscription: vi.fn(async () => sub),
    listCustomerSubscriptions: vi.fn(async () => (sub ? [sub] : [])),
    findWorkspaceForCustomer: vi.fn(async () => null),
    syncWorkspaceBilling: vi.fn(async (body: WorkspaceBillingSyncBody) => {
      synced.push(body);
      return 'applied' as const;
    }),
    now: () => 1_766_000_000_000,
  };
  return { deps, synced };
}

async function handle(
  input: { rawBody: string; signature: string | null },
  deps: SubscriptionSyncDeps
) {
  return handleStripeWebhook({ ...input, webhookSecret: SECRET, webhooks: stripe.webhooks }, deps);
}

describe('webhook signature verification', () => {
  it('rejects a missing, forged, or wrong-secret signature without touching Stripe or the Worker', async () => {
    const { deps } = fakeDeps();
    const body = signed(event('customer.subscription.updated', { id: 'sub_123', metadata: {} }));
    const cases = [
      { rawBody: body.rawBody, signature: null },
      { rawBody: body.rawBody, signature: 't=1,v1=deadbeef' },
      {
        rawBody: body.rawBody,
        signature: signed(JSON.parse(body.rawBody), 'whsec_other').signature,
      },
      // Valid signature, tampered body.
      { rawBody: body.rawBody.replace('sub_123', 'sub_999'), signature: body.signature },
    ];
    for (const c of cases) {
      const res = await handle(c, deps);
      expect(res.status).toBe(400);
    }
    expect(deps.retrieveSubscription).not.toHaveBeenCalled();
    expect(deps.syncWorkspaceBilling).not.toHaveBeenCalled();
  });

  describe('the route', () => {
    beforeEach(() => {
      vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_dummy');
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function post(rawBody: string, signature?: string): Promise<Response> {
      return webhookRoute(
        new Request('http://localhost/api/billing/webhook', {
          method: 'POST',
          headers: signature ? { 'stripe-signature': signature } : {},
          body: rawBody,
        })
      );
    }

    it('answers 400 to an unsigned or badly signed request', async () => {
      const body = signed(event('checkout.session.completed', { mode: 'payment' }));
      expect((await post(body.rawBody)).status).toBe(400);
      expect((await post(body.rawBody, 't=1,v1=deadbeef')).status).toBe(400);
      const ignored = await post(body.rawBody, body.signature);
      expect(ignored.status).toBe(200);
      expect(await ignored.json()).toEqual({
        received: true,
        ignored: 'checkout.session.completed',
      });
    });

    it('does not exist when billing is off (no STRIPE_SECRET_KEY)', async () => {
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      const body = signed(event('customer.subscription.updated', { id: 'sub_123' }));
      expect((await post(body.rawBody, body.signature)).status).toBe(404);
    });
  });
});

describe('webhook handling', () => {
  it('stores the subscription as re-fetched from Stripe, not as the event payload says', async () => {
    const { deps, synced } = fakeDeps(fakeSubscription({ status: 'canceled' }));
    // A stale `updated` event that still says active, delivered after the cancellation.
    const stale = event('customer.subscription.updated', {
      id: 'sub_123',
      status: 'active',
      metadata: { paper_workspace_id: 'ws_1' },
    });
    const res = await handle(signed(stale), deps);
    expect(res).toEqual({ status: 200, body: { received: true, outcome: 'applied' } });
    expect(deps.retrieveSubscription).toHaveBeenCalledWith('sub_123');
    expect(synced).toEqual([expect.objectContaining({ workspaceId: 'ws_1', status: 'canceled' })]);
  });

  it('attributes a completed checkout to its client_reference_id', async () => {
    const { deps, synced } = fakeDeps(fakeSubscription({ metadata: {} }));
    const completed = event('checkout.session.completed', {
      mode: 'subscription',
      subscription: 'sub_123',
      client_reference_id: 'ws_from_checkout',
      metadata: {},
    });
    await handle(signed(completed), deps);
    expect(synced).toEqual([
      expect.objectContaining({ workspaceId: 'ws_from_checkout', stripeSubscriptionId: 'sub_123' }),
    ]);
  });

  it('syncs the subscription behind a failed invoice, finding the workspace by customer', async () => {
    const { deps, synced } = fakeDeps(fakeSubscription({ metadata: {}, status: 'past_due' }));
    deps.findWorkspaceForCustomer = vi.fn(async () => 'ws_by_customer');
    const failed = event('invoice.payment_failed', {
      parent: {
        type: 'subscription_details',
        subscription_details: { subscription: 'sub_123', metadata: null },
      },
    });
    await handle(signed(failed), deps);
    expect(deps.findWorkspaceForCustomer).toHaveBeenCalledWith('cus_123');
    expect(synced).toEqual([
      expect.objectContaining({ workspaceId: 'ws_by_customer', status: 'past_due' }),
    ]);

    // Older webhook API versions put the subscription on the invoice itself.
    await handle(signed(event('invoice.payment_failed', { subscription: 'sub_legacy' })), deps);
    expect(deps.retrieveSubscription).toHaveBeenLastCalledWith('sub_legacy');
  });

  it('acknowledges events it cannot attribute, and ignores unrelated ones', async () => {
    const { deps } = fakeDeps(fakeSubscription({ metadata: {} }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const orphan = await handle(
      signed(event('customer.subscription.deleted', { id: 'sub_123', metadata: {} })),
      deps
    );
    expect(orphan).toEqual({ status: 200, body: { received: true, outcome: 'no_workspace' } });
    expect(deps.syncWorkspaceBilling).not.toHaveBeenCalled();
    warn.mockRestore();

    const unrelated = await handle(signed(event('customer.created', { id: 'cus_1' })), deps);
    expect(unrelated).toEqual({
      status: 200,
      body: { received: true, ignored: 'customer.created' },
    });
  });

  it('throws (so the route answers 5xx and Stripe retries) when Stripe or the Worker fails', async () => {
    const { deps } = fakeDeps();
    deps.syncWorkspaceBilling = vi.fn(async () => {
      throw new Error('Worker billing sync failed (503)');
    });
    const ev = signed(event('customer.subscription.updated', { id: 'sub_123', metadata: {} }));
    await expect(handle(ev, deps)).rejects.toThrow('503');
  });
});

describe('two subscriptions on one workspace (two Checkouts)', () => {
  const ws1 = { paper_workspace_id: 'ws_1' };
  const deleted = (id: string) =>
    signed(event('customer.subscription.deleted', { id, metadata: ws1 }));

  it('stores the one still paying when the other is canceled, instead of marking the workspace canceled', async () => {
    const canceled = fakeSubscription({ id: 'sub_b', created: 200, status: 'canceled' });
    const stillPaying = fakeSubscription({ id: 'sub_a', created: 100, interval: 'year' });
    const { deps, synced } = fakeDeps(canceled);
    deps.listCustomerSubscriptions = vi.fn(async () => [canceled, stillPaying]);
    const res = await handle(deleted('sub_b'), deps);
    expect(res).toEqual({ status: 200, body: { received: true, outcome: 'applied' } });
    expect(deps.retrieveSubscription).toHaveBeenCalledWith('sub_b');
    expect(deps.listCustomerSubscriptions).toHaveBeenCalledWith('cus_123');
    expect(synced).toEqual([
      expect.objectContaining({
        workspaceId: 'ws_1',
        stripeSubscriptionId: 'sub_a',
        status: 'active',
        interval: 'year',
      }),
    ]);
  });

  it("picks the newest paying one, and never another workspace's", async () => {
    const canceled = fakeSubscription({ id: 'sub_c', created: 300, status: 'past_due' });
    const { deps, synced } = fakeDeps(canceled);
    deps.listCustomerSubscriptions = vi.fn(async () => [
      fakeSubscription({ id: 'sub_other_ws', created: 400, metadata: { paper_workspace_id: 'ws_2' } }),
      fakeSubscription({ id: 'sub_old', created: 100, status: 'trialing' }),
      fakeSubscription({ id: 'sub_new', created: 200, metadata: {} }),
      canceled,
    ]);
    await handle(deleted('sub_c'), deps);
    expect(synced).toEqual([expect.objectContaining({ stripeSubscriptionId: 'sub_new' })]);
  });

  it('stores the fetched subscription when none is paying, and skips the lookup when it is', async () => {
    const canceled = fakeSubscription({ id: 'sub_b', status: 'canceled' });
    const { deps, synced } = fakeDeps(canceled);
    deps.listCustomerSubscriptions = vi.fn(async () => [
      canceled,
      fakeSubscription({ id: 'sub_a', status: 'incomplete_expired' }),
    ]);
    await handle(deleted('sub_b'), deps);
    expect(synced).toEqual([
      expect.objectContaining({ stripeSubscriptionId: 'sub_b', status: 'canceled' }),
    ]);

    const active = fakeDeps(fakeSubscription({ id: 'sub_a' }));
    await handle(
      signed(event('customer.subscription.updated', { id: 'sub_a', metadata: ws1 })),
      active.deps
    );
    expect(active.deps.listCustomerSubscriptions).not.toHaveBeenCalled();
    expect(active.synced).toEqual([expect.objectContaining({ stripeSubscriptionId: 'sub_a' })]);
  });
});
