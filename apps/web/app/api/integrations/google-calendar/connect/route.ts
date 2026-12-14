import { auth } from '@/auth';
import {
  appOrigin,
  createGoogleCalendarOAuthState,
  googleCalendarAuthorizationUrl,
  googleCalendarCookieOptions,
  googleCalendarRedirectUri,
  googleCalendarWebClientId,
  GOOGLE_CALENDAR_OAUTH_COOKIE,
  safeWorkspaceId,
  settingsPathWithNotice,
} from '@/lib/google-calendar/oauth';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * `GET ?workspaceId=<id>`: starts connecting the signed-in user's Google Calendar. Sends the browser to
 * Google's consent screen; Google returns to `./callback`, which then goes back to that workspace's
 * Settings → Integrations.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = appOrigin(req.url);
  const workspaceId = safeWorkspaceId(req.nextUrl.searchParams.get('workspaceId'));
  const session = await auth();
  if (!session?.user?.id) {
    const back = workspaceId ? `/w/${workspaceId}/settings?section=integrations` : '/dashboard';
    return NextResponse.redirect(new URL(`/login?callbackUrl=${encodeURIComponent(back)}`, origin));
  }
  const clientId = googleCalendarWebClientId();
  const secret = process.env.AUTH_SECRET;
  if (!clientId || !secret) {
    return NextResponse.redirect(new URL(settingsPathWithNotice(workspaceId, 'unavailable'), origin));
  }
  const start = await createGoogleCalendarOAuthState({ webUserId: session.user.id, workspaceId, secret });
  const res = NextResponse.redirect(
    googleCalendarAuthorizationUrl({
      clientId,
      redirectUri: googleCalendarRedirectUri(req.url),
      state: start.state,
      codeChallenge: start.codeChallenge,
    })
  );
  res.cookies.set(GOOGLE_CALENDAR_OAUTH_COOKIE, start.cookieValue, googleCalendarCookieOptions(req.url));
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
