import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uploadBodySchema = z.object({
  fileName: z.string().min(1).max(512),
  contentType: z.string().min(1).max(256),
  dataBase64: z.string().min(1).max(9_000_000),
});

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) throw new Error('PAPER_INTERNAL_SECRET is not set');
  return internal;
}

async function workerErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  const trimmed = text.trim();
  if (!trimmed) return `Worker request failed (${res.status})`;
  try {
    const j = JSON.parse(trimmed) as { error?: unknown };
    if (j && typeof j === 'object') {
      const err = j.error;
      if (typeof err === 'string') return err;
      if (err != null) return String(err);
    }
  } catch {
    /* ignore */
  }
  return trimmed.slice(0, 4096);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = uploadBodySchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const body = parsed.data;

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    workspaceId = ew.workspaceId;
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Workspace setup failed';
    return Response.json({ error: msg }, { status: 503 });
  }

  const res = await fetch(`${workerBase()}/v1/internal/agent/attachments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Paper-Internal': internalSecret(),
    },
    body: JSON.stringify({
      webUserId: session.user.id,
      workspaceId,
      fileName: body.fileName,
      contentType: body.contentType,
      dataBase64: body.dataBase64,
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    return Response.json({ error: await workerErrorMessage(res) }, { status: res.status });
  }

  const data = (await res.json()) as {
    objectKey?: string;
    mimeType?: string;
    fileName?: string;
  };
  return Response.json(data);
}
