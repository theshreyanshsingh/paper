import { auth } from '@/auth';
import { fetchWorkspaceTeamSnapshot } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  try {
    const snapshot = await fetchWorkspaceTeamSnapshot({
      webUserId: session.user.id,
      workspaceId,
    });
    return NextResponse.json(snapshot);
  } catch (error) {
    return workerErrorResponse(error, 'Could not load team');
  }
}
