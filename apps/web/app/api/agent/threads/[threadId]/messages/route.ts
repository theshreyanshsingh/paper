import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { NextResponse } from 'next/server';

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

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    workspaceId = ew.workspaceId;
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Workspace setup failed';
    return NextResponse.json({ error: msg }, { status: 503 });
  }

  const workerUrl = `${workerBase()}/v1/internal/agent/threads/${encodeURIComponent(threadId)}/messages?${new URLSearchParams({
    webUserId: session.user.id,
    workspaceId,
  }).toString()}`;

  const res = await fetch(workerUrl, {
    headers: { 'X-Paper-Internal': internalSecret() },
    cache: 'no-store',
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return NextResponse.json({ error: text.slice(0, 2048) || `Upstream ${res.status}` }, { status: res.status });
  }

  const data = (await res.json()) as { messages?: unknown };
  return NextResponse.json(data);
}
