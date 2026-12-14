import { auth } from '@/auth';
import { deleteWorkspaceRecordings, lookupWorkspaceRecording } from '@/lib/recordings';
import { workerErrorResponse } from '@/lib/worker-error-response';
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
    return workerErrorResponse(error, 'Recording lookup failed');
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
    return workerErrorResponse(error, 'Delete failed');
  }
}
