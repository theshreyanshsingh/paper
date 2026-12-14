import type { DoodleIconName } from '@/components/marketing/doodles';
import { cloudPrice, cloudYearlyPerMonth } from '@/lib/pricing';

/**
 * "Paper vs X" pages and the competitor facts the blog quotes. Every fact about another product
 * comes from that product's own public pages (or reputable press for news items) and carries the
 * date it was checked; each page lists its sources. Paper's column only states what Paper ships.
 */

export type CompareRowKey =
  | 'records'
  | 'platforms'
  | 'price'
  | 'model'
  | 'free'
  | 'openSource'
  | 'ai';

export const compareRowLabels: Record<CompareRowKey, string> = {
  records: 'How it records',
  platforms: 'Where it works',
  price: 'Cheapest paid plan',
  model: 'How you pay',
  free: 'Free option',
  openSource: 'Open source / self-host',
  ai: 'AI costs',
};

/** Paper's side of every comparison table: only what Paper ships today. */
export const paperRow: Record<CompareRowKey, string> = {
  records: 'From your Chrome tab: audio, or video and audio. No bot joins the call.',
  platforms: 'Google Meet, Microsoft Teams and Zoom in Chrome',
  price: `$${cloudPrice.monthly} per workspace a month ($${cloudYearlyPerMonth}/month billed yearly)`,
  model: 'Per workspace: one price for the whole team',
  free: 'No hosted free plan. Self-hosting is free, with every feature.',
  openSource: 'Yes: AGPL-3.0, and you can run it yourself',
  ai: "Your own OpenRouter key, at OpenRouter's price. Paper adds nothing on top.",
};

export type Source = { label: string; url: string };

export type Competitor = {
  slug: string;
  name: string;
  /** ISO date the facts below were last checked against the sources. */
  checkedOn: string;
  /** One neutral sentence on what the product is. */
  summary: string;
  /** Their side of the table, same keys as {@link paperRow}. */
  row: Record<CompareRowKey, string>;
  /** Paper advantages that are true against this product specifically. */
  advantages: { icon: DoodleIconName; title: string; body: string }[];
  /** Where this product is the better choice: kept honest so the page is believable. */
  theyFit: string[];
  sources: Source[];
};

