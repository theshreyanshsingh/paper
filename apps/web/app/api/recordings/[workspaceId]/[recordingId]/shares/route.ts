import { auth } from '@/auth';
import { listRecordingShareRecipients } from '@/lib/recordings';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  try {
    const sharedWith = await listRecordingShareRecipients({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
    });
    return NextResponse.json({ sharedWith });
  } catch (error) {
    return workerErrorResponse(error, 'Could not load share recipients');
  }
}
