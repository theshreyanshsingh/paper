import { auth } from '@/auth';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  const base = (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    return NextResponse.json({ error: 'PAPER_INTERNAL_SECRET is not set' }, { status: 500 });
  }
  const res = await fetch(`${base}/v1/internal/recording/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internal },
    body: JSON.stringify({
      webUserId: session.user.id,
      workspaceId,
      recordingId,
    }),
  });
  if (!res.ok) {
    let body: unknown = { error: 'Recording lookup failed' };
    try {
      body = await res.json();
    } catch {
      body = { error: await res.text() };
    }
    return NextResponse.json(body, { status: res.status });
  }
  return NextResponse.json((await res.json()) as unknown);
}
