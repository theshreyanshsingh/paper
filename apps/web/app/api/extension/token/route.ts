import { auth } from '@/auth';
import { mintExtensionToken } from '@/lib/extension-token';
import { paperExtensionTokenResponseSchema } from '@paper/shared';
import { NextResponse } from 'next/server';

export async function POST(): Promise<NextResponse> {
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const base = (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    return NextResponse.json({ error: 'PAPER_INTERNAL_SECRET is not set' }, { status: 500 });
  }

  const res = await fetch(`${base}/v1/internal/extension/ensure-user`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internal },
    body: JSON.stringify({
      webUserId: session.user.id,
      email: email.trim().toLowerCase(),
      name: session.user.name ?? null,
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    console.error('[api/extension/token] ensure-user failed', res.status, t);
    return NextResponse.json({ error: 'Could not link account' }, { status: 502 });
  }
  const raw = (await res.json()) as { d1UserId: string; workspaceId: string };
  const { d1UserId, workspaceId } = raw;
  if (!d1UserId || !workspaceId) {
    return NextResponse.json({ error: 'Invalid ensure-user response' }, { status: 502 });
  }

  const { token, expiresAt } = await mintExtensionToken({
    d1UserId,
    webUserId: session.user.id,
    email: email.trim().toLowerCase(),
    workspaceId,
  });

  const out = {
    token,
    expiresAt: expiresAt.toISOString(),
    user: {
      id: session.user.id,
      d1UserId,
      email: email.trim().toLowerCase(),
      name: session.user.name ?? null,
    },
    workspaceId,
  };
  return NextResponse.json(paperExtensionTokenResponseSchema.parse(out));
}
