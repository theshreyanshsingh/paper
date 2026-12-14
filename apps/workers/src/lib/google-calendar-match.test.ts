import { describe, expect, it } from 'vitest';
import {
  calendarAttendees,
  calendarEventTitle,
  googleCalendarEventSchema,
  meetingRefFromUrl,
  pickCalendarEvent,
} from './google-calendar-match';

/** Recording starts at 15:00 UTC; events are given as minutes relative to that. */
const NOW = Date.parse('2026-12-15T15:00:00Z') / 1000;

function at(minutes: number): string {
  return new Date((NOW + minutes * 60) * 1000).toISOString();
}

let seq = 0;
/** A timed event from `from` to `to` minutes relative to now (default: in progress, 14:50–15:30). */
function ev(over: Record<string, unknown> = {}, from = -10, to = 30): Record<string, unknown> {
  seq += 1;
  return {
    id: `ev_${seq}`,
    status: 'confirmed',
    summary: `Event ${seq}`,
    start: { dateTime: at(from) },
    end: { dateTime: at(to) },
    ...over,
  };
}

const MEET = 'https://meet.google.com/abc-defg-hij';
const OTHER_MEET = 'https://meet.google.com/xyz-wxyz-xyz';
const ZOOM_JOIN = 'https://us02web.zoom.us/j/81234567890?pwd=secret';
const TEAMS_JOIN = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d';

function pickId(items: unknown[], url: string | null, now = NOW) {
  const m = pickCalendarEvent(items, url, now);
  return m ? { id: m.event.id, by: m.matchedBy } : null;
}

describe('meetingRefFromUrl', () => {
  it('reads Google Meet codes', () => {
    expect(meetingRefFromUrl('https://meet.google.com/abc-defg-hij')).toEqual({ platform: 'meet', code: 'abc-defg-hij' });
    expect(meetingRefFromUrl('https://meet.google.com/ABC-DEFG-HIJ?authuser=1&pli=1')).toEqual({
      platform: 'meet',
      code: 'abc-defg-hij',
    });
    expect(meetingRefFromUrl('https://meet.google.com/landing')).toEqual({ platform: 'other' });
  });

  it('reads Zoom meeting numbers from /j/ and /wc/ URLs', () => {
    expect(meetingRefFromUrl(ZOOM_JOIN)).toEqual({ platform: 'zoom', meetingId: '81234567890' });
    expect(meetingRefFromUrl('https://app.zoom.us/wc/81234567890/join?fromPWA=1')).toEqual({
      platform: 'zoom',
      meetingId: '81234567890',
    });
    expect(meetingRefFromUrl('https://zoom.us/wc/join/912345678')).toEqual({ platform: 'zoom', meetingId: '912345678' });
    expect(meetingRefFromUrl('https://zoom.us/my/ada.lovelace')).toEqual({ platform: 'other' });
  });

  it('recognises Teams, and is not fooled by look-alike hosts or junk', () => {
    expect(meetingRefFromUrl('https://teams.microsoft.com/v2/?meetingjoin=true#/l/meetup-join/19:x')).toEqual({ platform: 'teams' });
    expect(meetingRefFromUrl('https://teams.live.com/meet/9876543210')).toEqual({ platform: 'teams' });
    expect(meetingRefFromUrl('https://notzoom.us/j/81234567890')).toEqual({ platform: 'other' });
    expect(meetingRefFromUrl('https://zoom.us.evil.example/j/81234567890')).toEqual({ platform: 'other' });
    expect(meetingRefFromUrl('https://meet.google.com.evil.example/abc-defg-hij')).toEqual({ platform: 'other' });
    for (const junk of [null, undefined, '', 'not a url', 'javascript:alert(1)']) {
      expect(meetingRefFromUrl(junk)).toEqual({ platform: 'other' });
    }
  });
});

