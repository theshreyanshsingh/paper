import { auth } from '@/auth';
import { fetchUserPreferences, saveUserPreferences } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

export async function GET(): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const prefs = await fetchUserPreferences({ webUserId: session.user.id });
    return NextResponse.json(prefs);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

export async function PATCH(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let popupAiModelId: string | null = null;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && 'popupAiModelId' in raw) {
      const v = (raw as { popupAiModelId?: unknown }).popupAiModelId;
      if (v === null) popupAiModelId = null;
      else if (typeof v === 'string') popupAiModelId = v;
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  try {
    await saveUserPreferences({ webUserId: session.user.id, popupAiModelId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
