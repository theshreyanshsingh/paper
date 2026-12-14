import { z } from 'zod';

/**
 * Google Calendar integration (per user). Shared by the Worker (token storage, event matching at
 * recording start, recording lookup) and the web app (Settings card, OAuth routes, recording page).
 */

/** Read-only access to event details; the only calendar scope Paper asks for. */
export const GOOGLE_CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';

/** Scopes requested when connecting: the calendar scope plus the account email (shown on the card). */
export const GOOGLE_CALENDAR_OAUTH_SCOPES = ['openid', 'email', GOOGLE_CALENDAR_EVENTS_SCOPE] as const;

/** At most this many attendees are kept per recording. */
export const MAX_CALENDAR_ATTENDEES = 100;

/** Worker answer when the server lacks the encryption key or the Google client settings. */
export const GOOGLE_CALENDAR_UNAVAILABLE_CODE = 'google_calendar_unavailable';

/** Connect failures the web callback turns into a message on the Settings card. */
export const googleCalendarConnectErrorCodeSchema = z.enum([
  GOOGLE_CALENDAR_UNAVAILABLE_CODE,
  /** Google refused the authorization code (expired, already used, or wrong redirect URI). */
  'invalid_grant',
  /** The user unticked calendar access on Google's consent screen. */
  'scope_missing',
  /** Google returned no refresh token, so Paper could not keep access. */
  'no_refresh_token',
  /** Google could not be reached or answered with an error. */
  'google_error',
]);
export type GoogleCalendarConnectErrorCode = z.infer<typeof googleCalendarConnectErrorCodeSchema>;

export const googleCalendarStatusSchema = z.object({
  /** False when this server is not set up for Google Calendar (the card says so instead of failing). */
  available: z.boolean(),
  connected: z.boolean(),
  /** The connected Google account's email, when known. */
  email: z.string().nullable(),
  /** Google refused the stored token; the user must connect again. */
  needsReconnect: z.boolean(),
  /** Unix seconds. */
  connectedAt: z.number().int().nullable(),
});
export type GoogleCalendarStatus = z.infer<typeof googleCalendarStatusSchema>;

export const googleCalendarDisconnectResultSchema = googleCalendarStatusSchema.extend({
  /** Whether Google confirmed the access was revoked (the connection is removed either way). */
  revoked: z.boolean(),
});
export type GoogleCalendarDisconnectResult = z.infer<typeof googleCalendarDisconnectResultSchema>;

export const calendarAttendeeResponseStatusSchema = z.enum(['needsAction', 'declined', 'tentative', 'accepted']);

/** One attendee of a matched calendar event, as stored with the recording and shown on its page. */
export const calendarAttendeeSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  responseStatus: calendarAttendeeResponseStatusSchema.nullable(),
  organizer: z.boolean(),
});
export type CalendarAttendee = z.infer<typeof calendarAttendeeSchema>;

/** `calendarEvent` on the recording lookup: the event the recording was matched to at start. */
export const recordingCalendarEventSchema = z.object({
  /** The event's title (`null` for an event without one). */
  title: z.string().nullable(),
  attendees: z.array(calendarAttendeeSchema),
});
export type RecordingCalendarEvent = z.infer<typeof recordingCalendarEventSchema>;
