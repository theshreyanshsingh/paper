import { auth } from '@/auth';
import { fetchUserPreferences, saveUserPreferences } from '@/lib/workspace-api';
import { coerceDashboardChatModelId, isAllowedDashboardChatModelId, normalizeIanaTimeZone } from '@paper/shared';
import { NextResponse } from 'next/server';
import { workerErrorResponse } from '@/lib/worker-error-response';

export async function GET(): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const prefs = await fetchUserPreferences({ webUserId: session.user.id });
    return NextResponse.json(prefs);
  } catch (error) {
    return workerErrorResponse(error, 'Could not load preferences');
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
  let weeklyDigestEnabled: boolean | undefined;
  let timezone: string | undefined;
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
      if ('weeklyDigestEnabled' in r && typeof r.weeklyDigestEnabled === 'boolean') {
        weeklyDigestEnabled = r.weeklyDigestEnabled;
      }
      if ('timezone' in r) {
        // Browser `Intl` zone (dashboard sync). Checked here and again by the Worker.
        const tz = normalizeIanaTimeZone(r.timezone);
        if (!tz) {
          return NextResponse.json({ error: 'Invalid timezone' }, { status: 400 });
        }
        timezone = tz;
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (
    popupAiModelId === undefined &&
    dashboardChatModelId === undefined &&
    participantEmailsEnabled === undefined &&
    weeklyDigestEnabled === undefined &&
    timezone === undefined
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
      ...(weeklyDigestEnabled !== undefined ? { weeklyDigestEnabled } : {}),
      ...(timezone !== undefined ? { timezone } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return workerErrorResponse(error, 'Could not save preferences');
  }
}
