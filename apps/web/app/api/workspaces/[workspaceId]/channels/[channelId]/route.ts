import { auth } from '@/auth';
import {
  deleteWorkspaceChannel,
  fetchWorkspaceChannel,
  updateWorkspaceChannel,
} from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; channelId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  try {
    const data = await fetchWorkspaceChannel({
      webUserId: session.user.id,
      workspaceId,
      channelId,
    });
    return NextResponse.json(data);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    if (msg.includes('404') || msg.includes('Not found')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const status = msg.includes('403') ? 403 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function PATCH(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  const body: unknown = await req.json().catch(() => null);
  const name =
    typeof body === 'object' && body && 'name' in body ? String((body as { name: unknown }).name) : '';
  if (!name.trim()) {
    return NextResponse.json({ error: 'name required' }, { status: 400 });
  }
  try {
    const data = await updateWorkspaceChannel({
      webUserId: session.user.id,
      workspaceId,
      channelId,
      name: name.trim(),
    });
    return NextResponse.json(data);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    if (msg.includes('404') || msg.includes('Not found')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const status = msg.includes('403') ? 403 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, channelId } = await params;
  try {
    await deleteWorkspaceChannel({
      webUserId: session.user.id,
      workspaceId,
      channelId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    if (msg.includes('404') || msg.includes('Not found')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const status = msg.includes('403') || msg.includes('Forbidden') ? 403 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}
