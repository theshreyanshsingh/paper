import { auth } from '@/auth';
import { lookupWorkspaceRecording } from '@/lib/recordings';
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
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Recording lookup failed' },
      { status: 502 }
    );
  }
}
