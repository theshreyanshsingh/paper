'use client';

import { useEffect } from 'react';

/** Re-send an unchanged timezone at most this often, so the account follows the browser in use. */
const RESYNC_MS = 24 * 60 * 60 * 1000;

function storageKey(userId: string): string {
  return `paper:timezone-synced:${userId}`;
}

/**
 * Saves the browser's IANA timezone (the weekly digest goes out Saturday 18:00 in it) on dashboard
 * load when it differs from what this browser last saved for the user, and at most daily otherwise.
 * The server validates the value with `Intl` and skips the write when nothing changed.
 */
export function TimezoneSync({ userId }: { userId: string }) {
  useEffect(() => {
    let timezone: string | undefined;
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!timezone || !userId) return;
    const key = storageKey(userId);
    try {
      const prev = JSON.parse(window.localStorage.getItem(key) ?? 'null') as { tz?: unknown; at?: unknown } | null;
      if (prev?.tz === timezone && typeof prev.at === 'number' && Date.now() - prev.at < RESYNC_MS) return;
    } catch {
      // Storage blocked or corrupt: just sync.
    }
    const ctrl = new AbortController();
    void fetch('/api/me/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ timezone }),
      signal: ctrl.signal,
    })
      .then((res) => {
        if (!res.ok) return;
        try {
          window.localStorage.setItem(key, JSON.stringify({ tz: timezone, at: Date.now() }));
        } catch {
          // ignore
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [userId]);
  return null;
}
