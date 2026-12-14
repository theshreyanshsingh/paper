import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { agentSeedBranchTurnSchema } from '@paper/shared';
import { NextResponse } from 'next/server';
import { workerHttpErrorResponse, workspaceSetupErrorResponse } from '@/lib/worker-error-response';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    turns: z.array(agentSeedBranchTurnSchema).min(1).max(160),
    parentThreadId: z.string().uuid().optional(),
    branchAnchorMessageId: z.string().uuid().optional(),
    /** Workspace of the parent thread; the branch is created there. Worker checks membership. */
    workspaceId: z.string().min(1).max(128).optional(),
  })
  .superRefine((v, ctx) => {
    const hasParent = Boolean(v.parentThreadId?.trim());
    const hasAnchor = Boolean(v.branchAnchorMessageId?.trim());
    if (hasParent !== hasAnchor) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'parentThreadId and branchAnchorMessageId must both be set or both omitted',
        path: ['parentThreadId'],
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

/** Proxies Workers internal POST — creates thread + persists branched transcript (no agent run). */
export async function POST(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  let workspaceId: string;
  try {
    const ew = await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    workspaceId = parsed.data.workspaceId ?? ew.workspaceId;
  } catch (e) {
    return workspaceSetupErrorResponse(e);
  }

  const hdrs = internalSecret();
  const res = await fetch(`${workerBase()}/v1/internal/agent/threads/seed-branch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Paper-Internal': hdrs,
    },
    body: JSON.stringify({
      webUserId: session.user.id,
      workspaceId,
      turns: parsed.data.turns,
      ...(parsed.data.parentThreadId?.trim() && parsed.data.branchAnchorMessageId?.trim()
        ? {
            parentThreadId: parsed.data.parentThreadId.trim(),
            branchAnchorMessageId: parsed.data.branchAnchorMessageId.trim(),
          }
        : {}),
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    return workerHttpErrorResponse(res, 'Could not create branch');
  }

  const data = (await res.json()) as { threadId?: string; inheritedTurnCount?: number };
  return NextResponse.json(data);
}
