import { auth } from '@/auth';
import { listWorkspaceRecordings } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  try {
    const recordings = await listWorkspaceRecordings({
      webUserId: session.user.id,
      workspaceId,
      limit: 50,
    });
    return NextResponse.json({ recordings });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Recording list failed' },
      { status: 502 }
    );
  }
}
