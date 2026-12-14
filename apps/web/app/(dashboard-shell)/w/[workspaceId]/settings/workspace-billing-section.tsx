import type { BillingInterval } from '@paper/shared';
import { stripePriceIdFor } from '@/lib/billing/config';
import { billingViewFromSnapshot } from '@/lib/billing/view';
import { fetchWorkspaceBilling } from '@/lib/billing/worker';
import { WorkspaceBillingPanel } from './workspace-billing-panel';

/**
 * Settings → Billing (Paper Cloud). Rendered on the server only when billing is enabled
 * (`STRIPE_SECRET_KEY`), so self-hosted installs never show it.
 */
export async function WorkspaceBillingSection(props: {
  workspaceId: string;
  webUserId: string;
  /** The plan picked on the pricing page; its Subscribe button is the highlighted one. */
  preferredPlan?: BillingInterval;
}) {
  const res = await fetchWorkspaceBilling({
    webUserId: props.webUserId,
    workspaceId: props.workspaceId,
  }).catch((error: unknown) => {
    console.error(
      '[billing] could not load workspace billing',
      error instanceof Error ? error.message : error
    );
    return null;
  });
  return (
    <WorkspaceBillingPanel
      workspaceId={props.workspaceId}
      initialBilling={res?.ok ? billingViewFromSnapshot(res.data) : null}
      plans={{ month: Boolean(stripePriceIdFor('month')), year: Boolean(stripePriceIdFor('year')) }}
      preferredPlan={props.preferredPlan}
    />
  );
}
