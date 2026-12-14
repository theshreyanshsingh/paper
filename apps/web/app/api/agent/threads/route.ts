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

/** Lists Paper agent threads for the signed-in user's workspace (proxies Workers internal GET). */
export async function GET(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const workspaceIdParam = url.searchParams.get('workspaceId');
  if (!workspaceIdParam?.trim()) {
    return NextResponse.json({ error: 'workspaceId required' }, { status: 400 });
  }

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    workspaceId = ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  if (workspaceId !== workspaceIdParam) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const hdrs = internalSecret();
  const workerUrl = `${workerBase()}/v1/internal/agent/threads?${new URLSearchParams({
    webUserId: session.user.id,
    workspaceId,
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
