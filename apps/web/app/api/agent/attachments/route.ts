import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { workerHttpErrorResponse, workspaceSetupErrorResponse } from '@/lib/worker-error-response';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uploadBodySchema = z.object({
  fileName: z.string().min(1).max(512),
  contentType: z.string().min(1).max(256),
  dataBase64: z.string().min(1).max(9_000_000),
  /** Workspace of the thread the file is sent to (keys are workspace-scoped). Worker checks membership. */
  workspaceId: z.string().min(1).max(128).optional(),
});

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) throw new Error('PAPER_INTERNAL_SECRET is not set');
  return internal;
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
    workspaceId = body.workspaceId ?? ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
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
    return workerHttpErrorResponse(res, 'Upload failed');
  }

  const data = (await res.json()) as {
    objectKey?: string;
    mimeType?: string;
    fileName?: string;
  };
  return Response.json(data);
}
