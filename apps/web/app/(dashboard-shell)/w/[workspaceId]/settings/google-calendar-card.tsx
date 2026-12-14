'use client';

import type { GoogleCalendarDisconnectResult, GoogleCalendarStatus } from '@paper/shared';
import { memo, useCallback, useEffect, useState } from 'react';

/**
 * The signed-in user's own Google Calendar (not shared with the workspace). Connect sends the browser
 * to Google; the callback returns here with `?calendar=<notice>`.
 */

const STATUS_URL = '/api/integrations/google-calendar';

const NOTICES: Record<string, { text: string; error: boolean }> = {
  connected: { text: 'Google Calendar connected.', error: false },
  denied: { text: 'Google Calendar was not connected.', error: false },
  expired: { text: 'That took too long. Try connecting again.', error: true },
  scope: { text: 'Paper needs to see your calendar events. Connect again and allow calendar access.', error: true },
  unavailable: { text: 'Google Calendar isn’t set up on this server.', error: true },
  failed: { text: 'Couldn’t connect Google Calendar. Try again.', error: true },
};

async function readError(res: Response, fallback: string): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof j?.error === 'string' && j.error ? j.error : fallback;
}

const buttonClass = 'inline-flex rounded-md px-2 py-1 text-xs font-medium transition disabled:opacity-50';
const primaryClass = `${buttonClass} bg-neutral-900 font-semibold text-white hover:bg-neutral-800`;
const plainClass = `${buttonClass} text-neutral-700 hover:bg-neutral-100`;

export const GoogleCalendarCard = memo(function GoogleCalendarCard(props: { workspaceId: string; notice?: string | null }) {
  const { workspaceId, notice } = props;
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(STATUS_URL, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) throw new Error(await readError(res, 'Could not load Google Calendar.'));
        const next = (await res.json()) as GoogleCalendarStatus;
        if (!cancelled) setStatus(next);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load Google Calendar.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Show the callback's notice once, while `?calendar=` is still in the address bar; a reload or
  // coming back to this tab should not repeat it.
  useEffect(() => {
    if (!notice) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('calendar') !== notice) return;
    const next = NOTICES[notice];
    if (next) setMessage(next);
    url.searchParams.delete('calendar');
    window.history.replaceState(window.history.state, '', url.toString());
  }, [notice]);

  const disconnect = useCallback(async () => {
    if (!window.confirm('Disconnect Google Calendar? New recordings won’t be named from your calendar anymore.')) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(STATUS_URL, { method: 'DELETE', credentials: 'same-origin' });
      if (!res.ok) {
        setMessage({ text: await readError(res, 'Could not disconnect. Try again.'), error: true });
        return;
      }
      const result = (await res.json()) as GoogleCalendarDisconnectResult;
      setStatus(result);
      setMessage({
        text: result.revoked
          ? 'Disconnected.'
          : 'Disconnected. Google didn’t confirm, so you may also want to remove Paper from your Google Account’s third-party access.',
        error: false,
      });
    } catch {
      setMessage({ text: 'Could not disconnect. Try again.', error: true });
    } finally {
      setBusy(false);
    }
  }, []);

  const connectHref = `/api/integrations/google-calendar/connect?workspaceId=${encodeURIComponent(workspaceId)}`;
  const email = status?.email ? <span className="font-medium text-neutral-800">{status.email}</span> : 'your Google account';

  return (
    <div className="max-w-md space-y-2">
      <p className="text-xs font-medium text-neutral-700">Google Calendar</p>
      <p className="text-[11px] leading-snug text-neutral-500">
        When you record a meeting that’s on your calendar, Paper names the recording after the event and lists who was
        invited. Paper only looks at events around the time you start recording, and never emails anyone.
      </p>

      {loadError ? (
        <p className="text-xs text-red-600">{loadError}</p>
      ) : !status ? (
        <p className="text-[11px] text-neutral-500">Loading…</p>
      ) : (
        <>
          {!status.available ? (
            <p className="text-xs text-neutral-600">Google Calendar isn’t set up on this server.</p>
          ) : status.needsReconnect ? (
            <p className="text-xs text-amber-800">Google stopped accepting Paper’s access to {email}. Reconnect to keep using your calendar.</p>
          ) : status.connected ? (
            <p className="text-xs text-neutral-600">Connected as {email}.</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-1">
            {status.available && !status.connected ? (
              <a href={connectHref} className={primaryClass}>
                Connect
              </a>
            ) : null}
            {status.available && status.needsReconnect ? (
              <a href={connectHref} className={primaryClass}>
                Reconnect
              </a>
            ) : null}
            {status.connected ? (
              <button type="button" disabled={busy} onClick={() => void disconnect()} className={plainClass}>
                {busy ? 'Disconnecting…' : 'Disconnect'}
              </button>
            ) : null}
          </div>
        </>
      )}

      {message ? <p className={`text-[11px] ${message.error ? 'text-red-600' : 'text-neutral-500'}`}>{message.text}</p> : null}
    </div>
  );
});
