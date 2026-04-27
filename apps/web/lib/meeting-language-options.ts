export type MeetingLanguageOption = { id: string; label: string };

/** Output / UI language for meeting summaries (multilinguality). Stored client-side until translation is wired through the pipeline. */
export const MEETING_LANGUAGE_OPTIONS: MeetingLanguageOption[] = [
  { id: 'en-global', label: 'English (Global)' },
  { id: 'en-us', label: 'English (US)' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
  { id: 'de', label: 'German' },
  { id: 'hi', label: 'Hindi' },
  { id: 'ja', label: 'Japanese' },
  { id: 'zh', label: 'Chinese (Simplified)' },
];

export const DEFAULT_MEETING_LANGUAGE_ID = MEETING_LANGUAGE_OPTIONS[0]!.id;

export const MEETING_LANGUAGE_STORAGE_KEY = 'paper:meetingLanguage';
