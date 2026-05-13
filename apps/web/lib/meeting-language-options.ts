export type MeetingLanguageOption = { id: string; label: string };

/** Output / UI language for meetings; `apps/workers/src/lib/meeting-language-labels.ts` must list the same ids. */
export const MEETING_LANGUAGE_OPTIONS: MeetingLanguageOption[] = [
  { id: 'en-global', label: 'English (Global)' },
  { id: 'en-us', label: 'English (US)' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
  { id: 'de', label: 'German' },
  { id: 'hi', label: 'Hindi' },
  { id: 'ja', label: 'Japanese' },
  { id: 'zh', label: 'Chinese (Simplified)' },
  { id: 'pt', label: 'Portuguese' },
  { id: 'it', label: 'Italian' },
  { id: 'ko', label: 'Korean' },
  { id: 'ar', label: 'Arabic' },
  { id: 'nl', label: 'Dutch' },
  { id: 'pl', label: 'Polish' },
  { id: 'tr', label: 'Turkish' },
  { id: 'vi', label: 'Vietnamese' },
];

export const DEFAULT_MEETING_LANGUAGE_ID = MEETING_LANGUAGE_OPTIONS[0]!.id;

export const MEETING_LANGUAGE_STORAGE_KEY = 'paper:meetingLanguage';
