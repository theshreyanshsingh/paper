import { z } from 'zod';
import {
  calendarAttendeeResponseStatusSchema,
  MAX_CALENDAR_ATTENDEES,
  type CalendarAttendee,
} from '@paper/shared';

/**
 * Picks the Google Calendar event a new recording belongs to, from the user's primary-calendar events
 * listed around the moment it started. Pure: no I/O, so every rule is unit-tested.
 *
 * Events that never match: cancelled ones, all-day ones, and ones the user declined.
 *
 * Rules, in order (the first that finds anything decides):
 * 1. `meet`: the Google Meet code in the recording's URL appears in the event's links.
 * 2. `zoom`: the Zoom meeting number in the recording's URL appears in the event's links or text.
 * 3. `teams`: for a Microsoft Teams URL, the one event in progress that has a Teams join link.
 * 4. `in_progress`: the one event in progress that has any video link. An event whose link names a
 *    different meeting on the same service as the URL (another Meet code, another Zoom number) is left
 *    out: the user is in some other meeting.
 *
 * "In progress" means from 10 minutes before the start until the end. When several events share the
 * meeting code (back-to-back events reusing one Meet link), the one in progress wins. Anything still
 * ambiguous, or nothing at all, matches nothing.
 *
 * An event's links come from `hangoutLink`, `conferenceData.entryPoints`, `location` and `description`.
 */

export type MatchedBy = 'meet' | 'zoom' | 'teams' | 'in_progress';

/** Starting this long before an event still counts as "in progress" (people join early). */
export const EARLY_JOIN_SEC = 10 * 60;

const attendeeSchema = z.object({
  email: z.string().optional(),
  displayName: z.string().optional(),
  responseStatus: z.string().optional(),
  organizer: z.boolean().optional(),
  self: z.boolean().optional(),
  resource: z.boolean().optional(),
});

const eventTimeSchema = z.object({ dateTime: z.string().optional(), date: z.string().optional() });

/** The fields Paper reads from a Calendar API `Event` (everything else is ignored). */
export const googleCalendarEventSchema = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  summary: z.string().optional(),
  location: z.string().optional(),
  description: z.string().optional(),
  hangoutLink: z.string().optional(),
  start: eventTimeSchema.optional(),
  end: eventTimeSchema.optional(),
  conferenceData: z
    .object({
      entryPoints: z
        .array(
          z.object({
            entryPointType: z.string().optional(),
            uri: z.string().optional(),
            meetingCode: z.string().optional(),
          })
        )
        .optional(),
    })
    .optional(),
  attendees: z.array(attendeeSchema).optional(),
});
export type GoogleCalendarEvent = z.infer<typeof googleCalendarEventSchema>;

/** What the recording's URL says about the meeting. */
export type MeetingRef =
  | { platform: 'meet'; code: string }
  | { platform: 'zoom'; meetingId: string }
  | { platform: 'teams' }
  | { platform: 'other' };

const MEET_CODE_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
/** Zoom meeting numbers are 9 to 11 digits; allow one more for safety. */
const ZOOM_ID_RE = /^\d{9,12}$/;

function parseUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

