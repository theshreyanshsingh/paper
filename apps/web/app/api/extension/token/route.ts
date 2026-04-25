import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { mintExtensionToken } from '@/lib/extension-token';
import { paperExtensionTokenResponseSchema } from '@paper/shared';
import { NextResponse } from 'next/server';

export async function POST(): Promise<NextResponse> {
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let ensured: Awaited<ReturnType<typeof ensureWebWorkspace>>;
  try {
    ensured = await ensureWebWorkspace({
      webUserId: session.user.id,
      email,
      name: session.user.name ?? null,
    });
  } catch (error) {
    console.error('[api/extension/token] ensure-user failed', error);
    return NextResponse.json({ error: 'Could not link account' }, { status: 502 });
  }

  const { d1UserId, workspaceId } = ensured;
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
