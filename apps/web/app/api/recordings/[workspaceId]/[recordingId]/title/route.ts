import { auth } from '@/auth';
import { updateWorkspaceRecordingTitle } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function PATCH(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  let title = '';
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'title' in raw) {
      const t = (raw as { title?: unknown }).title;
      if (typeof t === 'string') title = t.slice(0, 512);
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  title = title.trim();
  if (!title) {
    return NextResponse.json({ error: 'Title required' }, { status: 400 });
  }
  try {
    await updateWorkspaceRecordingTitle({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
      title,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Update failed' },
      { status: 502 }
    );
  }
}
