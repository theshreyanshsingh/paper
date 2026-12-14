import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { canManageWorkspaceBilling, type WorkspaceBillingState } from '@paper/shared';
import {
  OWNER_ONLY_MESSAGE,
  createWorkspaceCheckout,
  createWorkspacePortal,
  syncWorkspaceCheckoutReturn,
} from '@/lib/billing/actions';
import { appBaseUrl, isBillingEnabled, stripePriceIdFor } from '@/lib/billing/config';
import type { SubscriptionSyncDeps } from '@/lib/billing/sync';
import type {
  BillingWorkerDeps,
  WorkerResult,
  WorkspaceBillingSnapshot,
} from '@/lib/billing/worker';
import { fakeSubscription } from '@/lib/billing/test-fixtures';

const BASE = 'https://paper.example';

function snapshot(
  viewerRole: string,
  billing: Partial<WorkspaceBillingState> | null = null
): WorkspaceBillingSnapshot {
  return {
    workspaceId: 'ws_1',
    workspaceName: 'Acme',
    viewerRole,
    billingRequired: false,
    billing: billing
      ? {
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          status: null,
          interval: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          updatedAt: 1,
          ...billing,
        }
      : null,
  };
}

/** A Worker that answers like the real one: 403 for non-owners when `requireOwner` is set. */
function fakeWorker(
  role: string,
  billing: Partial<WorkspaceBillingState> | null = null,
  opts: { enforcesOwner?: boolean } = {}
) {
  const enforcesOwner = opts.enforcesOwner ?? true;
  const worker = {
    fetchBilling: vi.fn(
      async (input: {
        requireOwner?: boolean;
      }): Promise<WorkerResult<WorkspaceBillingSnapshot>> => {
        if (input.requireOwner && enforcesOwner && role !== 'owner')
          return { ok: false, status: 403, body: {} };
        return { ok: true, data: snapshot(role, billing) };
      }
    ),
    storeCustomer: vi.fn(
      async (input: {
        stripeCustomerId: string;
      }): Promise<WorkerResult<{ stripeCustomerId: string }>> => ({
        ok: true,
        data: { stripeCustomerId: input.stripeCustomerId },
      })
    ),
  };
  return worker as typeof worker & BillingWorkerDeps;
}

