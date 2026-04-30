export type AttendeeItem = {
  id: string;
  name: string;
  role: 'host' | 'guest';
  detail?: string;
};

function formatSessionRange(startedAt: number | null, endedAt: number | null): string | undefined {
  if (startedAt == null || endedAt == null || endedAt <= startedAt) return undefined;
  const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  const a = new Intl.DateTimeFormat('en', opts).format(new Date(startedAt * 1000));
  const b = new Intl.DateTimeFormat('en', opts).format(new Date(endedAt * 1000));
  return `${a} – ${b}`;
}

/** Distinct non-empty speaker labels from transcript (STT), excluding the host when it matches. */
function guestNamesFromSegments(segments: Array<{ speakerLabel: string | null }>, hostNameNorm: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of segments) {
    const raw = s.speakerLabel?.trim();
    if (!raw) continue;
    const norm = raw.toLowerCase();
    if (norm === hostNameNorm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(raw);
  }
  return out;
}

export function buildRecordingAttendeeLists(input: {
  hostName: string;
  /** Skip participant rows that duplicate the recorder's login email. */
  recordedByEmailLower?: string | null;
  segments: Array<{ speakerLabel: string | null }>;
  startedAt: number | null;
  endedAt: number | null;
  /** Emails added at capture (extension); listed under Attended so invitees recognize themselves. */
  participantEmails?: string[] | null;
}): { invited: AttendeeItem[]; attended: AttendeeItem[]; additionalCount: number } {
  const hostName = input.hostName.trim() || 'Host';
  const hostNorm = hostName.toLowerCase();
  const guests = guestNamesFromSegments(input.segments, hostNorm);
  const range = formatSessionRange(input.startedAt, input.endedAt);
  const ownerEmailNorm = input.recordedByEmailLower?.trim().toLowerCase() ?? '';

  const invited: AttendeeItem[] = [
    { id: 'host', name: hostName, role: 'host' },
    ...guests.map((name, i) => ({ id: `g-${i}`, name, role: 'guest' as const })),
  ];

  const attended: AttendeeItem[] = invited.map((p) =>
    p.role === 'host'
      ? { ...p, detail: range }
      : { ...p, detail: range }
  );

  const seenAttended = new Set(attended.map((p) => p.name.trim().toLowerCase()));
  for (const raw of input.participantEmails ?? []) {
    const email = raw.trim();
    if (!email) continue;
    const lower = email.toLowerCase();
    if (ownerEmailNorm && lower === ownerEmailNorm) continue;
    if (seenAttended.has(lower)) continue;
    seenAttended.add(lower);
    attended.push({
      id: `participant:${lower}`,
      name: email,
      role: 'guest',
      detail: range,
    });
  }

  return {
    invited,
    attended,
    additionalCount: Math.max(0, guests.length),
  };
}
