/**
 * Central SEO + brand strings. Use `NEXT_PUBLIC_APP_URL` in production for canonical & OG URLs.
 */
export const siteUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

export const siteName = 'Paper';

/** ~155 chars: primary intent + product nouns for SERP snippet */
export const siteDescription =
  'Paper adds Chrome capture for Meet, Teams & Zoom in the browser: recordings, searchable transcripts after processing, workspace tools. No automated participant joins your call.';

/** Hero eyebrow: short hook above the headline */
export const heroTagline = 'Chrome extension for Meet, Teams, and Zoom';

export const heroTitle = 'Meeting notes from the browser tab you already use';

export const heroLead =
  'Paper saves audio while you host or join in Chrome. After processing you get playback, a searchable transcript, and optional answers tied to what was recorded. Nothing joins your call as an extra participant. You do not get live captions or an in-call copilot during the meeting.';

export const homeTitle = `${siteName} · Browser capture, transcripts, workspace assistant`;

export const softwareApplicationNode = {
  '@type': 'SoftwareApplication' as const,
  name: siteName,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web, Chrome extension',
  offers: { '@type': 'Offer' as const, price: '0', priceCurrency: 'USD' },
  description: siteDescription,
  url: siteUrl,
};

export const webSiteNode = {
  '@type': 'WebSite' as const,
  name: siteName,
  url: siteUrl,
  description: siteDescription,
  publisher: { '@type': 'Organization' as const, name: siteName, url: siteUrl },
} as const;
