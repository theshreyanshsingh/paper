import { auth } from '@/auth';
import { addWorkspaceChannelMemberResult } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; channelId: string }> };

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  const body: unknown = await req.json().catch(() => null);
  const targetUserId =
    typeof body === 'object' && body && 'targetUserId' in body
      ? String((body as { targetUserId: unknown }).targetUserId)
      : '';
  if (!targetUserId) {
    return NextResponse.json({ error: 'targetUserId required' }, { status: 400 });
  }
  const r = await addWorkspaceChannelMemberResult({
    webUserId: session.user.id,
    workspaceId,
    channelId,
    targetUserId,
  });
  if (!r.ok) {
    return NextResponse.json(r.body ?? { error: 'Request failed' }, { status: r.status });
  }
  return NextResponse.json(r.data);
}
