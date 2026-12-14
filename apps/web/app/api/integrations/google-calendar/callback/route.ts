import { GOOGLE_CALENDAR_UNAVAILABLE_CODE } from '@paper/shared';
import { auth } from '@/auth';
import {
  appOrigin,
  googleCalendarCookieOptions,
  googleCalendarRedirectUri,
  GOOGLE_CALENDAR_OAUTH_COOKIE,
  settingsPathWithNotice,
  verifyGoogleCalendarOAuthState,
  type GoogleCalendarNotice,
} from '@/lib/google-calendar/oauth';
import { connectErrorCode, connectGoogleCalendar } from '@/lib/google-calendar/worker-api';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Google's redirect after the consent screen (`?code&state`, or `?error&state` when the user said no).
 * Checks the state (signature, expiry, signed-in user) against this browser's cookie, then hands the
 * code to the Worker, which exchanges it and stores the token. Always ends on Settings → Integrations
 * with a short notice, and always clears the cookie.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = appOrigin(req.url);
  const done = (path: string): NextResponse => {
    const res = NextResponse.redirect(new URL(path, origin));
    res.cookies.set(GOOGLE_CALENDAR_OAUTH_COOKIE, '', googleCalendarCookieOptions(req.url, 0));
    res.headers.set('Cache-Control', 'no-store');
    return res;
  };

  const session = await auth();
  const secret = process.env.AUTH_SECRET;
  if (!session?.user?.id || !secret) return done('/login');

  const params = req.nextUrl.searchParams;
  const check = await verifyGoogleCalendarOAuthState({
    state: params.get('state'),
    cookieValue: req.cookies.get(GOOGLE_CALENDAR_OAUTH_COOKIE)?.value,
    webUserId: session.user.id,
    secret,
  });
  if (!check.ok) {
    return done(settingsPathWithNotice(check.workspaceId, check.reason === 'expired' ? 'expired' : 'failed'));
  }
  if (params.get('error')) return done(settingsPathWithNotice(check.workspaceId, 'denied'));
  const code = params.get('code');
  if (!code) return done(settingsPathWithNotice(check.workspaceId, 'failed'));

  let notice: GoogleCalendarNotice = 'failed';
  try {
    const r = await connectGoogleCalendar({
      webUserId: session.user.id,
      code,
      redirectUri: googleCalendarRedirectUri(req.url),
      codeVerifier: check.codeVerifier,
    });
    if (r.ok) notice = 'connected';
    else {
      const reason = connectErrorCode(r.code);
      if (reason === GOOGLE_CALENDAR_UNAVAILABLE_CODE) notice = 'unavailable';
      else if (reason === 'scope_missing') notice = 'scope';
      else console.error('[google-calendar] connect failed', r.status, r.code);
    }
  } catch (error) {
    console.error('[google-calendar] connect failed', error instanceof Error ? error.message : error);
  }
  return done(settingsPathWithNotice(check.workspaceId, notice));
}