describe('pickCalendarEvent: (a) Google Meet code', () => {
  it('matches the code in hangoutLink', () => {
    const items = [ev({ id: 'standup', hangoutLink: MEET }), ev({ hangoutLink: OTHER_MEET }, 30, 60)];
    expect(pickId(items, `${MEET}?authuser=0`)).toEqual({ id: 'standup', by: 'meet' });
  });

  it('matches the code in a conference entry point when there is no hangoutLink', () => {
    const items = [
      ev({
        id: 'sync',
        conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1-555-0100' }, { entryPointType: 'video', uri: MEET }] },
      }),
    ];
    expect(pickId(items, MEET)).toEqual({ id: 'sync', by: 'meet' });
  });

  it('trusts a code match even for an event that ended a little while ago', () => {
    expect(pickId([ev({ id: 'earlier', hangoutLink: MEET }, -60, -20)], MEET)).toEqual({ id: 'earlier', by: 'meet' });
  });

  it('picks the one in progress when several events share the Meet link, else nothing', () => {
    const earlier = ev({ id: 'office-hours', hangoutLink: MEET }, -60, -5);
    const now = ev({ id: 'sync', hangoutLink: MEET }, 0, 30);
    expect(pickId([earlier, now], MEET)).toEqual({ id: 'sync', by: 'meet' });
    const overlapping = ev({ id: 'other-sync', hangoutLink: MEET }, -5, 25);
    expect(pickId([earlier, now, overlapping], MEET)).toBeNull();
  });

  it('does not fall back to an in-progress event on a different Meet link', () => {
    expect(pickId([ev({ hangoutLink: OTHER_MEET })], MEET)).toBeNull();
  });

  it('falls back to the one in-progress event on another service (meeting moved off Meet)', () => {
    expect(pickId([ev({ id: 'moved', location: ZOOM_JOIN })], MEET)).toEqual({ id: 'moved', by: 'in_progress' });
  });
});

describe('pickCalendarEvent: (b) Zoom meeting number', () => {
  it('finds the number in the location', () => {
    expect(pickId([ev({ id: 'z', location: ZOOM_JOIN }), ev({ hangoutLink: MEET })], 'https://app.zoom.us/wc/81234567890/join')).toEqual({
      id: 'z',
      by: 'zoom',
    });
  });

  it('finds the number in the description, as a link or as "Meeting ID: 812 3456 7890"', () => {
    const html = ev({ id: 'html', description: `Join: <a href="${ZOOM_JOIN}">${ZOOM_JOIN}</a>` });
    expect(pickId([html], 'https://zoom.us/j/81234567890')).toEqual({ id: 'html', by: 'zoom' });
    const text = ev({ id: 'text', description: 'Zoom meeting\nMeeting ID: 812 3456 7890\nPasscode: 123' });
    expect(pickId([text], 'https://zoom.us/j/81234567890')).toEqual({ id: 'text', by: 'zoom' });
  });

  it('finds the number in conference entry points (Zoom add-on)', () => {
    const addOn = ev({
      id: 'addon',
      conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://zoom.us/j/81234567890', meetingCode: '81234567890' }] },
    });
    expect(pickId([addOn], 'https://us02web.zoom.us/wc/81234567890/join')).toEqual({ id: 'addon', by: 'zoom' });
  });

  it('skips an event on a different Zoom meeting, but takes a personal-room link it cannot read', () => {
    expect(pickId([ev({ location: 'https://zoom.us/j/99999999999' })], ZOOM_JOIN)).toBeNull();
    expect(pickId([ev({ id: 'pmr', location: 'https://acme.zoom.us/my/ada' })], ZOOM_JOIN)).toEqual({ id: 'pmr', by: 'in_progress' });
  });
});

describe('pickCalendarEvent: (c) Microsoft Teams', () => {
  const teamsTab = 'https://teams.microsoft.com/v2/?meetingjoin=true';

  it('takes the single in-progress event with a Teams join link', () => {
    const items = [ev({ id: 'teams', description: `Join the meeting now ${TEAMS_JOIN}` }), ev({ hangoutLink: MEET })];
    expect(pickId(items, teamsTab)).toEqual({ id: 'teams', by: 'teams' });
  });

  it('does nothing when two in-progress events have Teams links', () => {
    expect(pickId([ev({ location: TEAMS_JOIN }), ev({ description: 'https://teams.live.com/meet/9876543210?p=x' })], teamsTab)).toBeNull();
  });

  it('ignores a Teams event that has not started yet', () => {
    expect(pickId([ev({ location: TEAMS_JOIN }, 30, 60)], teamsTab)).toBeNull();
  });
});

