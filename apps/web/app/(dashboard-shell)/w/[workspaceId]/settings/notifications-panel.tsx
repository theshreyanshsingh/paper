'use client';

import { PrefSwitch } from '@/components/dashboard/pref-switch';
import { memo, useCallback, useEffect, useId, useState } from 'react';

/** Settings → Notifications: per-user email preferences (stored in D1 `user_preferences`). */
export const NotificationsPanel = memo(function NotificationsPanel(props: {
  titleClassName: string;
  initialWeeklyDigestEnabled: boolean;
  /** Stored IANA timezone; null until the dashboard has saved the browser's. */
  initialTimezone: string | null;
}) {
  const digestTitleId = useId();
  const [enabled, setEnabled] = useState(props.initialWeeklyDigestEnabled);
  const [browserTimezone, setBrowserTimezone] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(props.initialWeeklyDigestEnabled);
  }, [props.initialWeeklyDigestEnabled]);

  useEffect(() => {
    try {
      setBrowserTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || null);
    } catch {
      setBrowserTimezone(null);
    }
  }, []);

  useEffect(() => {
    if (msg !== 'Saved.') return;
    const t = window.setTimeout(() => setMsg(null), 2000);
    return () => window.clearTimeout(t);
  }, [msg]);

  const persist = useCallback(async (next: boolean) => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ weeklyDigestEnabled: next }),
      });
      if (!res.ok) throw new Error('Save failed');
      setEnabled(next);
      setMsg('Saved.');
    } catch {
      setMsg('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }, []);

  const timezone = props.initialTimezone ?? browserTimezone ?? 'UTC';

  return (
    <div>
      <h1 className={props.titleClassName}>Notifications</h1>
      <p className="mt-1 text-xs text-neutral-500">Emails Paper sends to you.</p>
      <div className="mt-6 max-w-md space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 pr-2">
            <p id={digestTitleId} className="text-xs font-medium text-neutral-800">
              Weekly digest
            </p>
            <p className="mt-1 text-[11px] leading-snug text-neutral-500">
              Saturdays at 6 PM ({timezone}): the meetings you recorded that week with open action items, key decisions
              and a short AI review. Nothing is sent in weeks without meetings. Your timezone is taken from this browser.
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            <PrefSwitch
              labelledBy={digestTitleId}
              checked={enabled}
              disabled={saving}
              onCheckedChange={(next) => void persist(next)}
            />
          </div>
        </div>
        {msg ? <p className="text-xs text-neutral-600">{msg}</p> : null}
      </div>
    </div>
  );
});
