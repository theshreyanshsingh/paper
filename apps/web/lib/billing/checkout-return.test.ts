import { describe, expect, it, vi } from 'vitest';
import { confirmCheckoutReturn } from '@/lib/billing/checkout-return';
import type { WorkspaceBillingView } from '@/lib/billing/view';

const active: WorkspaceBillingView = {
  isOwner: true,
  billingRequired: false,
  status: 'active',
  interval: 'month',
  currentPeriodEnd: 1_767_225_600,
  cancelAtPeriodEnd: false,
  hasBillingAccount: true,
};

function answering(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status })
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('confirmCheckoutReturn', () => {
  it('syncs the Checkout session, then refreshes the server-rendered settings', async () => {
    const fetchMock = answering(200, { billing: active });
    const refresh = vi.fn();
    const billing = await confirmCheckoutReturn(
      { workspaceId: 'ws 1', checkoutSessionId: 'cs_test_1' },
      { fetch: fetchMock, refresh }
    );
    expect(billing).toEqual(active);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspaces/ws%201/billing/sync',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ checkoutSessionId: 'cs_test_1' }),
      })
    );
    // Without this, switching settings tabs remounts the panel from the pre-Checkout props.
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('throws without refreshing when the sync fails', async () => {
    for (const [status, body] of [
      [502, { error: 'Could not refresh billing' }],
      [200, {}],
    ] as const) {
      const refresh = vi.fn();
      await expect(
        confirmCheckoutReturn(
          { workspaceId: 'ws_1', checkoutSessionId: 'cs_test_1' },
          { fetch: answering(status, body), refresh }
        )
      ).rejects.toThrow();
      expect(refresh).not.toHaveBeenCalled();
    }
  });
});
