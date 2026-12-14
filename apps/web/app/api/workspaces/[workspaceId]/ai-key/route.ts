import { auth } from '@/auth';
import {
  fetchWorkspaceAiKeyStatus,
  removeWorkspaceAiKey,
  saveWorkspaceAiKey,
  type WorkspaceAiKeyResult,
} from '@/lib/workspace-ai-key-api';
import { workerErrorResponse } from '@/lib/worker-error-response';
import { NextResponse } from 'next/server';

/**
 * Workspace OpenRouter key: GET status (any member), PUT `{ apiKey }` / DELETE (owners and admins;
 * the Worker enforces the role). Responses carry only the masked status, never the key.
 */

type Ctx = { params: Promise<{ workspaceId: string }> };

function toResponse(r: WorkspaceAiKeyResult, fallback: string): NextResponse {
  if (r.ok) {
    return NextResponse.json(r.status, { headers: { 'Cache-Control': 'no-store' } });
  }
  // 4xx (bad key, not an admin) and 503 (feature unavailable) carry a short user-facing message.
  if ((r.status >= 400 && r.status < 500) || r.status === 503) {
    return NextResponse.json({ error: r.error ?? fallback }, { status: r.status });
  }
  if (r.status === 502 && r.error) {
    return NextResponse.json({ error: r.error }, { status: 502 });
  }
  console.error('[ai-key]', fallback, r.status);
  return NextResponse.json({ error: fallback }, { status: 502 });
}

async function sessionUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const webUserId = await sessionUserId();
  if (!webUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { workspaceId } = await params;
  try {
    return toResponse(await fetchWorkspaceAiKeyStatus({ webUserId, workspaceId }), 'Could not load the OpenRouter key');
  } catch (error) {
    return workerErrorResponse(error, 'Could not load the OpenRouter key');
  }
}

export async function PUT(req: Request, { params }: Ctx): Promise<NextResponse> {
  const webUserId = await sessionUserId();
  if (!webUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { workspaceId } = await params;
  let apiKey: string | null = null;
  try {
    const raw: unknown = await req.json();
    const v = raw && typeof raw === 'object' ? (raw as { apiKey?: unknown }).apiKey : undefined;
    apiKey = typeof v === 'string' ? v : null;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!apiKey?.trim()) {
    return NextResponse.json({ error: 'Paste an OpenRouter API key.' }, { status: 400 });
  }
  try {
    return toResponse(await saveWorkspaceAiKey({ webUserId, workspaceId, apiKey }), 'Could not save the OpenRouter key');
  } catch (error) {
    return workerErrorResponse(error, 'Could not save the OpenRouter key');
  }
}

export async function DELETE(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const webUserId = await sessionUserId();
  if (!webUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { workspaceId } = await params;
  try {
    return toResponse(await removeWorkspaceAiKey({ webUserId, workspaceId }), 'Could not remove the OpenRouter key');
  } catch (error) {
    return workerErrorResponse(error, 'Could not remove the OpenRouter key');
  }
}
