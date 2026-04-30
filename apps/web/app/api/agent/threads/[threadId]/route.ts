import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { NextResponse } from 'next/server';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchBodySchema = z.object({
  title: z.string().min(1).max(256),
});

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
    workspaceId = ew.workspaceId;
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Workspace setup failed';
    return NextResponse.json({ error: msg }, { status: 503 });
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
    const text = await res.text().catch(() => '');
    return NextResponse.json({ error: text.slice(0, 2048) || `Upstream ${res.status}` }, { status: res.status });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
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
    const text = await res.text().catch(() => '');
    return NextResponse.json({ error: text.slice(0, 2048) || `Upstream ${res.status}` }, { status: res.status });
  }

  return NextResponse.json({ ok: true });
}
