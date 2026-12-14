import { auth } from '@/auth';
import { WORKER_SLOW_FETCH_TIMEOUT_MS, workerErrorResponse } from '@/lib/worker-error-response';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string; recordingId: string }> };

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

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId, recordingId } = await params;
  let openRouterSttModel: string | undefined;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'openRouterSttModel' in raw) {
      const m = (raw as { openRouterSttModel?: unknown }).openRouterSttModel;
      if (typeof m === 'string' && m.trim().length > 0) {
        openRouterSttModel = m.trim().slice(0, 160);
      }
    }
  } catch {
    /* empty body */
  }

  try {
    const res = await fetch(`${workerBase()}/v1/internal/recording/requeue-stt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
      body: JSON.stringify({
        webUserId: session.user.id,
        workspaceId,
        recordingId,
        ...(openRouterSttModel != null ? { openRouterSttModel } : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(WORKER_SLOW_FETCH_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return NextResponse.json(data, { status: res.ok ? 200 : res.status });
  } catch (error) {
    return workerErrorResponse(error, 'Reprocess failed', { ok: false });
  }
}
