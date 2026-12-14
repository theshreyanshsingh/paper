import type { WorkspaceBillingView } from '@/lib/billing/view';

/**
 * Back from Checkout (in the browser): has the server store the session's subscription and returns
 * the billing state to show. On success it also refreshes the route's server components: the
 * settings page passes the Billing panel the state from before Checkout, and switching settings
 * tabs remounts the panel from those props.
 */
export async function confirmCheckoutReturn(
  input: { workspaceId: string; checkoutSessionId: string | null },
  deps: { refresh: () => void; fetch?: typeof fetch }
): Promise<WorkspaceBillingView> {
  const res = await (deps.fetch ?? fetch)(
    `/api/workspaces/${encodeURIComponent(input.workspaceId)}/billing/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ checkoutSessionId: input.checkoutSessionId }),
    }
  );
  const data = (await res.json().catch(() => null)) as { billing?: WorkspaceBillingView } | null;
  if (!res.ok || !data?.billing) throw new Error('refresh failed');
  deps.refresh();
  return data.billing;
}
