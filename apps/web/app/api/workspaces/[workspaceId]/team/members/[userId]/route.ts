import { auth } from '@/auth';
import { postInternalResult } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; userId: string }> };

export async function PATCH(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, userId: targetUserId } = await params;
  let role: 'admin' | 'member' | 'viewer' | undefined;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object') {
      const r = (raw as { role?: unknown }).role;
      if (r === 'admin' || r === 'member' || r === 'viewer') role = r;
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!role) {
    return NextResponse.json({ error: 'role required' }, { status: 400 });
  }
  const result = await postInternalResult<{ ok: true }>('/v1/internal/workspace/update-member-role', {
    webUserId: session.user.id,
    workspaceId,
    targetUserId,
    role,
  });
  if (!result.ok) {
    const body = result.body as { error?: string } | null;
    const msg = typeof body?.error === 'string' ? body.error : 'Could not update role.';
    return NextResponse.json({ error: msg }, { status: result.status === 403 ? 403 : 400 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, userId: targetUserId } = await params;
  const result = await postInternalResult<{ ok: true }>('/v1/internal/workspace/remove-member', {
    webUserId: session.user.id,
    workspaceId,
    targetUserId,
  });
  if (!result.ok) {
    const body = result.body as { error?: string } | null;
    const msg = typeof body?.error === 'string' ? body.error : 'Could not remove teammate.';
    return NextResponse.json({ error: msg }, { status: result.status === 403 ? 403 : 400 });
  }
  return NextResponse.json({ ok: true });
}