function fakeStripe() {
  return {
    customers: { create: vi.fn(async () => ({ id: 'cus_new' })) },
    subscriptions: {
      list: vi.fn(async (): Promise<{ data: Stripe.Subscription[] }> => ({ data: [] })),
    },
    checkout: {
      sessions: {
        create: vi.fn(async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' })),
        retrieve: vi.fn(async () => ({
          client_reference_id: 'ws_1',
          metadata: {},
          subscription: 'sub_123',
        })),
      },
    },
    billingPortal: {
      sessions: { create: vi.fn(async () => ({ url: 'https://billing.stripe.com/p/session/x' })) },
    },
  };
}

const asStripe = (s: ReturnType<typeof fakeStripe>) => s as unknown as Stripe;

const checkoutInput = {
  webUserId: 'web_1',
  email: 'owner@example.com',
  workspaceId: 'ws_1',
  interval: 'month' as const,
  priceId: 'price_monthly',
  baseUrl: BASE,
};

describe('owner-only billing', () => {
  it('lets only the owner role manage billing', () => {
    expect(canManageWorkspaceBilling('owner')).toBe(true);
    for (const role of ['admin', 'member', 'viewer', '', null, undefined]) {
      expect(canManageWorkspaceBilling(role)).toBe(false);
    }
  });

  it('refuses checkout and the portal to admins, members and viewers, without calling Stripe', async () => {
    for (const role of ['admin', 'member', 'viewer']) {
      const stripe = fakeStripe();
      const worker = fakeWorker(role, { stripeCustomerId: 'cus_1' });
      const checkout = await createWorkspaceCheckout(checkoutInput, {
        worker,
        stripe: asStripe(stripe),
      });
      expect(checkout).toEqual({ ok: false, status: 403, error: OWNER_ONLY_MESSAGE });
      const portal = await createWorkspacePortal(
        { webUserId: 'web_1', workspaceId: 'ws_1', baseUrl: BASE },
        { worker, stripe: asStripe(stripe) }
      );
      expect(portal).toEqual({ ok: false, status: 403, error: OWNER_ONLY_MESSAGE });
      const sync = await syncWorkspaceCheckoutReturn(
        { webUserId: 'web_1', workspaceId: 'ws_1', checkoutSessionId: 'cs_test_1' },
        { worker, stripe: asStripe(stripe), subscriptions: {} as SubscriptionSyncDeps }
      );
      expect(sync).toEqual({ ok: false, status: 403, error: OWNER_ONLY_MESSAGE });
      expect(stripe.customers.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
      expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    }
  });

  it('still refuses a non-owner if the Worker returned their snapshot anyway', async () => {
    const stripe = fakeStripe();
    const worker = fakeWorker('admin', null, { enforcesOwner: false });
    const res = await createWorkspaceCheckout(checkoutInput, { worker, stripe: asStripe(stripe) });
    expect(res).toEqual({ ok: false, status: 403, error: OWNER_ONLY_MESSAGE });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe('createWorkspaceCheckout', () => {
  it('creates and stores a customer for the workspace, then a subscription Checkout Session', async () => {
    const stripe = fakeStripe();
    const worker = fakeWorker('owner');
    const res = await createWorkspaceCheckout(checkoutInput, { worker, stripe: asStripe(stripe) });
    expect(res).toEqual({ ok: true, data: { url: 'https://checkout.stripe.com/c/pay/cs_test_1' } });
    expect(stripe.customers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'owner@example.com',
        metadata: { paper_workspace_id: 'ws_1' },
      })
    );
    expect(worker.storeCustomer).toHaveBeenCalledWith({
      webUserId: 'web_1',
      workspaceId: 'ws_1',
      stripeCustomerId: 'cus_new',
    });
    // A customer created just now has no subscriptions to look for.
    expect(stripe.subscriptions.list).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
      mode: 'subscription',
      customer: 'cus_new',
      line_items: [{ price: 'price_monthly', quantity: 1 }],
      client_reference_id: 'ws_1',
      metadata: { paper_workspace_id: 'ws_1' },
      subscription_data: { metadata: { paper_workspace_id: 'ws_1' } },
      allow_promotion_codes: true,
      success_url: `${BASE}/w/ws_1/settings?section=billing&checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE}/w/ws_1/settings?section=billing&checkout=canceled`,
    });
  });

  it("reuses the workspace's Stripe customer, including one a concurrent checkout stored first", async () => {
    const stripe = fakeStripe();
    const existing = fakeWorker('owner', { stripeCustomerId: 'cus_existing', status: 'canceled' });
    await createWorkspaceCheckout(checkoutInput, { worker: existing, stripe: asStripe(stripe) });
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.subscriptions.list).toHaveBeenCalledWith({
      customer: 'cus_existing',
      status: 'all',
      limit: 100,
    });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_existing' })
    );

    const raced = fakeWorker('owner');
    raced.storeCustomer.mockResolvedValueOnce({
      ok: true,
      data: { stripeCustomerId: 'cus_winner' },
    });
    const stripe2 = fakeStripe();
    await createWorkspaceCheckout(checkoutInput, { worker: raced, stripe: asStripe(stripe2) });
    expect(stripe2.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_winner' })
    );
  });

  it('sends an owner with a live subscription to Manage billing instead of a second checkout', async () => {
    for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused']) {
      const stripe = fakeStripe();
      const worker = fakeWorker('owner', { stripeCustomerId: 'cus_1', status });
      const res = await createWorkspaceCheckout(checkoutInput, {
        worker,
        stripe: asStripe(stripe),
      });
      expect(res).toMatchObject({ ok: false, status: 409 });
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    }
  });

  it('also refuses when Stripe has a live subscription that D1 does not show yet', async () => {
    for (const status of ['active', 'trialing', 'past_due']) {
      const stripe = fakeStripe();
      stripe.subscriptions.list.mockResolvedValueOnce({
        data: [
          fakeSubscription({ id: 'sub_old', status: 'canceled' }),
          fakeSubscription({ id: 'sub_live', status: status as Stripe.Subscription.Status }),
        ],
      });
      // D1 still says canceled (or nothing): the new subscription's webhook hasn't landed yet.
      const worker = fakeWorker('owner', { stripeCustomerId: 'cus_1', status: 'canceled' });
      const res = await createWorkspaceCheckout(checkoutInput, { worker, stripe: asStripe(stripe) });
      expect(res).toMatchObject({ ok: false, status: 409 });
      expect(stripe.subscriptions.list).toHaveBeenCalledWith(
        expect.objectContaining({ customer: 'cus_1', status: 'all' })
      );
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    }
  });

  it('lets an owner whose earlier subscriptions all ended subscribe again', async () => {
    const stripe = fakeStripe();
    stripe.subscriptions.list.mockResolvedValueOnce({
      data: [
        fakeSubscription({ status: 'canceled' }),
        fakeSubscription({ id: 'sub_2', status: 'incomplete_expired' }),
      ],
    });
    const worker = fakeWorker('owner', { stripeCustomerId: 'cus_1', status: 'canceled' });
    const res = await createWorkspaceCheckout(checkoutInput, { worker, stripe: asStripe(stripe) });
    expect(res.ok).toBe(true);
    expect(stripe.checkout.sessions.create).toHaveBeenCalledOnce();
  });
});

