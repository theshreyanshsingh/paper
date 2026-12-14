import type { Source } from '@/lib/compare';

/**
 * Blog articles. Plain data rendered by `app/(marketing)/blog/[slug]`. Claims about other products
 * must match `lib/compare.ts` (same sources, same check date); claims about Paper must match what
 * Paper ships.
 */

export type BlogBlock =
  | { kind: 'p'; text: string }
  | { kind: 'h2'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'note'; text: string };

export type BlogPost = {
  slug: string;
  title: string;
  /** Meta description and the excerpt on the blog index. */
  description: string;
  /** ISO date. */
  date: string;
  readMinutes: number;
  body: BlogBlock[];
  /** Compare pages to link at the end (`lib/compare.ts` slugs). */
  related?: string[];
  /** Pages the article's facts about other products come from, checked on `date`. */
  sources?: Source[];
};

export const blogPosts: BlogPost[] = [
  {
    slug: 'record-google-meet-without-a-bot',
    title: 'How to record a Google Meet call without a bot',
    description:
      'Record and transcribe a Google Meet call from your own Chrome tab, so no extra participant joins the meeting. Step by step.',
    date: '2026-12-14',
    readMinutes: 4,
    related: ['otter', 'fireflies'],
    body: [
      {
        kind: 'p',
        text: 'Many AI note-takers send a bot into your meeting. It shows up in the participant list, and somebody usually asks who invited it. If you only want notes from a call you are already in, you can record the tab you are using instead.',
      },
      { kind: 'h2', text: 'What you need' },
      {
        kind: 'list',
        items: [
          'Google Chrome on a computer.',
          'The Paper extension, from the Chrome Web Store.',
          'A Paper account: Paper Cloud, or your own self-hosted Paper.',
        ],
      },
      { kind: 'h2', text: 'Step by step' },
      {
        kind: 'list',
        items: [
          'Join your Google Meet call in Chrome, the way you normally do.',
          'Click the Paper icon in the Chrome toolbar. The Paper panel opens on the meeting tab.',
          'Choose audio only, or video and audio, and press Record. You can include your microphone so your own voice is in the recording.',
          'Keep talking. Paper records the tab, not the call, so nobody else is added to the meeting.',
          'Press Stop when you are done. The meeting page opens while the last part uploads, and the transcript and summary follow.',
        ],
      },
      { kind: 'h2', text: 'What you get after the call' },
      {
        kind: 'p',
        text: 'A full transcript, a summary with the action items and key decisions, and the recording to replay. You can translate the summary and transcript, ask Paper questions about the call, and share the meeting with people by email.',
      },
      { kind: 'h2', text: 'Does the same work for Teams and Zoom?' },
      {
        kind: 'p',
        text: 'Yes for Microsoft Teams and Zoom when you join them in Chrome. The Zoom desktop app is outside Chrome, so Paper cannot record it: join from the browser instead.',
      },
      {
        kind: 'note',
        text: 'Recording laws differ between countries and states. Tell people when you record a call, and only record where you are allowed to.',
      },
    ],
  },
  {
    slug: 'meeting-bots-vs-browser-capture',
    title: 'Meeting bots vs. browser capture: what changes for everyone on the call',
    description:
      'A note-taker bot joins your meeting as a participant. Browser capture records from your own tab. Here is what that difference means in practice.',
    date: '2026-12-14',
    readMinutes: 5,
    related: ['otter', 'fireflies', 'fathom'],
    body: [
      {
        kind: 'p',
        text: 'There are two common ways an AI note-taker gets the audio of a meeting. One sends a bot into the call as an extra participant. The other records on your own computer, from the app or browser tab you are already using. Both can produce a transcript and a summary. They feel very different to the people on the call.',
      },
      { kind: 'h2', text: 'How a meeting bot works' },
      {
        kind: 'p',
        text: 'The bot is a separate participant that the meeting platform admits like any guest. It appears in the participant list, often with the tool’s name, and records what it hears from the call. Because it is its own participant, it can attend without you, and some tools add it to calendar events automatically.',
      },
      { kind: 'h2', text: 'How browser capture works' },
      {
        kind: 'p',
        text: 'Paper records the Chrome tab your meeting is in, plus your microphone if you choose. Nothing joins the call, so the participant list stays the same. The trade-off: you have to be in the meeting, in Chrome, for it to be recorded.',
      },
      { kind: 'h2', text: 'What changes in practice' },
      {
        kind: 'list',
        items: [
          'Guests see no extra attendee, and nobody has to admit one from the waiting room.',
          'Nothing is recorded when you are not there, because the recording runs on your computer.',
          'The recording is saved on your computer as it goes, so a dropped connection does not lose the meeting.',
          'You still need to tell people you are recording. Not seeing a bot does not change that.',
        ],
      },
      { kind: 'h2', text: 'When a bot is the better choice' },
      {
        kind: 'p',
        text: 'If you want notes from meetings you will not attend, or from the Zoom desktop app, a bot or a desktop app is the right tool. If you are in the meeting anyway and would rather not add a guest, recording your own tab is simpler.',
      },
    ],
  },
  {
    slug: 'per-workspace-pricing',
    title: 'Why Paper is priced per workspace, not per seat',
    description:
      'Most meeting note-takers charge for every person. Paper Cloud charges one flat price per workspace. Here is how that works and why.',
    date: '2026-12-14',
    readMinutes: 3,
    related: ['otter', 'fireflies'],
    body: [
      {
        kind: 'p',
        text: 'Per-seat pricing means the bill grows every time someone new needs to read the notes. Teams end up sharing logins, or leaving people out of the meetings they should see.',
      },
      { kind: 'h2', text: 'How Paper Cloud is priced' },
      {
        kind: 'list',
        items: [
          'Paper Cloud is $12 per workspace a month, or $120 a year.',
          'One subscription covers everyone in that workspace.',
          'Every feature is included. There is no higher tier to unlock.',
          'AI runs on your own OpenRouter key, so heavy and light users do not subsidise each other.',
        ],
      },
      { kind: 'h2', text: 'Why we can do it' },
      {
        kind: 'p',
        text: 'The expensive part of a note-taker is the AI: transcription and summaries. Paper Cloud does not resell AI. You pay OpenRouter directly for what you use, at OpenRouter’s price, and Paper’s fee only covers hosting. That is why the price does not need to scale with the number of people.',
      },
      { kind: 'h2', text: 'And if you would rather not pay at all' },
      {
        kind: 'p',
        text: 'Paper is open source under AGPL-3.0. You can run it on your own infrastructure for free, with every feature.',
      },
    ],
  },
  {
    slug: 'bring-your-own-openrouter-key',
    title: 'Bring your own AI key: how Paper Cloud keeps AI at cost',
    description:
      'Paper Cloud runs transcription, summaries and Ask Paper on your own OpenRouter key. What that means, how to set it up, and how to keep spending in check.',
    date: '2026-12-14',
    readMinutes: 4,
    related: ['otter', 'fireflies'],
    body: [
      {
        kind: 'p',
        text: 'Paper uses AI for transcripts, summaries, titles, translation, search and Ask Paper. On Paper Cloud, all of it runs on an OpenRouter key that belongs to your workspace. OpenRouter bills you directly for what you use, and Paper adds nothing on top.',
      },
      { kind: 'h2', text: 'Setting it up' },
      {
        kind: 'list',
        items: [
          'Create an API key in your OpenRouter account.',
          'In Paper, open Settings, then AI settings, and paste the key. Workspace owners and admins can do this.',
          'Paper checks the key with OpenRouter before saving it.',
        ],
      },
      { kind: 'h2', text: 'How the key is kept safe' },
      {
        kind: 'p',
        text: 'The key is encrypted before it is stored, and Paper only ever shows its last four characters. It is tied to your workspace: it is never used for anyone else’s meetings.',
      },
      { kind: 'h2', text: 'Keeping spending in check' },
      {
        kind: 'list',
        items: [
          'Your OpenRouter account shows every request Paper makes.',
          'You can set a spending limit on the key you give Paper.',
          'If OpenRouter rejects the key or it runs out of credits, Paper stops and tells you, instead of failing silently.',
        ],
      },
      {
        kind: 'note',
        text: 'Self-hosting Paper? You can use one platform key for everyone, or let each workspace add its own.',
      },
    ],
  },
  {
    slug: 'recordings-that-survive-crashes',
    title: 'What happens to your recording if Chrome crashes',
    description:
      'Paper saves the recording on your computer every 20 seconds and finishes the upload when Chrome is back. Here is how that works.',
    date: '2026-12-14',
    readMinutes: 3,
    related: ['otter', 'fireflies'],
    body: [
      {
        kind: 'p',
        text: 'A note-taker is only useful if the meeting actually gets recorded. Laptops sleep, Wi-Fi drops and browsers crash, usually in the most important call of the week.',
      },
      { kind: 'h2', text: 'How Paper records' },
      {
        kind: 'p',
        text: 'Paper cuts the recording into parts of 20 seconds. Each part is saved on your computer first, then uploaded in order. If the upload fails, the part waits on your computer and Paper tries again.',
      },
      { kind: 'h2', text: 'If the connection drops' },
      {
        kind: 'p',
        text: 'Recording carries on, because it does not depend on the network. Parts queue up on your computer and upload when you are back online.',
      },
      { kind: 'h2', text: 'If Chrome crashes' },
      {
        kind: 'p',
        text: 'Parts that were already saved stay on your computer. When Chrome is back, Paper finishes uploading them, and the transcript and summary are made from what was recorded.',
      },
      {
        kind: 'note',
        text: 'Paper records from your browser, so it needs Chrome to be running. Audio from while Chrome was closed cannot be recovered.',
      },
    ],
  },
  {
    slug: 'open-source-meeting-notes',
    title: 'Open-source meeting notes: what AGPL-3.0 means for your team',
    description:
      'Paper is open source under AGPL-3.0. What you can do with it, what the license asks in return, and when self-hosting makes sense.',
    date: '2026-12-14',
    readMinutes: 4,
    related: ['otter', 'fireflies', 'fathom'],
    body: [
      {
        kind: 'p',
        text: 'Meeting recordings are some of the most sensitive data a company has. With an open-source note-taker, you can read exactly what happens to them, and run the whole thing yourself if you want to.',
      },
      { kind: 'h2', text: 'What you can do' },
      {
        kind: 'list',
        items: [
          'Read all of Paper’s code on GitHub.',
          'Run Paper on your own infrastructure for free, with every feature.',
          'Change it to fit how your team works.',
        ],
      },
      { kind: 'h2', text: 'What AGPL-3.0 asks in return' },
      {
        kind: 'p',
        text: 'If you modify Paper and let other people use your modified version over a network, you have to offer them the source code of your changes. Running Paper unmodified, or modifying it only for your own use, does not trigger that.',
      },
      { kind: 'h2', text: 'What self-hosting takes' },
      {
        kind: 'p',
        text: 'Paper runs on Cloudflare Workers with D1 and R2, plus Postgres and Redis, and uses OpenRouter for AI. The self-hosting guide on GitHub walks through each piece. If you would rather not run it, Paper Cloud hosts the same code for $12 per workspace a month.',
      },
      {
        kind: 'note',
        text: 'This article is a plain-language summary, not legal advice. The license text on GitHub is what counts.',
      },
    ],
  },
  {
    slug: 'otter-ai-alternatives',
    title: 'Otter.ai alternatives: how the popular note-takers compare',
    description:
      'Looking for an Otter.ai alternative? How Fireflies, Fathom, Granola and Paper record, what they cost, and who each one suits.',
    date: '2026-12-15',
    readMinutes: 6,
    related: ['otter', 'fireflies', 'fathom', 'granola'],
    body: [
      {
        kind: 'p',
        text: 'Otter.ai is one of the best-known AI note-takers. Its Pro plan is $8.33 per user a month billed yearly, and it can record with a bot, a desktop app or a Chrome extension. If you are looking elsewhere, it is usually for one of three reasons: the price grows with every person, you would rather not have a bot in the call, or you want more control over your data.',
      },
      { kind: 'h2', text: 'What to compare' },
      {
        kind: 'list',
        items: [
          'How it records: a bot that joins the call, a desktop app, or a browser extension.',
          'What it keeps: some tools save the recording, some only keep the transcript.',
          'How you pay: per person, or one price for the team.',
          'Who runs it: a hosted service only, or software you can host yourself.',
        ],
      },
      { kind: 'h2', text: 'Fireflies.ai' },
      {
        kind: 'p',
        text: 'Fireflies records with a bot on Zoom, Meet and Teams, with a desktop app, or with a Chrome extension for Google Meet. Video needs the bot. Pro is $10 per seat a month billed yearly, and it has a free plan. It suits teams that want a bot to attend for them and compliance paperwork such as SOC 2 Type II.',
      },
      { kind: 'h2', text: 'Fathom' },
      {
        kind: 'p',
        text: 'Fathom’s free plan includes unlimited recordings and transcripts. It records with a bot, or without one through a Mac desktop app that is still in beta. Team is $15 per user a month billed yearly, with a two-user minimum. It suits people who want a strong free plan and video clips.',
      },
      { kind: 'h2', text: 'Granola' },
      {
        kind: 'p',
        text: 'Granola is a desktop app that transcribes your computer’s audio in real time, with no bot. It keeps no audio or video. Business is $14 per user a month. It suits people who take calls in desktop apps and like writing notes during the call.',
      },
      { kind: 'h2', text: 'Paper' },
      {
        kind: 'p',
        text: 'Paper records Meet, Teams and Zoom from your Chrome tab, so no bot joins the call, and keeps the audio, or video and audio, for replay. Paper Cloud is $12 a month per workspace, for everyone in it, and AI runs on your own OpenRouter key at OpenRouter’s price. Paper is open source under AGPL-3.0, so you can also run it yourself for free.',
      },
      {
        kind: 'note',
        text: 'Paper has no hosted free plan, and for one person paying yearly, Otter Pro costs less than Paper Cloud before AI usage. Paper pays off once a team shares it.',
      },
    ],
    sources: [
      { label: 'Otter.ai pricing', url: 'https://otter.ai/pricing' },
      {
        label: 'Fireflies pricing guide (Fireflies blog)',
        url: 'https://fireflies.ai/blog/fireflies-pricing-which-plan-is-right-for-you',
      },
      {
        label: 'How Fireflies joins and records your meetings',
        url: 'https://guide.fireflies.ai/articles/9554534786-how-fireflies-joins-and-records-your-meetings-faqs',
      },
      { label: 'Fathom pricing', url: 'https://www.fathom.ai/pricing' },
      { label: 'Fathom bot-free capture', url: 'https://www.fathom.ai/features/bot-free-capture' },
      { label: 'Granola pricing', url: 'https://www.granola.ai/pricing' },
      { label: 'Granola help: transcription', url: 'https://docs.granola.ai/help-center/taking-notes/transcription' },
    ],
  },
  {
    slug: 'fireflies-ai-alternatives',
    title: 'Fireflies.ai alternatives for teams that pay per seat',
    description:
      'Fireflies charges per seat and meters AI with credits. How Otter, Fathom, Read.ai, tl;dv and Paper handle pricing and recording instead.',
    date: '2026-12-15',
    readMinutes: 5,
    related: ['fireflies', 'otter', 'fathom', 'read-ai', 'tldv'],
    body: [
      {
        kind: 'p',
        text: 'On Fireflies, every teammate in the workspace counts as a seat, and AI features use credits. Pro is $10 per seat a month billed yearly; Business is $19. For a growing team, that is the part of the bill people most often want to change.',
      },
      { kind: 'h2', text: 'Per-seat options' },
      {
        kind: 'list',
        items: [
          'Otter.ai Pro: $8.33 per user a month billed yearly, with a monthly AI Chat allowance.',
          'Fathom Team: $15 per user a month billed yearly, at least two users.',
          'Read.ai Pro: $15 per user a month billed yearly; audio and video playback comes with Enterprise.',
          'tl;dv Pro: €18 per seat a month billed yearly.',
        ],
      },
      {
        kind: 'p',
        text: 'All of them also have a free plan, and all of them can record with a bot or with a desktop app.',
      },
      { kind: 'h2', text: 'A flat price instead' },
      {
        kind: 'p',
        text: 'Paper Cloud is $12 a month per workspace, whether five people use it or fifty. AI is not metered in credits: it runs on your own OpenRouter key, and OpenRouter bills you for what you use. Paper records Meet, Teams and Zoom from a Chrome tab, with no bot, and keeps the recording for replay.',
      },
      { kind: 'h2', text: 'When to stay with Fireflies' },
      {
        kind: 'p',
        text: 'If you need SOC 2 Type II, ISO 42001 or a HIPAA BAA today, record phone calls, or want a bot to attend meetings for you, Fireflies covers that and Paper does not.',
      },
    ],
    sources: [
      {
        label: 'Fireflies pricing guide (Fireflies blog)',
        url: 'https://fireflies.ai/blog/fireflies-pricing-which-plan-is-right-for-you',
      },
      { label: 'Fireflies pricing page (seat counting)', url: 'https://fireflies.ai/pricing' },
      { label: 'Fireflies trust center', url: 'https://trust.fireflies.ai/' },
      { label: 'Otter.ai pricing', url: 'https://otter.ai/pricing' },
      { label: 'Fathom pricing', url: 'https://www.fathom.ai/pricing' },
      { label: 'Read.ai plans and pricing', url: 'https://www.read.ai/plans-pricing' },
      { label: 'tl;dv pricing', url: 'https://tldv.io/pricing/' },
    ],
  },
  {
    slug: 'ai-note-taker-cost-for-a-team',
    title: 'What AI meeting notes cost for a team of five',
    description:
      'Five people, billed yearly: what Otter, Fireflies, Fathom, Granola, Read.ai, tl;dv and Paper Cloud cost each month.',
    date: '2026-12-15',
    readMinutes: 4,
    related: ['otter', 'fireflies', 'granola', 'read-ai'],
    body: [
      {
        kind: 'p',
        text: 'Most AI note-takers charge per person, so the price on the page is only the start. Here is what a team of five pays each month on each product’s cheapest paid plan, billed yearly where the product offers it.',
      },
      {
        kind: 'list',
        items: [
          'Otter.ai Pro: 5 × $8.33 = $41.65',
          'Fireflies.ai Pro: 5 × $10 = $50',
          'Granola Business (billed monthly): 5 × $14 = $70',
          'Fathom Team: 5 × $15 = $75',
          'Read.ai Pro: 5 × $15 = $75',
          'tl;dv Pro: 5 × €18 = €90',
          'Paper Cloud: $10, for the whole workspace, plus OpenRouter usage',
        ],
      },
      { kind: 'h2', text: 'What the numbers leave out' },
      {
        kind: 'list',
        items: [
          'Plans include different things: minutes, AI allowances, video, integrations. Compare the features you need, not just the price.',
          'Paper Cloud does not include AI. You pay OpenRouter for what you use, and the amount depends on how many hours you record and which models run.',
          'For one person, Otter Pro and Fireflies Pro cost less than or about the same as Paper Cloud. The gap opens as the team grows.',
          'Every product here except Paper has a free hosted plan. Paper is free if you host it yourself.',
        ],
      },
      {
        kind: 'note',
        text: 'Prices are each product’s own, checked on the date of this article. They change, so check the pricing pages before you buy.',
      },
    ],
    sources: [
      { label: 'Otter.ai pricing', url: 'https://otter.ai/pricing' },
      {
        label: 'Fireflies pricing guide (Fireflies blog)',
        url: 'https://fireflies.ai/blog/fireflies-pricing-which-plan-is-right-for-you',
      },
      { label: 'Granola pricing', url: 'https://www.granola.ai/pricing' },
      { label: 'Fathom pricing', url: 'https://www.fathom.ai/pricing' },
      { label: 'Read.ai plans and pricing', url: 'https://www.read.ai/plans-pricing' },
      { label: 'tl;dv pricing', url: 'https://tldv.io/pricing/' },
    ],
  },
  {
    slug: 'how-ai-note-takers-record',
    title: 'Bot, desktop app or browser tab: how AI note-takers record your calls',
    description:
      'Otter, Fireflies, Fathom and Granola each record differently. What each method captures, what it keeps, and what it means for the people on the call.',
    date: '2026-12-15',
    readMinutes: 5,
    related: ['otter', 'fireflies', 'fathom', 'granola'],
    body: [
      {
        kind: 'p',
        text: 'AI note-takers get the audio of a meeting in one of three ways: a bot that joins the call, a desktop app that listens to your computer, or a browser extension that records the meeting tab. Most products now offer more than one.',
      },
      { kind: 'h2', text: 'A bot in the call' },
      {
        kind: 'p',
        text: 'Otter, Fireflies and Fathom can all send a bot to Zoom, Meet and Teams. It appears as a participant, and it can attend without you. With Fireflies, video recording is only possible through the bot.',
      },
      { kind: 'h2', text: 'A desktop app' },
      {
        kind: 'p',
        text: 'Granola only works this way: it transcribes your computer’s audio in real time and keeps no audio or video. Otter and Fireflies also have desktop apps. Fireflies’ desktop mode saves no audio or video either. Fathom’s is in beta on Mac.',
      },
      { kind: 'h2', text: 'A browser tab' },
      {
        kind: 'p',
        text: 'Otter’s Chrome extension records Meet and Teams, and Fireflies’ records Google Meet. Paper only works this way: it records Meet, Teams or Zoom from your Chrome tab, audio or video and audio, and keeps the recording for replay.',
      },
      { kind: 'h2', text: 'Whatever the method, tell people' },
      {
        kind: 'p',
        text: 'A bot announces itself by showing up in the participant list. A desktop app or a browser tab does not, so it is on you to tell people you are recording. Fathom can post a chat message to do it for you. Paper does not post one, so say it at the start of the call, and only record where you are allowed to.',
      },
    ],
    sources: [
      { label: 'Otter.ai home page (Notetaker, desktop app)', url: 'https://otter.ai/' },
      {
        label: 'Otter.ai Chrome extension listing',
        url: 'https://chromewebstore.google.com/detail/otterai-record-transcribe/bnmojkbbkkonlmlfgejehefjldooiedp',
      },
      {
        label: 'How Fireflies joins and records your meetings',
        url: 'https://guide.fireflies.ai/articles/9554534786-how-fireflies-joins-and-records-your-meetings-faqs',
      },
      {
        label: 'Recording without a bot on the Fireflies desktop app',
        url: 'https://guide.fireflies.ai/articles/6666374717-how-to-record-meetings-without-a-bot-on-the-fireflies-desktop-app',
      },
      { label: 'Fathom bot-free capture', url: 'https://www.fathom.ai/features/bot-free-capture' },
      { label: 'Granola help: transcription', url: 'https://docs.granola.ai/help-center/taking-notes/transcription' },
    ],
  },
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return blogPosts.find((p) => p.slug === slug);
}
