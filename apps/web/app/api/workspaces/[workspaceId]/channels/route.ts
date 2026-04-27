import { auth } from '@/auth';
import { createWorkspaceChannel, fetchWorkspaceChannels } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  try {
    const data = await fetchWorkspaceChannels({
      webUserId: session.user.id,
      workspaceId,
    });
    return NextResponse.json(data);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    const status = msg.includes('403') || msg.includes('Forbidden') ? 403 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  const body: unknown = await req.json().catch(() => null);
  const name = typeof body === 'object' && body && 'name' in body ? String((body as { name: unknown }).name) : '';
  if (!name.trim()) {
    return NextResponse.json({ error: 'name required' }, { status: 400 });
  }
  try {
    const data = await createWorkspaceChannel({
      webUserId: session.user.id,
      workspaceId,
      name: name.trim(),
    });
    return NextResponse.json(data);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    const status = msg.includes('403') || msg.includes('Forbidden') ? 403 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}
