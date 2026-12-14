import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { NextResponse } from 'next/server';
import { workerHttpErrorResponse, workspaceSetupErrorResponse } from '@/lib/worker-error-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) throw new Error('PAPER_INTERNAL_SECRET is not set');
  return internal;
}

/**
 * Lists the signed-in user's Paper agent threads across every workspace they're a member of, each
 * with its `workspaceId` (proxies Workers internal GET). Optional `?workspaceId=` narrows to one
 * workspace; the Worker checks membership.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const workspaceIdParam = new URL(req.url).searchParams.get('workspaceId')?.trim();
  if (workspaceIdParam && workspaceIdParam.length > 128) {
    return NextResponse.json({ error: 'Invalid workspaceId' }, { status: 400 });
  }

  try {
    /** Links the web user to its D1 user (first visit) so the Worker can resolve it. */
    await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  const hdrs = internalSecret();
  const workerUrl = `${workerBase()}/v1/internal/agent/threads?${new URLSearchParams({
    webUserId: session.user.id,
    ...(workspaceIdParam ? { workspaceId: workspaceIdParam } : {}),
    limit: '50',
  }).toString()}`;

  const res = await fetch(workerUrl, {
    headers: { 'X-Paper-Internal': hdrs },
    cache: 'no-store',
  });

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not load conversations');
  }

  const data = (await res.json()) as { threads?: unknown };
  return NextResponse.json(data);
}
