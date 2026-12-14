import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { NextResponse } from 'next/server';
import { workerHttpErrorResponse, workspaceSetupErrorResponse } from '@/lib/worker-error-response';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchBodySchema = z.object({
  title: z.string().min(1).max(256),
});

/** Optional `?workspaceId=` (the thread's own workspace); the Worker checks membership. */
function requestedWorkspaceId(req: Request): string | undefined {
  const v = new URL(req.url).searchParams.get('workspaceId')?.trim();
  return v && v.length <= 128 ? v : undefined;
}

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) throw new Error('PAPER_INTERNAL_SECRET is not set');
  return internal;
}

export async function PATCH(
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

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = patchBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    workspaceId = requestedWorkspaceId(req) ?? ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  const workerUrl = `${workerBase()}/v1/internal/agent/threads/${encodeURIComponent(threadId)}`;
  const res = await fetch(workerUrl, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-Paper-Internal': internalSecret(),
    },
    body: JSON.stringify({
      webUserId: session.user.id,
      workspaceId,
      title: parsed.data.title.trim(),
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not rename conversation');
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(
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
    workspaceId = requestedWorkspaceId(req) ?? ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  const workerUrl = `${workerBase()}/v1/internal/agent/threads/${encodeURIComponent(threadId)}?${new URLSearchParams({
    webUserId: session.user.id,
    workspaceId,
  }).toString()}`;

  const res = await fetch(workerUrl, {
    method: 'DELETE',
    headers: { 'X-Paper-Internal': internalSecret() },
    cache: 'no-store',
  });

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not delete conversation');
  }

  return NextResponse.json({ ok: true });
}
