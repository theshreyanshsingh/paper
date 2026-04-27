import { auth } from '@/auth';
import { updateWorkspaceRecordingSummary } from '@/lib/recordings';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function PATCH(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  let summaryMarkdown = '';
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'summaryMarkdown' in raw) {
      const s = (raw as { summaryMarkdown?: unknown }).summaryMarkdown;
      if (typeof s === 'string') {
        summaryMarkdown = s.slice(0, 200_000);
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  try {
    await updateWorkspaceRecordingSummary({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
      summaryMarkdown,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Save failed' },
      { status: 502 }
    );
  }
}
