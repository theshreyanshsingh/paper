/**
 * Marketing FAQ copy used on the home page and FAQPage JSON-LD.
 * Written for common meeting-notes search intents without naming competitors.
 */
export const homeFaqEntries = [
  {
    q: 'Does Paper join my meeting as a bot or extra participant?',
    a: 'No. Paper never dials into Meet, Teams, or Zoom as its own guest. It runs as a Chrome extension on your computer and captures audio from the browser tab where your video call runs. You decide when capture is on.',
  },
  {
    q: 'How is Paper different from tools that auto-join calls?',
    a: 'Those products invite an automated attendee into the bridge. Paper does not. Everything stays on your side of Chrome while you use the meeting tab you already trust.',
  },
  {
    q: 'Does Paper replace Zoom, Google Meet, or Microsoft Teams?',
    a: 'No. You keep joining calls the same way in the browser. Paper adds recording, transcription after processing, search, and workspace tools once the capture finishes.',
  },
  {
    q: 'Does Paper show live captions or an in-call assistant during the meeting?',
    a: 'No. Paper does not stream captions inside Meet or Zoom while the meeting runs, and it is not an in-call copilot. Transcripts, playback, and assistant replies appear in Paper after processing completes.',
  },
  {
    q: 'When will my transcript be ready?',
    a: 'After your capture uploads and processing finishes. Exact timing depends on length and load. You get email alerts only if you turn those notifications on.',
  },
  {
    q: 'How accurate are transcripts, especially with accents or poor audio?',
    a: 'Like any automated system, quality follows the audio. Clear speech and stable connections help. If something looks wrong, replay the recording in Paper and adjust wording yourself.',
  },
  {
    q: 'Who can see my recordings and transcripts?',
    a: 'They stay inside your Paper workspace and inherit whatever access rules you use there. Guests on your video call are not asked to sign up for Paper just to attend.',
  },
  {
    q: 'Do meeting guests need a Paper account?',
    a: 'No. Guests join your Meet, Teams, or Zoom session normally. Paper is for people on your team who install the extension and capture calls they are allowed to record.',
  },
  {
    q: 'Where does captured audio go?',
    a: 'Audio you capture is stored with your Paper workspace so you can replay it and search transcripts. Only use Paper where recording is permitted.',
  },
  {
    q: 'Does Paper work with desktop Zoom or Teams apps?',
    a: 'Today Paper focuses on Meet, Teams, and Zoom running in Chrome. Native desktop clients need a different approach, so capture targets the browser tab you control.',
  },
  {
    q: 'How do transcript emails work?',
    a: 'They are optional. If you enable notifications, we send summaries or readiness alerts through a transactional email provider. Turn them off anytime.',
  },
  {
    q: 'How does billing work if I subscribe?',
    a: 'Public pricing appears on our pricing page whenever billing is live. For cancellations, refunds, or invoice questions, email support through the contact channel listed with your workspace.',
  },
] as const;

export type HomeFaqEntry = (typeof homeFaqEntries)[number];
