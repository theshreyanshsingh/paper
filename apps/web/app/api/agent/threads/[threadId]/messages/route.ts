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

/** Loads persisted Paper agent messages for transcript (proxies Workers internal GET). */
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
  const hdrs = { 'X-Paper-Internal': internalSecret() };
  const [res, threadStatus] = await Promise.all([
    fetch(`${workerBase()}/v1/internal/agent/threads/${encodeURIComponent(threadId)}/messages?${query}`, {
      headers: hdrs,
      cache: 'no-store',
    }),
    fetchThreadStatus(`${workerBase()}/v1/internal/agent/threads?${query}&limit=50`, hdrs, threadId),
  ]);

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not load conversation');
  }

  const data = (await res.json()) as { messages?: unknown };
  return NextResponse.json({ ...data, threadStatus });
}

/**
 * Run status of a top-level thread (`running` while an answer is still being generated), from the
 * Worker's thread list. `null` when unknown (branch threads are not listed, or the lookup failed).
 */
async function fetchThreadStatus(
  url: string,
  headers: Record<string, string>,
  threadId: string
): Promise<string | null> {
  try {
    const r = await fetch(url, { headers, cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { threads?: Array<{ id?: unknown; status?: unknown }> };
    const row = Array.isArray(j.threads) ? j.threads.find((t) => t?.id === threadId) : undefined;
    return typeof row?.status === 'string' ? row.status : null;
  } catch {
    return null;
  }
}
