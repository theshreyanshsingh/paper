import type Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncStripeSubscription } from '@/lib/billing/sync';
import { fakeSubscription } from '@/lib/billing/test-fixtures';
import {
  findWorkspaceForStripeCustomer,
  liveSubscriptionSyncDeps,
  syncWorkspaceBillingToWorker,
} from '@/lib/billing/worker';

/** The Worker's answers, through the real `postInternalResult` (only `fetch` is faked). */
function workerAnswers(status: number, body: unknown) {
  const fetchMock = vi.fn(
    async () =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' },
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const syncBody = {
  workspaceId: 'ws_1',
  stripeCustomerId: 'cus_1',
  stripeSubscriptionId: 'sub_1',
  status: 'active',
  interval: 'month' as const,
  currentPeriodEnd: 1,
  cancelAtPeriodEnd: false,
  syncedAtMs: 1,
};

/** A route missing from the Worker: its `app.notFound` JSON, or Hono's plain-text default. */
const routeMissing = [{ error: 'Not found' }, '404 Not Found'];

beforeEach(() => {
  vi.stubEnv('PAPER_INTERNAL_SECRET', 'test-internal-secret');
  vi.stubEnv('PAPER_API_BASE', 'http://worker.test');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Worker 404s', () => {
  it('treat only the workspace_not_found 404 of a sync as "no such workspace"', async () => {
    workerAnswers(404, { error: 'Workspace not found', code: 'workspace_not_found' });
    await expect(syncWorkspaceBillingToWorker(syncBody)).resolves.toBe('workspace_not_found');
    for (const body of routeMissing) {
      workerAnswers(404, body);
      await expect(syncWorkspaceBillingToWorker(syncBody)).rejects.toThrow('(404)');
    }
  });

  it('treat only the workspace_not_found 404 of a customer lookup as "no workspace"', async () => {
    workerAnswers(404, { error: 'No workspace for this customer', code: 'workspace_not_found' });
    await expect(findWorkspaceForStripeCustomer('cus_1')).resolves.toBeNull();
    for (const body of routeMissing) {
      workerAnswers(404, body);
      await expect(findWorkspaceForStripeCustomer('cus_1')).rejects.toThrow('(404)');
    }
  });

  it('make the webhook sync throw (so Stripe retries) when the Worker lacks the route', async () => {
    const fetchMock = workerAnswers(404, { error: 'Not found' });
    const stripe = {
      subscriptions: {
        retrieve: vi.fn(async () => fakeSubscription()),
        list: vi.fn(async () => ({ data: [] })),
      },
    } as unknown as Stripe;
    await expect(
      syncStripeSubscription('sub_123', null, liveSubscriptionSyncDeps(stripe))
    ).rejects.toThrow('Worker billing sync failed (404)');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://worker.test/v1/internal/billing/sync',
      expect.anything()
    );
  });
});
