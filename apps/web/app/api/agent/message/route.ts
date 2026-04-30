import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { agentAttachmentRefSchema, agentClientContextSchema } from '@paper/shared';
import { z } from 'zod';

export const runtime = 'nodejs';
/** Stream from Worker straight through — do not cache or statically optimize away. */
export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    text: z.string().max(16_000),
    threadId: z.string().uuid().optional().nullable(),
    clientMessageId: z.string().max(128).optional(),
    attachments: z.array(agentAttachmentRefSchema).max(5).optional(),
    recordingIds: z.array(z.string().min(1).max(128)).max(3).optional(),
    clientContext: agentClientContextSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const hasText = v.text.trim().length > 0;
    const hasAtt = (v.attachments?.length ?? 0) > 0;
    const hasRec = (v.recordingIds?.length ?? 0) > 0;
    if (!hasText && !hasAtt && !hasRec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide message text, at least one attachment, or a recording',
        path: ['text'],
      });
    }
  });

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) throw new Error('PAPER_INTERNAL_SECRET is not set');
  return internal;
}

/** Normalize Worker JSON error bodies so the browser never sees nested JSON blobs. */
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
    /* not JSON */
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
  const parsed = bodySchema.safeParse(json);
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

  const hdrs = internalSecret();
  let threadId = body.threadId ?? null;
  if (!threadId) {
    const ct = await fetch(`${workerBase()}/v1/internal/agent/threads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paper-Internal': hdrs,
      },
      body: JSON.stringify({
        webUserId: session.user.id,
        workspaceId,
      }),
      cache: 'no-store',
    });
    if (!ct.ok) {
      return Response.json({ error: await workerErrorMessage(ct) }, { status: ct.status });
    }
    const created = (await ct.json()) as { threadId?: string };
    if (!created.threadId) {
      return Response.json({ error: 'Invalid worker response' }, { status: 502 });
    }
    threadId = created.threadId;
  }

  const streamRes = await fetch(`${workerBase()}/v1/internal/agent/threads/${threadId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Paper-Internal': hdrs,
    },
    body: JSON.stringify({
      webUserId: session.user.id,
      workspaceId,
      text: body.text,
      ...(body.attachments?.length ? { attachments: body.attachments } : {}),
      ...(body.recordingIds?.length ? { recordingIds: body.recordingIds } : {}),
      clientMessageId: body.clientMessageId,
      ...(body.clientContext ? { clientContext: body.clientContext } : {}),
    }),
    cache: 'no-store',
  });

  if (!streamRes.ok) {
    return Response.json({ error: await workerErrorMessage(streamRes), threadId }, { status: streamRes.status });
  }

  const headersOut = new Headers({
    'Content-Type': streamRes.headers.get('Content-Type') ?? 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  if (threadId) {
    headersOut.set('X-Paper-Agent-Thread-Id', threadId);
  }

  return new Response(streamRes.body, { headers: headersOut });
}
