/**
 * Central SEO + brand strings. Use `NEXT_PUBLIC_APP_URL` in production for canonical & OG URLs.
 */
export const siteUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

export const siteName = 'Paper';

/** ~155 chars: primary intent + product nouns for SERP snippet */
export const siteDescription =
  'Paper is the open-source control plane for browser meetings, live transcripts, and workspace-scoped AI copilots. Use Cloudflare D1 and R2, optional local Redis, Apache-2.0.';

/** Hero & page title alignment */
export const heroTagline = 'Open-source control plane for live transcripts & meeting copilots';

export const heroTitle = 'Run web meetings with a copilot you control';

export const heroLead = `Capture Google Meet, Microsoft Teams, and Zoom in the browser, stream transcripts to your own stack, and run a per-workspace copilot—Apache-2.0, self-hosted, and built for orgs.`;

export const homeTitle = `${siteName} — open-source control plane for meeting copilots & live transcripts`;

export const softwareApplicationNode = {
  '@type': 'SoftwareApplication' as const,
  name: siteName,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web, Chrome extension, self-hosted',
  offers: { '@type': 'Offer' as const, price: '0', priceCurrency: 'USD' },
  license: 'https://www.apache.org/licenses/LICENSE-2.0',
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
