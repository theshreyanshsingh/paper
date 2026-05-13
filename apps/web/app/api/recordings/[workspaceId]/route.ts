import { auth } from '@/auth';
import { listWorkspaceRecordingsPage, type RecordingListCursor } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function GET(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  const url = new URL(req.url);
  const scope = url.searchParams.get('scope') === 'shared' ? 'shared' : 'mine';
  const limitRaw = Number(url.searchParams.get('limit') ?? '50');
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 100) : 50;
  const q = url.searchParams.get('q')?.trim() || undefined;
  const cursorTsRaw = url.searchParams.get('cursorTs');
  const cursorId = url.searchParams.get('cursorId')?.trim();
  let cursor: RecordingListCursor | undefined;
  if (cursorTsRaw != null && cursorId) {
    const sortTs = Number(cursorTsRaw);
    if (Number.isFinite(sortTs)) {
      cursor = { sortTs, id: cursorId };
    }
  }
  try {
    const { recordings, nextCursor, totalCount } = await listWorkspaceRecordingsPage({
      webUserId: session.user.id,
      workspaceId,
      limit,
      scope,
      cursor,
      search: q,
    });
    return NextResponse.json({ recordings, nextCursor, totalCount });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Recording list failed' },
      { status: 502 }
    );
  }
}
