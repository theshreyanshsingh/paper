import { auth } from '@/auth';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

type Ctx = {
  params: Promise<{ workspaceId: string; recordingId: string; partIndex: string }>;
};

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    throw new Error('PAPER_INTERNAL_SECRET is not set');
  }
  return internal;
}

export async function GET(_req: Request, { params }: Ctx): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId, partIndex } = await params;
  const idx = Number(partIndex);
  if (!Number.isInteger(idx) || idx < 0) {
    return NextResponse.json({ error: 'Invalid part index' }, { status: 400 });
  }

  let res: Response;
  try {
    res = await fetch(`${workerBase()}/v1/internal/recording/part`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paper-Internal': internalSecret(),
      },
      body: JSON.stringify({
        webUserId: session.user.id,
        workspaceId,
        recordingId,
        partIndex: idx,
      }),
    });
  } catch {
    return NextResponse.json({ error: 'Worker unreachable' }, { status: 502 });
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return workerErrorResponse(
      new Error(`Worker request failed (${res.status}): ${text}`),
      'Could not load recording media'
    );
  }

  const ct = res.headers.get('Content-Type') ?? 'video/webm';
  return new NextResponse(res.body, {
    headers: {
      'Content-Type': ct,
      'Cache-Control': 'private, max-age=300',
    },
  });
}
