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
 * Loads persisted Paper agent messages for transcript (proxies Workers internal GET), plus
 * `threadStatus` (`running` while an answer is still being generated) for any thread, branches included.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ threadId: string }> }
): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { threadId } = await ctx.params;
  if (!threadId?.trim()) {
    return NextResponse.json({ error: 'threadId required' }, { status: 400 });
  }

  const requestedWorkspaceId = new URL(req.url).searchParams.get('workspaceId')?.trim();

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    /** The thread's own workspace when it isn't the personal one; the Worker checks membership. */
    workspaceId =
      requestedWorkspaceId && requestedWorkspaceId.length <= 128 ? requestedWorkspaceId : ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  const query = new URLSearchParams({ webUserId: session.user.id, workspaceId }).toString();
  const res = await fetch(
    `${workerBase()}/v1/internal/agent/threads/${encodeURIComponent(threadId)}/messages?${query}`,
    { headers: { 'X-Paper-Internal': internalSecret() }, cache: 'no-store' }
  );

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not load conversation');
  }

  const data = (await res.json()) as { messages?: unknown; status?: unknown };
  return NextResponse.json({
    messages: data.messages ?? [],
    threadStatus: typeof data.status === 'string' ? data.status : null,
  });
}
