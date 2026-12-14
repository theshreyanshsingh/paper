import type Stripe from 'stripe';
import {
  canManageWorkspaceBilling,
  isBillingManagedStatus,
  workspaceBillingSettingsPath,
  type BillingInterval,
} from '@paper/shared';
import { STRIPE_WORKSPACE_METADATA_KEY } from '@/lib/billing/config';
import { stripeId, workspaceIdFromMetadata } from '@/lib/billing/subscription-state';
import {
  listCustomerSubscriptions,
  syncStripeSubscription,
  type SubscriptionSyncDeps,
} from '@/lib/billing/sync';
import type { BillingWorkerDeps, WorkspaceBillingSnapshot } from '@/lib/billing/worker';

/** Owner-only billing actions behind the web routes. Stripe and Worker calls are injected. */

export type BillingActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

export const OWNER_ONLY_MESSAGE = 'Only the workspace owner can manage billing.';

/**
 * The workspace's billing state, if the user owns it. The Worker enforces this (`requireOwner`);
 * the role is checked again here so no other path to Stripe can skip it.
 */
async function requireBillingOwner(
  worker: Pick<BillingWorkerDeps, 'fetchBilling'>,
  webUserId: string,
  workspaceId: string
): Promise<BillingActionResult<WorkspaceBillingSnapshot>> {
  const res = await worker.fetchBilling({ webUserId, workspaceId, requireOwner: true });
  if (!res.ok) {
    if (res.status === 403) return { ok: false, status: 403, error: OWNER_ONLY_MESSAGE };
    if (res.status === 404) return { ok: false, status: 404, error: 'Workspace not found' };
    return { ok: false, status: 502, error: 'Could not load billing' };
  }
  if (!canManageWorkspaceBilling(res.data.viewerRole)) {
    return { ok: false, status: 403, error: OWNER_ONLY_MESSAGE };
  }
  return { ok: true, data: res.data };
}

/**
 * A Stripe Checkout Session for the Paper Cloud plan. Reuses the workspace's Stripe customer, or
 * creates one (tagged with the workspace) and stores it before Checkout opens.
 */
export async function createWorkspaceCheckout(
  input: {
    webUserId: string;
    email: string;
    workspaceId: string;
    interval: BillingInterval;
    priceId: string;
    baseUrl: string;
  },
  deps: {
    worker: BillingWorkerDeps;
    stripe: Pick<Stripe, 'customers' | 'checkout' | 'subscriptions'>;
  }
): Promise<BillingActionResult<{ url: string }>> {
  const owner = await requireBillingOwner(deps.worker, input.webUserId, input.workspaceId);
  if (!owner.ok) return owner;
  const { billing, workspaceName } = owner.data;
  const alreadySubscribed = {
    ok: false,
    status: 409,
    error: 'This workspace already has a subscription. Use Manage billing to change or cancel it.',
  } as const;
  if (isBillingManagedStatus(billing?.status)) return alreadySubscribed;
  const workspaceMetadata = { [STRIPE_WORKSPACE_METADATA_KEY]: input.workspaceId };
  let customerId = billing?.stripeCustomerId ?? null;
  if (customerId) {
    // D1 can lag Stripe (a Checkout whose webhook hasn't landed yet) or hold another of the
    // customer's subscriptions, so ask Stripe too before opening a second Checkout.
    const subscriptions = await listCustomerSubscriptions(deps.stripe, customerId);
    if (subscriptions.some((s) => isBillingManagedStatus(s.status))) return alreadySubscribed;
  } else {
    const customer = await deps.stripe.customers.create({
      email: input.email,
      description: `Paper workspace: ${workspaceName}`,
      metadata: workspaceMetadata,
    });
    const stored = await deps.worker.storeCustomer({
      webUserId: input.webUserId,
      workspaceId: input.workspaceId,
      stripeCustomerId: customer.id,
    });
    if (!stored.ok) {
      return stored.status === 403
        ? { ok: false, status: 403, error: OWNER_ONLY_MESSAGE }
        : { ok: false, status: 502, error: 'Could not save the billing account' };
    }
    // A concurrent checkout may have stored its customer first; use that one.
    customerId = stored.data.stripeCustomerId;
  }
  const settingsUrl = `${input.baseUrl}${workspaceBillingSettingsPath(input.workspaceId)}`;
  const session = await deps.stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    client_reference_id: input.workspaceId,
    metadata: workspaceMetadata,
    subscription_data: { metadata: workspaceMetadata },
    allow_promotion_codes: true,
    // Stripe fills in `{CHECKOUT_SESSION_ID}`, so it must stay unencoded.
    success_url: `${settingsUrl}&checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${settingsUrl}&checkout=canceled`,
  });
  if (!session.url) {
    return { ok: false, status: 502, error: 'Stripe did not return a checkout page' };
  }
  return { ok: true, data: { url: session.url } };
}

/** A Stripe customer portal session: update the card, switch monthly/yearly, see invoices, cancel. */
export async function createWorkspacePortal(
  input: { webUserId: string; workspaceId: string; baseUrl: string },
  deps: { worker: BillingWorkerDeps; stripe: Pick<Stripe, 'billingPortal'> }
): Promise<BillingActionResult<{ url: string }>> {
  const owner = await requireBillingOwner(deps.worker, input.webUserId, input.workspaceId);
  if (!owner.ok) return owner;
  const customerId = owner.data.billing?.stripeCustomerId;
  if (!customerId) {
    return {
      ok: false,
      status: 409,
      error: 'This workspace has no billing account yet. Subscribe first.',
    };
  }
  const session = await deps.stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${input.baseUrl}${workspaceBillingSettingsPath(input.workspaceId)}`,
  });
  return { ok: true, data: { url: session.url } };
}

const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,250}$/;

/**
 * Back from Checkout: store the new subscription right away instead of waiting for the webhook, then
 * return the workspace's billing state. Only for a session this workspace's Checkout created.
 */
export async function syncWorkspaceCheckoutReturn(
  input: { webUserId: string; workspaceId: string; checkoutSessionId: string | null },
  deps: {
    worker: BillingWorkerDeps;
    stripe: Pick<Stripe, 'checkout'>;
    subscriptions: SubscriptionSyncDeps;
  }
): Promise<BillingActionResult<WorkspaceBillingSnapshot>> {
  const owner = await requireBillingOwner(deps.worker, input.webUserId, input.workspaceId);
  if (!owner.ok) return owner;
  if (input.checkoutSessionId) {
    if (!CHECKOUT_SESSION_ID.test(input.checkoutSessionId)) {
      return { ok: false, status: 400, error: 'Invalid checkout session' };
    }
    const session = await deps.stripe.checkout.sessions.retrieve(input.checkoutSessionId);
    const sessionWorkspace =
      session.client_reference_id?.trim() || workspaceIdFromMetadata(session.metadata);
    if (sessionWorkspace !== input.workspaceId) {
      return { ok: false, status: 400, error: 'That checkout belongs to another workspace' };
    }
    const subscriptionId = stripeId(session.subscription);
    if (subscriptionId) {
      await syncStripeSubscription(subscriptionId, input.workspaceId, deps.subscriptions);
    }
  }
  const fresh = await deps.worker.fetchBilling({
    webUserId: input.webUserId,
    workspaceId: input.workspaceId,
  });
  if (!fresh.ok) return { ok: false, status: 502, error: 'Could not load billing' };
  return { ok: true, data: fresh.data };
}
