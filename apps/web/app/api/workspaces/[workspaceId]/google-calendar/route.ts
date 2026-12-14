import { auth } from '@/auth';
import { getWorkspaceGoogleCalendar, setWorkspaceGoogleCalendar } from '@/lib/workspace-api';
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
    const data = await getWorkspaceGoogleCalendar({
      webUserId: session.user.id,
      workspaceId,
    });
    return NextResponse.json(data);
  } catch (error) {
    return workerErrorResponse(error, 'Google Calendar request failed');
  }
}

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  const body: unknown = await req.json().catch(() => null);
  const connected =
    typeof body === 'object' && body && 'connected' in body
      ? Boolean((body as { connected: unknown }).connected)
      : null;
  if (connected == null) {
    return NextResponse.json({ error: 'connected (boolean) required' }, { status: 400 });
  }
  try {
    const data = await setWorkspaceGoogleCalendar({
      webUserId: session.user.id,
      workspaceId,
      connected,
    });
    return NextResponse.json(data);
  } catch (error) {
    return workerErrorResponse(error, 'Google Calendar request failed');
  }
}
