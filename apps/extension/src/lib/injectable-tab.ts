/**
 * Pages the in-page panel can be drawn on: http(s), except the Chrome Web Store, where Chrome
 * refuses extension scripts. Everything else (new tab, chrome://, the PDF viewer…) gets the toolbar
 * popup instead.
 */
export function isInjectableUrl(url: string | undefined): boolean {
  if (!url || !(url.startsWith('http://') || url.startsWith('https://'))) {
    return false;
  }
  try {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'chromewebstore.google.com') {
      return false;
    }
    if (hostname === 'chrome.google.com' && (pathname === '/webstore' || pathname.startsWith('/webstore/'))) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export function isSupportedMeetingUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    const { hostname } = new URL(url);
    return (
      hostname === 'meet.google.com' ||
      hostname === 'teams.microsoft.com' ||
      hostname.endsWith('.teams.microsoft.com') ||
      hostname === 'teams.live.com' ||
      hostname.endsWith('.teams.live.com') ||
      hostname === 'teams.cloud.microsoft' ||
      hostname.endsWith('.teams.cloud.microsoft') ||
      hostname === 'zoom.us' ||
      hostname.endsWith('.zoom.us')
    );
  } catch {
    return false;
  }
}

/** The meeting site of a supported URL, as people call it ("Google Meet"); null for other sites. */
export function meetingSiteName(url: string | undefined): string | null {
  if (!url || !isSupportedMeetingUrl(url)) {
    return null;
  }
  const host = new URL(url).hostname;
  if (host === 'meet.google.com') {
    return 'Google Meet';
  }
  if (host === 'zoom.us' || host.endsWith('.zoom.us')) {
    return 'Zoom';
  }
  return 'Microsoft Teams';
}

/** Why a tab that is not a call cannot be recorded (start refused, shortcut on another site). */
export const NOT_A_MEETING_TAB_MESSAGE =
  'Paper records Google Meet, Microsoft Teams and Zoom calls. Open your call’s tab, then click Record there.';

/**
 * A key for the call a tab is in, or null when the URL is not an actual call (a meeting site's
 * home page, the Zoom launcher page). Used to ask once per call whether to record it.
 */
export function meetingCallKey(url: string | undefined): string | null {
  if (!url || !isSupportedMeetingUrl(url)) {
    return null;
  }
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname;
  if (host === 'meet.google.com') {
    const m = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:\/|$)/.exec(u.pathname);
    return m ? `meet:${m[1]}` : null;
  }
  if (host === 'zoom.us' || host.endsWith('.zoom.us')) {
    // The Zoom web client (`/wc/<id>/join`, `/wc/join/<id>`), not the `/j/<id>` launcher page.
    const m = /^\/wc\/(?:join\/)?(\d{9,12})(?:\/|$)/.exec(u.pathname);
    return m ? `zoom:${m[1]}` : null;
  }
  // Teams web: the call is in the URL (often in the hash) as `meetup-join` or `/meet/<id>`.
  const m = /(meetup-join\/[^?&#]+|\/meet\/\d+)/.exec(`${u.pathname}${u.hash}`);
  return m ? `teams:${m[1]}` : null;
}
