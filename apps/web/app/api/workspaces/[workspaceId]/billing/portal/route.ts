import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { createWorkspacePortal } from '@/lib/billing/actions';
import { appBaseUrl, isBillingEnabled } from '@/lib/billing/config';
import { getStripe } from '@/lib/billing/stripe';
import { liveBillingWorker } from '@/lib/billing/worker';
import { workerErrorResponse } from '@/lib/worker-error-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ workspaceId: string }> };

/** Owner only: open the Stripe customer portal (card, monthly/yearly, invoices, cancel). */
export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  if (!isBillingEnabled()) {
    return NextResponse.json({ error: 'Billing is not enabled' }, { status: 404 });
  }
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  try {
    const result = await createWorkspacePortal(
      { webUserId: session.user.id, workspaceId, baseUrl: appBaseUrl(req.url) },
      { worker: liveBillingWorker, stripe: getStripe() }
    );
    return result.ok
      ? NextResponse.json(result.data)
      : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    return workerErrorResponse(error, 'Could not open billing');
  }
}
