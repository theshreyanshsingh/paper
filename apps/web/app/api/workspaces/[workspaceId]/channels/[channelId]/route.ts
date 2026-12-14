import { auth } from '@/auth';
import {
  deleteWorkspaceChannel,
  fetchWorkspaceChannel,
  updateWorkspaceChannel,
} from '@/lib/workspace-api';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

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
    return workerErrorResponse(error, 'Could not load channel');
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
    return workerErrorResponse(error, 'Could not update channel');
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
    return workerErrorResponse(error, 'Could not delete channel');
  }
}
