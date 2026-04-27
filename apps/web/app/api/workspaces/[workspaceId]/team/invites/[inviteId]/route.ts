import { auth } from '@/auth';
import { postInternalResult } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; inviteId: string }> };

export async function DELETE(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, inviteId } = await params;
  const result = await postInternalResult<{ ok: true }>('/v1/internal/workspace/revoke-invite', {
    webUserId: session.user.id,
    workspaceId,
    inviteId,
  });
  if (!result.ok) {
    const body = result.body as { error?: string } | null;
    const msg = typeof body?.error === 'string' ? body.error : 'Could not revoke invite.';
    return NextResponse.json({ error: msg }, { status: result.status === 403 ? 403 : 400 });
  }
  return NextResponse.json({ ok: true });
}
