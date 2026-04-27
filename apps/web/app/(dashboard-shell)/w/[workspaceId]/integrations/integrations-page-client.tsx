'use client';

import { motion, type Variants } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';

const easeCurve: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

const riseVariants: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: easeCurve },
  },
};

export function IntegrationsPageClient({ workspaceId }: { workspaceId: string }) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr(null);
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/google-calendar`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('load failed'))))
      .then((d: { connected?: boolean }) => {
        setConnected(Boolean(d?.connected));
      })
      .catch(() => {
        setErr('Could not load calendar settings.');
        setConnected(false);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onToggle = (next: boolean) => {
    setSaving(true);
    setErr(null);
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/google-calendar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connected: next }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('save failed'))))
      .then((d: { connected?: boolean }) => {
        setConnected(Boolean(d?.connected));
      })
      .catch(() => {
        setErr('Could not update. Try again.');
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <div className="mx-auto w-full max-w-2xl flex-1 px-4 pb-10 pt-4 sm:px-6 lg:px-8">
      <motion.p
        variants={riseVariants}
        initial="hidden"
        animate="visible"
        className="text-sm text-neutral-600"
      >
        Connect external tools for this workspace. More integrations are coming; only Google Calendar
        is available to configure today.
      </motion.p>

      <motion.div
        variants={riseVariants}
        initial="hidden"
        animate="visible"
        transition={{ delay: 0.05 }}
        className="mt-6 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50">
                <GoogleGlyph className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-neutral-900">Google Calendar</h2>
                <p className="text-xs text-neutral-500">Use as the default calendar for this workspace</p>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {loading ? (
              <span className="text-xs text-neutral-400">Loading…</span>
            ) : (
              <>
                <span className="text-xs text-neutral-500">
                  {connected ? 'On' : 'Off'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(connected)}
                  disabled={saving}
                  onClick={() => onToggle(!Boolean(connected))}
                  className={`relative h-7 w-12 shrink-0 rounded-full border transition ${
                    connected
                      ? 'border-emerald-400/50 bg-emerald-500/90'
                      : 'border-neutral-200 bg-neutral-200/80'
                  } ${saving ? 'opacity-50' : ''}`}
                >
                  <span
                    className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                      connected ? 'left-[calc(100%-1.4rem)]' : 'left-0.5'
                    }`}
                  />
                </button>
              </>
            )}
          </div>
        </div>
        {err ? <p className="mt-3 text-xs text-red-600">{err}</p> : null}
      </motion.div>
    </div>
  );
}

function GoogleGlyph({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}
