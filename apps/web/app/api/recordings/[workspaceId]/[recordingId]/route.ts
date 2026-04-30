import { auth } from '@/auth';
import { deleteWorkspaceRecordings, lookupWorkspaceRecording } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  try {
    const recording = await lookupWorkspaceRecording({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
    });
    return NextResponse.json(recording);
  } catch (error) {
    const msg = error instanceof Error ? error.message : '';
    const m = /Worker request failed \((\d+)\)/.exec(msg);
    const code = m ? Number(m[1]) : NaN;
    if (code === 403) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (code === 404) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json(
      { error: msg || 'Recording lookup failed' },
      { status: 502 }
    );
  }
}

export async function DELETE(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  try {
    await deleteWorkspaceRecordings({
      webUserId: session.user.id,
      workspaceId,
      recordingIds: [recordingId],
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Delete failed' },
      { status: 502 }
    );
  }
}