describe('pickCalendarEvent: (d) the one event in progress with a video link', () => {
  it('takes it for a recording without a known meeting URL', () => {
    const items = [ev({ id: 'call', hangoutLink: MEET }), ev({ id: 'lunch' }), ev({ hangoutLink: OTHER_MEET }, 40, 70)];
    expect(pickId(items, null)).toEqual({ id: 'call', by: 'in_progress' });
    expect(pickId(items, 'https://www.youtube.com/watch?v=x')).toEqual({ id: 'call', by: 'in_progress' });
  });

  it('counts an event from 10 minutes before its start, and not after its end', () => {
    expect(pickId([ev({ id: 'soon', hangoutLink: MEET }, 8, 38)], null)).toEqual({ id: 'soon', by: 'in_progress' });
    expect(pickId([ev({ hangoutLink: MEET }, 15, 45)], null)).toBeNull();
    expect(pickId([ev({ hangoutLink: MEET }, -60, 0)], null)).toBeNull();
  });

  it('needs a video link', () => {
    expect(pickId([ev({ location: 'Room 4B', description: 'Agenda: budget' })], null)).toBeNull();
  });

  it('does nothing when more than one event fits', () => {
    expect(pickId([ev({ hangoutLink: MEET }), ev({ location: ZOOM_JOIN })], null)).toBeNull();
  });

  it('does nothing when there are no events', () => {
    expect(pickId([], MEET)).toBeNull();
    expect(pickId([], null)).toBeNull();
  });
});

describe('pickCalendarEvent: events that never match', () => {
  it('skips events the user declined, even on the exact Meet link', () => {
    const declined = ev({
      hangoutLink: MEET,
      attendees: [
        { email: 'me@example.com', self: true, responseStatus: 'declined' },
        { email: 'boss@example.com', organizer: true, responseStatus: 'accepted' },
      ],
    });
    expect(pickId([declined], MEET)).toBeNull();
    const declinedByOthers = ev({
      id: 'still-mine',
      hangoutLink: MEET,
      attendees: [
        { email: 'me@example.com', self: true, responseStatus: 'accepted' },
        { email: 'x@example.com', responseStatus: 'declined' },
      ],
    });
    expect(pickId([declined, declinedByOthers], MEET)).toEqual({ id: 'still-mine', by: 'meet' });
  });

  it('skips cancelled events', () => {
    expect(pickId([ev({ status: 'cancelled', hangoutLink: MEET })], MEET)).toBeNull();
    expect(pickId([ev({ status: 'cancelled', hangoutLink: MEET })], null)).toBeNull();
  });

  it('skips all-day events', () => {
    const allDay = { id: 'offsite', summary: 'Offsite', start: { date: '2026-12-15' }, end: { date: '2026-12-16' }, hangoutLink: MEET };
    expect(pickId([allDay], MEET)).toBeNull();
    expect(pickId([allDay], null)).toBeNull();
  });

  it('skips malformed items instead of failing', () => {
    const items = [null, 'x', { summary: 'no id' }, { id: 'bad-dates', start: { dateTime: 'soon' }, end: { dateTime: 'later' } }];
    expect(pickId([...items, ev({ id: 'ok', hangoutLink: MEET })], MEET)).toEqual({ id: 'ok', by: 'meet' });
  });
});

describe('calendarAttendees / calendarEventTitle', () => {
  const parse = (e: Record<string, unknown>) => googleCalendarEventSchema.parse(e);

  it('keeps name, email, response and organizer; leaves out rooms and empty entries', () => {
    const event = parse(
      ev({
        attendees: [
          { email: 'Boss@Example.com', displayName: ' Grace Hopper ', organizer: true, responseStatus: 'accepted' },
          { email: 'ada@example.com', responseStatus: 'tentative', self: true },
          { email: 'c_188@resource.calendar.google.com', displayName: 'Room 4B', resource: true, responseStatus: 'accepted' },
          { email: 'bob@example.com', responseStatus: 'somethingNew' },
          { displayName: '   ' },
        ],
      })
    );
    expect(calendarAttendees(event)).toEqual([
      { name: 'Grace Hopper', email: 'boss@example.com', responseStatus: 'accepted', organizer: true },
      { name: null, email: 'ada@example.com', responseStatus: 'tentative', organizer: false },
      { name: null, email: 'bob@example.com', responseStatus: null, organizer: false },
    ]);
  });

  it('keeps at most 100 attendees', () => {
    const attendees = Array.from({ length: 150 }, (_, i) => ({ email: `p${i}@example.com`, responseStatus: 'needsAction' }));
    const list = calendarAttendees(parse(ev({ attendees })));
    expect(list).toHaveLength(100);
    expect(list[99]?.email).toBe('p99@example.com');
  });

  it('cleans the title and treats an empty one as none', () => {
    expect(calendarEventTitle(parse(ev({ summary: '  Weekly   sync \n' })))).toBe('Weekly sync');
    expect(calendarEventTitle(parse(ev({ summary: '   ' })))).toBeNull();
    expect(calendarEventTitle(parse(ev({ summary: undefined })))).toBeNull();
    expect(calendarEventTitle(parse(ev({ summary: 'x'.repeat(600) })))?.length).toBe(512);
  });
});
