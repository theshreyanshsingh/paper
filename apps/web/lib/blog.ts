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
        text: 'Most AI note-takers work by sending a bot into your meeting. It shows up in the participant list, everyone sees it, and somebody usually asks who invited it. If you only want notes from a call you are already in, you can record the tab you are using instead.',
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
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return blogPosts.find((p) => p.slug === slug);
}
