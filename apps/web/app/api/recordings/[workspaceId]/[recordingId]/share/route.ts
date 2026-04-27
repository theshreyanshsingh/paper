import { auth } from '@/auth';
import { shareWorkspaceRecordingWithMembers } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const raw = body as { sharedWithUserIds?: unknown };
  if (!Array.isArray(raw.sharedWithUserIds) || !raw.sharedWithUserIds.every((x) => typeof x === 'string')) {
    return NextResponse.json({ error: 'sharedWithUserIds must be an array of strings' }, { status: 400 });
  }
  const sharedWithUserIds = raw.sharedWithUserIds as string[];
  if (sharedWithUserIds.length > 50) {
    return NextResponse.json({ error: 'Too many recipients' }, { status: 400 });
  }
  try {
    await shareWorkspaceRecordingWithMembers({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
      sharedWithUserIds,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Share failed' },
      { status: 502 }
    );
  }
}
