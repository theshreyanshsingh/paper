import { auth } from '@/auth';
import { deleteWorkspaceRecordings } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  let recordingIds: string[] = [];
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'recordingIds' in raw) {
      const ids = (raw as { recordingIds?: unknown }).recordingIds;
      if (Array.isArray(ids)) {
        recordingIds = ids.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 50);
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (recordingIds.length === 0) {
    return NextResponse.json({ error: 'No recording ids' }, { status: 400 });
  }
  try {
    await deleteWorkspaceRecordings({
      webUserId: session.user.id,
      workspaceId,
      recordingIds,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Delete failed' },
      { status: 502 }
    );
  }
}
