/**
 * Labels for meeting locale ids — keep in sync with `apps/web/lib/meeting-language-options.ts`.
 */
export const MEETING_LANGUAGE_ID_TO_LABEL: Record<string, string> = {
  'en-global': 'English (Global)',
  'en-us': 'English (US)',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  hi: 'Hindi',
  ja: 'Japanese',
  zh: 'Chinese (Simplified)',
  pt: 'Portuguese',
  it: 'Italian',
  ko: 'Korean',
  ar: 'Arabic',
  nl: 'Dutch',
  pl: 'Polish',
  tr: 'Turkish',
  vi: 'Vietnamese',
};

export function meetingLanguageLabel(id: string): string | undefined {
  return MEETING_LANGUAGE_ID_TO_LABEL[id];
}

export function isKnownMeetingLanguageId(id: string): boolean {
  return id in MEETING_LANGUAGE_ID_TO_LABEL;
}