function hostIs(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** `abc-defg-hij` from `https://meet.google.com/abc-defg-hij?authuser=0`. */
export function meetCodeFromUrl(raw: string | null | undefined): string | null {
  const u = parseUrl(raw);
  if (!u || u.hostname.toLowerCase() !== 'meet.google.com') return null;
  const first = u.pathname.split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
  return MEET_CODE_RE.test(first) ? first : null;
}

function isZoomHost(host: string): boolean {
  const h = host.toLowerCase();
  return hostIs(h, 'zoom.us') || hostIs(h, 'zoomgov.com');
}

/**
 * The meeting number from a Zoom join or web-client URL: `/j/<n>`, `/wc/<n>/…`, `/wc/join/<n>` or
 * `/s/<n>` (the host's start link).
 */
export function zoomMeetingIdFromUrl(raw: string | null | undefined): string | null {
  const u = parseUrl(raw);
  if (!u || !isZoomHost(u.hostname)) return null;
  const m = /^\/(?:j|s|wc(?:\/join)?)\/(\d+)(?:\/|$)/.exec(u.pathname);
  return m && ZOOM_ID_RE.test(m[1]!) ? m[1]! : null;
}

function isTeamsHost(host: string): boolean {
  const h = host.toLowerCase();
  return hostIs(h, 'teams.microsoft.com') || hostIs(h, 'teams.live.com') || hostIs(h, 'teams.cloud.microsoft');
}

export function meetingRefFromUrl(sourceUrl: string | null | undefined): MeetingRef {
  const code = meetCodeFromUrl(sourceUrl);
  if (code) return { platform: 'meet', code };
  const meetingId = zoomMeetingIdFromUrl(sourceUrl);
  if (meetingId) return { platform: 'zoom', meetingId };
  const u = parseUrl(sourceUrl);
  if (u && isTeamsHost(u.hostname)) return { platform: 'teams' };
  return { platform: 'other' };
}

/** URLs in free text (event location or description; descriptions may be HTML). */
function urlsInText(text: string | undefined): string[] {
  if (!text) return [];
  return text.match(/https?:\/\/[^\s<>"'`)\]]+/gi) ?? [];
}

/** "Meeting ID: 812 3456 7890" in a Zoom invitation pasted into the event. */
function zoomIdsInInvitationText(text: string | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/meeting\s*id\s*[:#]?\s*((?:\d[\s-]?){8,11}\d)(?!\d)/gi)) {
    const digits = m[1]!.replace(/\D/g, '');
    if (ZOOM_ID_RE.test(digits)) out.push(digits);
  }
  return out;
}

/** A Teams join link: `/l/meetup-join/…` or the newer `/meet/<id>`. */
function isTeamsJoinUrl(raw: string): boolean {
  const u = parseUrl(raw);
  return !!u && isTeamsHost(u.hostname) && /^\/(?:l\/meetup-join|meet)\//i.test(u.pathname);
}

function isVideoUrl(raw: string): boolean {
  const u = parseUrl(raw);
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  return (
    meetCodeFromUrl(raw) != null ||
    isZoomHost(host) ||
    isTeamsJoinUrl(raw) ||
    hostIs(host, 'webex.com') ||
    hostIs(host, 'whereby.com') ||
    hostIs(host, 'chime.aws') ||
    hostIs(host, 'gotomeeting.com') ||
    hostIs(host, 'meet.jit.si')
  );
}

type Candidate = {
  event: GoogleCalendarEvent;
  startSec: number;
  endSec: number;
  meetCodes: Set<string>;
  zoomIds: Set<string>;
  hasTeamsLink: boolean;
  hasVideoLink: boolean;
};

function epochSec(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** Null for events that can never match: cancelled, all-day, declined by the user, or malformed. */
function toCandidate(event: GoogleCalendarEvent): Candidate | null {
  if (event.status === 'cancelled') return null;
  // All-day events have `start.date` and no `start.dateTime`.
  if (!event.start?.dateTime || !event.end?.dateTime) return null;
  if (event.attendees?.some((a) => a.self === true && a.responseStatus === 'declined')) return null;
  const startSec = epochSec(event.start.dateTime);
  const endSec = epochSec(event.end.dateTime);
  if (startSec == null || endSec == null || endSec < startSec) return null;

  const entryPoints = event.conferenceData?.entryPoints ?? [];
  const urls = [
    ...(event.hangoutLink ? [event.hangoutLink] : []),
    ...entryPoints.flatMap((p) => (p.uri ? [p.uri] : [])),
    ...urlsInText(event.location),
    ...urlsInText(event.description),
  ];
  const meetCodes = new Set<string>();
  const zoomIds = new Set<string>();
  for (const url of urls) {
    const code = meetCodeFromUrl(url);
    if (code) meetCodes.add(code);
    const zoomId = zoomMeetingIdFromUrl(url);
    if (zoomId) zoomIds.add(zoomId);
  }
  // Conference add-ons also give the bare meeting code (`abc-defg-hij`, or Zoom's `812 3456 7890`).
  for (const p of entryPoints) {
    const code = p.meetingCode?.trim().toLowerCase() ?? '';
    if (MEET_CODE_RE.test(code)) meetCodes.add(code);
    const onZoom = isZoomHost(parseUrl(p.uri)?.hostname ?? '');
    const digits = /^[\d\s-]+$/.test(code) ? code.replace(/\D/g, '') : '';
    if (onZoom && ZOOM_ID_RE.test(digits)) zoomIds.add(digits);
  }
  for (const id of [...zoomIdsInInvitationText(event.location), ...zoomIdsInInvitationText(event.description)]) {
    zoomIds.add(id);
  }
  const hasTeamsLink = urls.some(isTeamsJoinUrl);
  const hasVideoLink =
    !!event.hangoutLink ||
    entryPoints.some((p) => p.entryPointType === 'video' && !!p.uri) ||
    urls.some(isVideoUrl);
  return { event, startSec, endSec, meetCodes, zoomIds, hasTeamsLink, hasVideoLink };
}

function inProgress(c: Candidate, nowSec: number): boolean {
  return nowSec >= c.startSec - EARLY_JOIN_SEC && nowSec < c.endSec;
}

function onlyOne(list: Candidate[]): Candidate | null {
  return list.length === 1 ? list[0]! : null;
}

/** One code match, or else the one code match in progress. */
function onlyOneByCode(hits: Candidate[], nowSec: number): Candidate | null {
  return onlyOne(hits) ?? onlyOne(hits.filter((c) => inProgress(c, nowSec)));
}

export type CalendarMatch = { event: GoogleCalendarEvent; matchedBy: MatchedBy; startSec: number; endSec: number };

/**
 * The event this recording belongs to, or `null` when none fits or more than one does.
 * `items` are raw Calendar API events; ones that do not parse are skipped.
 */
export function pickCalendarEvent(items: unknown[], sourceUrl: string | null | undefined, nowSec: number): CalendarMatch | null {
  const candidates: Candidate[] = [];
  for (const item of items) {
    const parsed = googleCalendarEventSchema.safeParse(item);
    if (!parsed.success) continue;
    const c = toCandidate(parsed.data);
    if (c) candidates.push(c);
  }
  const ref = meetingRefFromUrl(sourceUrl);
  const result = (c: Candidate | null, matchedBy: MatchedBy): CalendarMatch | null =>
    c ? { event: c.event, matchedBy, startSec: c.startSec, endSec: c.endSec } : null;

  if (ref.platform === 'meet') {
    const hits = candidates.filter((c) => c.meetCodes.has(ref.code));
    if (hits.length > 0) return result(onlyOneByCode(hits, nowSec), 'meet');
  }
  if (ref.platform === 'zoom') {
    const hits = candidates.filter((c) => c.zoomIds.has(ref.meetingId));
    if (hits.length > 0) return result(onlyOneByCode(hits, nowSec), 'zoom');
  }
  if (ref.platform === 'teams') {
    const hits = candidates.filter((c) => inProgress(c, nowSec) && c.hasTeamsLink);
    if (hits.length > 0) return result(onlyOne(hits), 'teams');
  }
  const namesAnotherMeeting = (c: Candidate): boolean =>
    (ref.platform === 'meet' && c.meetCodes.size > 0) || (ref.platform === 'zoom' && c.zoomIds.size > 0);
  const hits = candidates.filter((c) => inProgress(c, nowSec) && c.hasVideoLink && !namesAnotherMeeting(c));
  return result(onlyOne(hits), 'in_progress');
}

const MAX_ATTENDEE_FIELD = 320;

/** Display list for a matched event: meeting rooms (`resource`) left out, at most 100 people. */
export function calendarAttendees(event: GoogleCalendarEvent): CalendarAttendee[] {
  const out: CalendarAttendee[] = [];
  for (const a of event.attendees ?? []) {
    if (a.resource === true) continue;
    const name = a.displayName?.trim().slice(0, MAX_ATTENDEE_FIELD) || null;
    const email = a.email?.trim().toLowerCase().slice(0, MAX_ATTENDEE_FIELD) || null;
    if (!name && !email) continue;
    const status = calendarAttendeeResponseStatusSchema.safeParse(a.responseStatus);
    out.push({ name, email, responseStatus: status.success ? status.data : null, organizer: a.organizer === true });
    if (out.length >= MAX_CALENDAR_ATTENDEES) break;
  }
  return out;
}

/** The event's title as a recording title (trimmed, at most 512 characters), or `null`. */
export function calendarEventTitle(event: GoogleCalendarEvent): string | null {
  const t = event.summary?.replace(/\s+/g, ' ').trim() ?? '';
  return t ? t.slice(0, 512) : null;
}
