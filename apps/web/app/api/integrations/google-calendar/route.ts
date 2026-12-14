import type { GoogleCalendarStatus } from '@paper/shared';
import { auth } from '@/auth';
import { googleCalendarWebClientId } from '@/lib/google-calendar/oauth';
import { disconnectGoogleCalendar, fetchGoogleCalendarStatus } from '@/lib/google-calendar/worker-api';
import { workerErrorResponse } from '@/lib/worker-error-response';
import { NextResponse } from 'next/server';

/**
 * The signed-in user's Google Calendar connection: GET status, DELETE disconnect (revokes the access
 * at Google, then forgets it). Connecting goes through `./connect` (a browser redirect to Google).
 */

const noStore = { 'Cache-Control': 'no-store' };

/** Connecting also needs this app's client id and `AUTH_SECRET` (the OAuth state is signed with it). */
function webReady(): boolean {
  return googleCalendarWebClientId() != null && !!process.env.AUTH_SECRET;
}

function withWebAvailability<T extends GoogleCalendarStatus>(status: T): T {
  return { ...status, available: status.available && webReady() };
}

export async function GET(): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const r = await fetchGoogleCalendarStatus(session.user.id);
    if (!r.ok) {
      console.error('[google-calendar] status failed', r.status);
      return NextResponse.json({ error: 'Could not load Google Calendar.' }, { status: 502 });
    }
    return NextResponse.json(withWebAvailability(r.data), { headers: noStore });
  } catch (error) {
    return workerErrorResponse(error, 'Could not load Google Calendar.');
  }
}

export async function DELETE(): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const r = await disconnectGoogleCalendar(session.user.id);
    if (!r.ok) {
      console.error('[google-calendar] disconnect failed', r.status);
      return NextResponse.json({ error: 'Could not disconnect Google Calendar. Try again.' }, { status: 502 });
    }
    return NextResponse.json(withWebAvailability(r.data), { headers: noStore });
  } catch (error) {
    return workerErrorResponse(error, 'Could not disconnect Google Calendar. Try again.');
  }
}
