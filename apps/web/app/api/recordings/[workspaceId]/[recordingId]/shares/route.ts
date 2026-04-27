import { auth } from '@/auth';
import { listRecordingShareRecipients } from '@/lib/recordings';
import { NextResponse } from 'next/server';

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
    const msg = error instanceof Error ? error.message : 'Failed';
    const status = msg.includes('404') || msg.includes('Not found') ? 404 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}
