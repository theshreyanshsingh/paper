import { auth } from '@/auth';
import { inviteWorkspaceMemberSafe } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ workspaceId: string }> };

function validationMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const err = (body as { error?: unknown }).error;
  if (!err || typeof err !== 'object') return null;
  const fe = (err as { fieldErrors?: Record<string, string[] | undefined> }).fieldErrors;
  if (fe?.email?.[0]) return 'Enter a valid email address.';
  if (fe?.token?.[0]) return 'Invalid invitation link.';
  return null;
}

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  let email = '';
  let role: 'admin' | 'member' | 'viewer' | undefined;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object') {
      const e = (raw as { email?: unknown }).email;
      if (typeof e === 'string') email = e.trim();
      const r = (raw as { role?: unknown }).role;
      if (r === 'admin' || r === 'member' || r === 'viewer') role = r;
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!email) {
    return NextResponse.json({ error: 'Email is required.' }, { status: 400 });
  }
  const result = await inviteWorkspaceMemberSafe({
    webUserId: session.user.id,
    workspaceId,
    email,
    role,
  });
  if (!result.ok) {
    const friendly = validationMessage(result.body);
    if (friendly) {
      return NextResponse.json({ error: friendly }, { status: 400 });
    }
    const errObj = result.body && typeof result.body === 'object' ? (result.body as { error?: string }) : null;
    if (result.status === 403 && errObj?.error) {
      return NextResponse.json({ error: errObj.error }, { status: 403 });
    }
    if (result.status === 404 && errObj?.error) {
      return NextResponse.json({ error: errObj.error }, { status: 404 });
    }
    return NextResponse.json(
      { error: typeof errObj?.error === 'string' ? errObj.error : 'Invite failed. Try again.' },
      { status: result.status >= 400 && result.status < 600 ? result.status : 502 }
    );
  }
  return NextResponse.json(result.data);
}
