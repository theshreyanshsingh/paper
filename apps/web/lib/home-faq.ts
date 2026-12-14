/**
 * Marketing FAQ copy used on the home page and FAQPage JSON-LD.
 * Written for common meeting-notes search intents without naming competitors.
 */
export const homeFaqEntries = [
  {
    q: 'Does Paper join my meeting as a bot or extra participant?',
    a: 'No. Paper never joins Meet, Teams, or Zoom as a participant. It runs as a Chrome extension on your computer and records the browser tab your call is in. Nothing is recorded until you press Record.',
  },
  {
    q: 'How is Paper different from tools that auto-join calls?',
    a: 'Those tools add an automated attendee to the call, which everyone can see. Paper records from your own Chrome tab instead, then uploads the recording to your Paper workspace for transcription.',
  },
  {
    q: 'Does Paper replace Zoom, Google Meet, or Microsoft Teams?',
    a: 'No. You keep joining calls the same way in the browser. Paper adds the recording, a transcript, a summary, and a workspace to keep them in.',
  },
  {
    q: 'Does Paper show live captions or an in-call assistant during the meeting?',
    a: 'No. Paper does not show captions during the call and is not an in-call assistant. The transcript, summary, playback, and answers to your questions appear in Paper after the call.',
  },
  {
    q: 'When will my transcript be ready?',
    a: 'After the call ends and the recording finishes uploading. Longer calls take longer to process. Paper emails you when the summary is ready.',
  },
  {
    q: 'How accurate are transcripts, especially with accents or poor audio?',
    a: 'Like any automated transcription, quality follows the audio. Clear speech and a stable connection help. If something looks wrong, replay that moment in Paper, edit the summary, or regenerate the transcript.',
  },
  {
    q: 'Who can see my recordings and transcripts?',
    a: 'They stay in your Paper workspace. You decide who else sees a recording by sharing it or by inviting people to the workspace. Guests on your call don’t need Paper to attend.',
  },
  {
    q: 'Do meeting guests need a Paper account?',
    a: 'No. Guests join your Meet, Teams, or Zoom session normally. Paper is for people on your team who install the extension and capture calls they are allowed to record.',
  },
  {
    q: 'Where do my recordings go?',
    a: 'Recordings are saved on your computer while you record, then uploaded to your Paper workspace so you can replay them and read the transcript. Only record where you’re allowed to.',
  },
  {
    q: 'Does Paper work with desktop Zoom or Teams apps?',
    a: 'Not today. Paper records calls running in a Chrome tab: Google Meet, Microsoft Teams on the web, and Zoom’s web client. Join from the browser instead of the desktop app to use it.',
  },
  {
    q: 'How do summary emails work?',
    a: 'When a summary is ready, Paper emails you a link to it. If you add attendees’ email addresses in the Paper panel before you record, they get a link to the summary and transcript too.',
  },
  {
    q: 'How much does Paper cost?',
    a: 'Self-hosting is free: Paper is open source under AGPL-3.0. Paper Cloud is $12 per workspace a month, or $120 a year, with every feature, and AI runs on your own OpenRouter key. Details are on the pricing page.',
  },
] as const;

export type HomeFaqEntry = (typeof homeFaqEntries)[number];
