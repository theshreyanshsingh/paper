import { NextResponse } from 'next/server';
import { z } from 'zod';
import { billingIntervalSchema } from '@paper/shared';
import { auth } from '@/auth';
import { createWorkspaceCheckout } from '@/lib/billing/actions';
import { appBaseUrl, isBillingEnabled, stripePriceIdFor } from '@/lib/billing/config';
import { getStripe } from '@/lib/billing/stripe';
import { liveBillingWorker } from '@/lib/billing/worker';
import { workerErrorResponse } from '@/lib/worker-error-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ workspaceId: string }> };

const bodySchema = z.object({ interval: billingIntervalSchema });

/** Owner only: open Stripe Checkout for Paper Cloud ($12/month or $120/year) on this workspace. */
export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  if (!isBillingEnabled()) {
    return NextResponse.json({ error: 'Billing is not enabled' }, { status: 404 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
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
    return NextResponse.json({ error: 'interval must be "month" or "year"' }, { status: 400 });
  }
  const { interval } = parsed.data;
  const priceId = stripePriceIdFor(interval);
  if (!priceId) {
    console.error(
      `[billing] STRIPE_PRICE_CLOUD_${interval === 'month' ? 'MONTHLY' : 'YEARLY'} is not set`
    );
    return NextResponse.json({ error: 'This plan is not available right now' }, { status: 503 });
  }
  try {
    const result = await createWorkspaceCheckout(
      {
        webUserId: session.user.id,
        email,
        workspaceId,
        interval,
        priceId,
        baseUrl: appBaseUrl(req.url),
      },
      { worker: liveBillingWorker, stripe: getStripe() }
    );
    return result.ok
      ? NextResponse.json(result.data)
      : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    return workerErrorResponse(error, 'Could not start checkout');
  }
}
