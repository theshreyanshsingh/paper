import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { workspaceSetupErrorResponse } from '@/lib/worker-error-response';
import { shouldOfferFollowUpSuggestions } from '@/lib/derive-follow-up-questions';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  lastUserMessage: z.string().max(8000),
  lastAssistantMessage: z.string().max(24_000),
  /**
   * Workspace of the thread (its OpenRouter key pays for the suggestions). The Worker checks
   * membership. Omitted: the personal workspace.
   */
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

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { lastUserMessage, lastAssistantMessage } = parsed.data;
  const a = lastAssistantMessage.trim();
  if (!a) {
    return Response.json({ error: 'lastAssistantMessage is required' }, { status: 400 });
  }

  if (
    !shouldOfferFollowUpSuggestions({
      lastUser: lastUserMessage,
      lastAssistant: lastAssistantMessage,
    })
  ) {
    return Response.json({ questions: [] });
  }

  let workspaceId: string;
  if (parsed.data.workspaceId) {
    workspaceId = parsed.data.workspaceId;
  } else {
    try {
      const ew = await ensureWebWorkspace({
        webUserId: session.user.id,
        email: session.user.email,
        name: session.user.name,
      });
      workspaceId = ew.workspaceId;
    } catch (e) {
      return workspaceSetupErrorResponse(e);
    }
  }

  let res: Response;
  try {
    res = await fetch(`${workerBase()}/v1/internal/agent/follow-up-suggestions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paper-Internal': internalSecret(),
      },
      body: JSON.stringify({
        webUserId: session.user.id,
        workspaceId,
        lastUserMessage,
        lastAssistantMessage,
      }),
      cache: 'no-store',
    });
  } catch {
    return Response.json({ questions: [], error: 'upstream_unavailable' }, { status: 503 });
  }

  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    console.error('[agent/follow-up-suggestions]', res.status, payload);
    return Response.json({ questions: [], error: 'upstream_error' }, { status: res.status });
  }

  const data = payload as { questions?: unknown };
  const questions = Array.isArray(data.questions)
    ? data.questions.filter((q): q is string => typeof q === 'string' && q.trim().length >= 10)
    : [];

  return Response.json({ questions });
}
