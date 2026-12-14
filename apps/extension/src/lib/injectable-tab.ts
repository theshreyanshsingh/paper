export function isInjectableUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  return url.startsWith('http://') || url.startsWith('https://');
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
