import { auth } from '@/auth';
import { fetchUserPreferences, saveUserPreferences } from '@/lib/workspace-api';
import { coerceDashboardChatModelId, isAllowedDashboardChatModelId } from '@paper/shared';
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
  let popupAiModelId: string | null | undefined;
  let dashboardChatModelId: string | null | undefined;
  let participantEmailsEnabled: boolean | undefined;
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>;
      if ('popupAiModelId' in r) {
        const v = r.popupAiModelId;
        if (v === null) popupAiModelId = null;
        else if (typeof v === 'string') popupAiModelId = v;
      }
      if ('dashboardChatModelId' in r) {
        const v = r.dashboardChatModelId;
        if (v === null) dashboardChatModelId = null;
        else if (typeof v === 'string') dashboardChatModelId = v;
      }
      if ('participantEmailsEnabled' in r && typeof r.participantEmailsEnabled === 'boolean') {
        participantEmailsEnabled = r.participantEmailsEnabled;
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (
    popupAiModelId === undefined &&
    dashboardChatModelId === undefined &&
    participantEmailsEnabled === undefined
  ) {
    return NextResponse.json({ error: 'No preference fields supplied' }, { status: 400 });
  }
  if (dashboardChatModelId != null && dashboardChatModelId.trim()) {
    const normalized = coerceDashboardChatModelId(dashboardChatModelId.trim());
    if (!isAllowedDashboardChatModelId(normalized)) {
      return NextResponse.json({ error: 'Invalid dashboard chat model' }, { status: 400 });
    }
    dashboardChatModelId = normalized;
  }
  try {
    await saveUserPreferences({
      webUserId: session.user.id,
      ...(popupAiModelId !== undefined ? { popupAiModelId } : {}),
      ...(dashboardChatModelId !== undefined ? { dashboardChatModelId } : {}),
      ...(participantEmailsEnabled !== undefined ? { participantEmailsEnabled } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
