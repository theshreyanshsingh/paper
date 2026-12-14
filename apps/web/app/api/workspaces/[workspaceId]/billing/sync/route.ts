import { NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { syncWorkspaceCheckoutReturn } from '@/lib/billing/actions';
import { isBillingEnabled } from '@/lib/billing/config';
import { getStripe } from '@/lib/billing/stripe';
import { billingViewFromSnapshot } from '@/lib/billing/view';
import { liveBillingWorker, liveSubscriptionSyncDeps } from '@/lib/billing/worker';
import { workerErrorResponse } from '@/lib/worker-error-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ workspaceId: string }> };

const bodySchema = z.object({ checkoutSessionId: z.string().max(255).nullable().optional() });

/**
 * Owner only, on return from Checkout: store the new subscription now (the webhook does the same,
 * possibly later) and answer with the billing state the settings section shows.
 */
export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  if (!isBillingEnabled()) {
    return NextResponse.json({ error: 'Billing is not enabled' }, { status: 404 });
  }
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid checkout session' }, { status: 400 });
  }
  try {
    const stripe = getStripe();
    const result = await syncWorkspaceCheckoutReturn(
      {
        webUserId: session.user.id,
        workspaceId,
        checkoutSessionId: parsed.data.checkoutSessionId ?? null,
      },
      { worker: liveBillingWorker, stripe, subscriptions: liveSubscriptionSyncDeps(stripe) }
    );
    return result.ok
      ? NextResponse.json({ billing: billingViewFromSnapshot(result.data) })
      : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    return workerErrorResponse(error, 'Could not refresh billing');
  }
}
