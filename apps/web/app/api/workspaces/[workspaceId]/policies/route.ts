import { auth } from '@/auth';
import { updateWorkspacePolicies } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function PATCH(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  let membersCanInvite = false;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'membersCanInvite' in raw) {
      const v = (raw as { membersCanInvite?: unknown }).membersCanInvite;
      membersCanInvite = Boolean(v);
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  try {
    await updateWorkspacePolicies({
      webUserId: session.user.id,
      workspaceId,
      membersCanInvite,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return workerErrorResponse(error, 'Could not update workspace policies');
  }
}
