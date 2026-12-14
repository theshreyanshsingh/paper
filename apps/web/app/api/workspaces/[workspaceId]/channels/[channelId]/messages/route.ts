import { auth } from '@/auth';
import { fetchChannelMessages, postChannelMessage } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

type Ctx = { params: Promise<{ workspaceId: string; channelId: string }> };

export async function GET(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  const url = new URL(req.url);
  const limitRaw = url.searchParams.get('limit');
  const beforeRaw = url.searchParams.get('before');
  const beforeId = url.searchParams.get('beforeId')?.trim() || undefined;
  const limit = limitRaw != null ? Number(limitRaw) : undefined;
  const beforeCreatedAt = beforeRaw != null && beforeRaw !== '' ? Number(beforeRaw) : undefined;
  if (beforeRaw != null && beforeRaw !== '' && !Number.isFinite(beforeCreatedAt)) {
    return NextResponse.json({ error: 'Invalid before' }, { status: 400 });
  }
  try {
    const data = await fetchChannelMessages({
      webUserId: session.user.id,
      workspaceId,
      channelId,
      limit: Number.isFinite(limit) ? limit : undefined,
      beforeCreatedAt: Number.isFinite(beforeCreatedAt) ? beforeCreatedAt : undefined,
      beforeId: Number.isFinite(beforeCreatedAt) ? beforeId : undefined,
    });
    return NextResponse.json(data);
  } catch (error) {
    return workerErrorResponse(error, 'Could not load messages');
  }
}

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  const body: unknown = await req.json().catch(() => null);
  const b =
    typeof body === 'object' && body && 'body' in body ? String((body as { body: unknown }).body) : '';
  if (!b.trim()) {
    return NextResponse.json({ error: 'body required' }, { status: 400 });
  }
  try {
    const data = await postChannelMessage({
      webUserId: session.user.id,
      workspaceId,
      channelId,
      body: b,
    });
    return NextResponse.json(data);
  } catch (error) {
    return workerErrorResponse(error, 'Could not send message');
  }
}
