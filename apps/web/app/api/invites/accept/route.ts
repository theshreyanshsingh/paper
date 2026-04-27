import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { postInternalResult } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type AcceptOut = { ok: true; workspaceId: string; alreadyMember: boolean };

export async function POST(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let token = '';
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && typeof (raw as { token?: unknown }).token === 'string') {
      token = (raw as { token: string }).token.trim();
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!token) {
    return NextResponse.json({ error: 'Token required' }, { status: 400 });
  }
  try {
    await ensureWebWorkspace({
      webUserId: session.user.id,
      email: session.user.email,
      name: session.user.name ?? null,
    });
  } catch {
    return NextResponse.json({ error: 'Could not prepare your account. Try again.' }, { status: 502 });
  }
  const result = await postInternalResult<AcceptOut>('/v1/internal/workspace/accept-invite', {
    webUserId: session.user.id,
    token,
  });
  if (!result.ok) {
    const body = result.body as { error?: string } | null;
    const msg = typeof body?.error === 'string' ? body.error : 'Could not accept invitation.';
    const status = result.status === 403 ? 403 : result.status === 404 ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
  return NextResponse.json(result.data);
}