export const competitors: Competitor[] = [
  {
    slug: 'otter',
    name: 'Otter.ai',
    checkedOn: '2026-12-14',
    summary:
      'Otter.ai is one of the best-known AI note-takers, with a meeting bot, desktop and mobile apps, and a Chrome extension.',
    row: {
      records:
        'The Otter Notetaker, a bot that can join Zoom, Meet and Teams from your calendar. Also bot-free through its Mac and Windows app or its Chrome extension (Meet and Teams).',
      platforms: 'Zoom, Google Meet and Microsoft Teams, plus desktop and mobile apps',
      price: 'Pro: $8.33 per user a month billed yearly, $16.99 monthly',
      model: 'Per user',
      free: 'Basic: 300 transcription minutes a month, up to 30 minutes per conversation',
      openSource: 'No',
      ai: 'Included, with a monthly AI Chat allowance on each plan',
    },
    advantages: [
      {
        icon: 'people',
        title: 'One price for the whole team',
        body: 'Paper Cloud is $12 a month per workspace, however many people are in it. Five people on Otter Business cost $99.95 a month billed yearly ($19.99 each). Paper’s AI usage is billed separately by OpenRouter.',
      },
      {
        icon: 'lock',
        title: 'Open source, and yours to host',
        body: 'Read every line of Paper on GitHub, or run it on your own infrastructure for free. Otter is a closed, hosted service.',
      },
      {
        icon: 'sparkle',
        title: 'AI on your own key',
        body: 'Paper runs AI through your own OpenRouter account, at OpenRouter’s price, so you see every request and what it cost. There is no AI allowance inside Paper to run out of.',
      },
      {
        icon: 'meeting',
        title: 'Never a bot, nothing to install',
        body: 'Paper only records from your Chrome tab, so it never adds a participant to the call. Otter’s Notetaker joins as a visible participant; Otter also offers bot-free desktop and Chrome options.',
      },
    ],
    theyFit: [
      'You use the Zoom desktop app, or want to record on your phone or in person.',
      'You want a live transcript while the call is still going.',
      'You want a free hosted plan, or you are one person: Otter Pro billed yearly ($8.33) costs less than Paper Cloud billed yearly ($10) before AI usage.',
      'You want a bot that can attend meetings for you.',
    ],
    sources: [
      { label: 'Otter.ai pricing', url: 'https://otter.ai/pricing' },
      { label: 'Otter.ai home page (Notetaker, desktop app)', url: 'https://otter.ai/' },
      {
        label: 'Otter.ai Chrome extension listing',
        url: 'https://chromewebstore.google.com/detail/otterai-record-transcribe/bnmojkbbkkonlmlfgejehefjldooiedp',
      },
    ],
  },
  {
    slug: 'fireflies',
    name: 'Fireflies.ai',
    checkedOn: '2026-12-14',
    summary:
      'Fireflies.ai records Zoom, Meet and Teams with a meeting bot, a desktop app, or a Chrome extension for Google Meet.',
    row: {
      records:
        'A bot that joins Zoom, Meet and Teams (video needs the bot). Also bot-free through its desktop app, which saves no audio or video, or its Chrome extension for Google Meet.',
      platforms: 'Zoom, Google Meet and Microsoft Teams, plus desktop and mobile apps',
      price: 'Pro: $10 per seat a month billed yearly, $18 monthly',
      model: 'Per seat: every teammate in the workspace counts',
      free: 'Free: 400 minutes of storage per team, 20 one-time AI credits per seat',
      openSource: 'No',
      ai: 'Included, metered with AI credits',
    },
    advantages: [
      {
        icon: 'people',
        title: 'A flat price, not per seat',
        body: 'Five seats on Fireflies Business cost $95 a month billed yearly ($19 each). Paper Cloud is $12 a month for the whole workspace, plus your OpenRouter usage.',
      },
      {
        icon: 'meeting',
        title: 'No bot on all three platforms, in the browser',
        body: 'Paper records Meet, Teams and Zoom from a Chrome tab. Fireflies’ Chrome extension covers Google Meet; for Teams and Zoom without a bot it uses its desktop app.',
      },
      {
        icon: 'saved',
        title: 'Video and a recording to replay, without a bot',
        body: 'Paper can record the tab’s video and audio, and keeps the recording so you can replay any moment. Fireflies records video only through its bot, and its desktop mode saves no audio or video.',
      },
      {
        icon: 'lock',
        title: 'Open source, AI at cost',
        body: 'Paper is AGPL-3.0 and can run on your own infrastructure. AI runs on your own OpenRouter key, with no credit system on top.',
      },
    ],
    theyFit: [
      'You need SOC 2 Type II, ISO 42001 or a HIPAA BAA today.',
      'You record phone calls, in-person meetings or the Zoom desktop app.',
      'You want a free hosted plan.',
      'You want video from a bot that can attend for you.',
    ],
    sources: [
      {
        label: 'Fireflies pricing guide (Fireflies blog, July 2026)',
        url: 'https://fireflies.ai/blog/fireflies-pricing-which-plan-is-right-for-you',
      },
      { label: 'Fireflies pricing page (seat counting)', url: 'https://fireflies.ai/pricing' },
      {
        label: 'How Fireflies joins and records your meetings',
        url: 'https://guide.fireflies.ai/articles/9554534786-how-fireflies-joins-and-records-your-meetings-faqs',
      },
      {
        label: 'Recording without a bot on the Fireflies desktop app',
        url: 'https://guide.fireflies.ai/articles/6666374717-how-to-record-meetings-without-a-bot-on-the-fireflies-desktop-app',
      },
      {
        label: 'Fireflies free plan features',
        url: 'https://guide.fireflies.ai/articles/6176608577-learn-about-fireflies-free-plan-features',
      },
      { label: 'Fireflies trust center', url: 'https://trust.fireflies.ai/' },
    ],
  },
  {
    slug: 'fathom',
    name: 'Fathom',
    checkedOn: '2026-12-15',
    summary:
      'Fathom is a popular AI note-taker with a generous free plan. It records with a bot, or without one through a Mac desktop app in beta.',
    row: {
      records:
        'A bot that joins Zoom, Meet and Teams, or bot-free through its desktop app: in beta on Mac for Zoom, Meet and Slack Huddles, with Windows and Teams still rolling out.',
      platforms: 'Zoom, Google Meet and Microsoft Teams, plus an iOS app for in-person meetings',
      price: 'Team: $15 per user a month billed yearly, $19 monthly',
      model: 'Per user; Team and Business need at least 2 users',
      free: 'Free: unlimited recordings and transcripts, with some AI features limited',
      openSource: 'No',
      ai: 'Included; some AI features are limited on Free',
    },
    advantages: [
      {
        icon: 'people',
        title: 'One price for the workspace',
        body: 'Fathom Team is priced per user with a two-user minimum. Paper Cloud is $12 a month for the whole workspace, plus your OpenRouter usage.',
      },
      {
        icon: 'meeting',
        title: 'No bot on Teams, today',
        body: 'Paper records Meet, Teams and Zoom from a Chrome tab, so it doesn’t depend on a desktop app. Fathom’s bot-free capture is a Mac beta, with Teams and Windows still to come.',
      },
      {
        icon: 'lock',
        title: 'Open source, and yours to host',
        body: 'Paper is AGPL-3.0. Read the code, or run it on your own infrastructure for free. Fathom is a closed, hosted service.',
      },
      {
        icon: 'sparkle',
        title: 'AI on your own account',
        body: 'Paper runs AI through your own OpenRouter account, so you see every request and what it cost.',
      },
    ],
    theyFit: [
      'You want a free hosted plan with unlimited recordings.',
      'You want clips, playlists and CRM sync.',
      'You use the Zoom desktop app, or record in person on an iPhone.',
      'You want an automatic chat message telling people the call is being captured. Paper doesn’t post one, so you tell people yourself.',
    ],
    sources: [
      { label: 'Fathom pricing', url: 'https://www.fathom.ai/pricing' },
      { label: 'Fathom bot-free capture', url: 'https://www.fathom.ai/features/bot-free-capture' },
      { label: 'Fathom help: supported platforms', url: 'https://help.fathom.video/en/articles/296576' },
    ],
  },
  {
    slug: 'granola',
    name: 'Granola',
    checkedOn: '2026-12-15',
    summary:
      'Granola is a desktop note-taker that transcribes your computer’s audio in real time, with no bot, and keeps no recording.',
    row: {
      records:
        'A Mac and Windows app that transcribes your computer’s audio in real time. No bot. It doesn’t save audio or video.',
      platforms: 'Any call that plays through your computer, plus mobile apps for in-person meetings',
      price: 'Business: $14 per user a month, billed monthly',
      model: 'Per active member: “every active member is a seat”',
      free: 'Basic: free, with 30 days of meeting history',
      openSource: 'No',
      ai: 'Included; Basic chats on the “Auto” model only',
    },
    advantages: [
      {
        icon: 'saved',
        title: 'Keep the recording',
        body: 'Paper saves the call’s audio, or video and audio, so you can replay any moment next to the transcript. Granola transcribes in real time and keeps no audio or video.',
      },
      {
        icon: 'people',
        title: 'One price for the workspace',
        body: 'Five members on Granola Business cost $70 a month. Paper Cloud is $12 a month for the whole workspace, plus your OpenRouter usage.',
      },
      {
        icon: 'install',
        title: 'Just a Chrome extension',
        body: 'Paper runs in the browser you already use for Meet, Teams and Zoom. Granola is a desktop app.',
      },
      {
        icon: 'lock',
        title: 'Open source, and yours to host',
        body: 'Paper is AGPL-3.0 and can run on your own infrastructure for free, with AI on your own OpenRouter key.',
      },
    ],
    theyFit: [
      'You take calls in desktop apps such as Zoom or Slack, not in the browser.',
      'You want a live transcript and a notepad during the call.',
      'You need SSO, SCIM, an audit API or HIPAA workspaces (Enterprise), or SOC 2 Type II today.',
      'You want a free plan.',
    ],
    sources: [
      { label: 'Granola pricing', url: 'https://www.granola.ai/pricing' },
      { label: 'Granola help: transcription', url: 'https://docs.granola.ai/help-center/taking-notes/transcription' },
      { label: 'Granola security', url: 'https://www.granola.ai/security' },
    ],
  },
  {
    slug: 'tldv',
    name: 'tl;dv',
    checkedOn: '2026-12-14',
    summary:
      'tl;dv records Google Meet, Zoom and Teams with a meeting bot by default, or audio only with its desktop app.',
    row: {
      records:
        'A bot that joins Meet, Zoom and Teams (the default), or a bot-free desktop app that records system audio only.',
      platforms: 'Google Meet, Zoom and Microsoft Teams, plus a desktop app for other apps',
      price: 'Pro: €18 per seat a month billed yearly, €29 monthly (tl;dv lists prices in euros)',
      model: 'Per seat',
      free: 'Free: unlimited recordings, AI notes for 10 meetings, up to 3 months of history',
      openSource: 'No',
      ai: 'Included; Free has 10 Ask tl;dv questions',
    },
    advantages: [
      {
        icon: 'meeting',
        title: 'No bot, no desktop app',
        body: 'tl;dv uses a bot by default, and its bot-free option is a desktop app that records audio only. Paper records from a Chrome tab, with video if you want it.',
      },
      {
        icon: 'people',
        title: 'One price for the workspace',
        body: 'Five seats on tl;dv Pro cost €90 a month billed yearly. Paper Cloud is $12 a month for the whole workspace, plus your OpenRouter usage.',
      },
      {
        icon: 'lock',
        title: 'Open source, and yours to host',
        body: 'Paper is AGPL-3.0. Read the code, or run it on your own infrastructure for free.',
      },
      {
        icon: 'sparkle',
        title: 'AI on your own key',
        body: 'Paper runs AI through your own OpenRouter account, at OpenRouter’s price.',
      },
    ],
    theyFit: [
      'You want a free hosted plan with unlimited recordings.',
      'You want CRM field mapping, an API, webhooks or an MCP server.',
      'You use the Zoom desktop app or other desktop calling apps.',
      'You need SSO or SCIM (Enterprise).',
    ],
    sources: [
      { label: 'tl;dv pricing', url: 'https://tldv.io/pricing/' },
      { label: 'tl;dv review and plans (tl;dv blog)', url: 'https://tldv.io/blog/tldv-honest-review/' },
      {
        label: 'tl;dv help: recording without a bot',
        url: 'https://support.tldv.io/en/articles/14433337-recording-without-a-bot',
      },
    ],
  },
  {
    slug: 'read-ai',
    name: 'Read.ai',
    checkedOn: '2026-12-15',
    summary:
      'Read.ai is an AI meeting assistant with analytics and coaching. It records with a bot, desktop apps or mobile apps.',
    row: {
      records:
        'A bot (Read Assistant) for Zoom, Teams and Meet, or a bot-free desktop app for Windows and Mac. Mobile apps for in-person meetings.',
      platforms: 'Zoom, Microsoft Teams, Google Meet, Slack Huddles and in person',
      price: 'Pro: $15 per user a month billed yearly, $19.75 monthly',
      model: 'Per user; Enterprise needs 5 or more licenses',
      free: 'Free: 5 meeting transcripts a month, meetings up to 1 hour',
      openSource: 'No',
      ai: 'Included in the plan',
    },
    advantages: [
      {
        icon: 'saved',
        title: 'Replay on every plan',
        body: 'Paper keeps the recording so you can replay any moment. Read.ai adds audio and video playback from its Enterprise plan.',
      },
      {
        icon: 'people',
        title: 'One price for the workspace',
        body: 'Five people on Read.ai Pro cost $75 a month billed yearly. Paper Cloud is $12 a month for the whole workspace, plus your OpenRouter usage.',
      },
      {
        icon: 'install',
        title: 'No bot, no desktop app',
        body: 'Paper records from your Chrome tab. Read.ai’s bot-free option is its desktop app.',
      },
      {
        icon: 'lock',
        title: 'Open source, and yours to host',
        body: 'Paper is AGPL-3.0 and can run on your own infrastructure for free, with AI on your own OpenRouter key.',
      },
    ],
    theyFit: [
      'You want meeting analytics and coaching.',
      'You want integrations such as Notion, Salesforce, HubSpot or Jira.',
      'You need SAML, SCIM, HIPAA or EU hosting (Enterprise+).',
      'You want a free plan, or to record on your phone.',
    ],
    sources: [
      { label: 'Read.ai plans and pricing', url: 'https://www.read.ai/plans-pricing' },
      { label: 'Read.ai desktop app', url: 'https://www.read.ai/desktop' },
    ],
  },
];

export function getCompetitor(slug: string): Competitor | undefined {
  return competitors.find((c) => c.slug === slug);
}

/** "December 14, 2026" from an ISO date, without timezone drift. */
export function formatCheckedOn(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