describe('createWorkspacePortal', () => {
  it("opens the portal on the workspace's customer and returns to Billing settings", async () => {
    const stripe = fakeStripe();
    const res = await createWorkspacePortal(
      { webUserId: 'web_1', workspaceId: 'ws_1', baseUrl: BASE },
      {
        worker: fakeWorker('owner', { stripeCustomerId: 'cus_1', status: 'active' }),
        stripe: asStripe(stripe),
      }
    );
    expect(res).toEqual({ ok: true, data: { url: 'https://billing.stripe.com/p/session/x' } });
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: `${BASE}/w/ws_1/settings?section=billing`,
    });
    const none = await createWorkspacePortal(
      { webUserId: 'web_1', workspaceId: 'ws_1', baseUrl: BASE },
      { worker: fakeWorker('owner'), stripe: asStripe(fakeStripe()) }
    );
    expect(none).toMatchObject({ ok: false, status: 409 });
  });
});

describe('syncWorkspaceCheckoutReturn', () => {
  function subscriptions() {
    return {
      retrieveSubscription: vi.fn(async () => fakeSubscription()),
      listCustomerSubscriptions: vi.fn(async () => [fakeSubscription()]),
      findWorkspaceForCustomer: vi.fn(async () => null),
      syncWorkspaceBilling: vi.fn(async () => 'applied' as const),
    } satisfies SubscriptionSyncDeps;
  }

  it("stores the session's subscription right away", async () => {
    const subs = subscriptions();
    const res = await syncWorkspaceCheckoutReturn(
      { webUserId: 'web_1', workspaceId: 'ws_1', checkoutSessionId: 'cs_test_1' },
      { worker: fakeWorker('owner'), stripe: asStripe(fakeStripe()), subscriptions: subs }
    );
    expect(res.ok).toBe(true);
    expect(subs.retrieveSubscription).toHaveBeenCalledWith('sub_123');
    expect(subs.syncWorkspaceBilling).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'ws_1', status: 'active' })
    );
  });

  it("refuses another workspace's checkout session", async () => {
    const stripe = fakeStripe();
    stripe.checkout.sessions.retrieve.mockResolvedValueOnce({
      client_reference_id: 'ws_other',
      metadata: {},
      subscription: 'sub_9',
    });
    const subs = subscriptions();
    const res = await syncWorkspaceCheckoutReturn(
      { webUserId: 'web_1', workspaceId: 'ws_1', checkoutSessionId: 'cs_test_1' },
      { worker: fakeWorker('owner'), stripe: asStripe(stripe), subscriptions: subs }
    );
    expect(res).toMatchObject({ ok: false, status: 400 });
    expect(subs.syncWorkspaceBilling).not.toHaveBeenCalled();
  });
});

describe('billing configuration', () => {
  it('is off unless STRIPE_SECRET_KEY is set', () => {
    expect(isBillingEnabled({})).toBe(false);
    expect(isBillingEnabled({ STRIPE_SECRET_KEY: '  ' })).toBe(false);
    expect(isBillingEnabled({ STRIPE_SECRET_KEY: 'sk_test_x' })).toBe(true);
  });

  it('reads the two plan prices and the public app URL', () => {
    const env = { STRIPE_PRICE_CLOUD_MONTHLY: 'price_m', STRIPE_PRICE_CLOUD_YEARLY: ' price_y ' };
    expect(stripePriceIdFor('month', env)).toBe('price_m');
    expect(stripePriceIdFor('year', env)).toBe('price_y');
    expect(stripePriceIdFor('year', {})).toBeNull();
    expect(appBaseUrl('http://internal:3000/api/x', { AUTH_URL: 'https://paper.example/' })).toBe(
      'https://paper.example'
    );
    expect(appBaseUrl('http://localhost:3000/api/x', {})).toBe('http://localhost:3000');
  });
});
