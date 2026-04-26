'use client';

import { AiSummaryMarkdown } from '@/components/dashboard/ai-summary-markdown';
import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

type Row = {
  id: string;
  title: string | null;
  sourceTabTitle: string | null;
  sourceUrl: string | null;
  status: string;
  r2Prefix: string | null;
  expectedParts: number | null;
  uploadedParts: number;
  startedAt: number | null;
  endedAt: number | null;
  captureMode: string;
  createdAt: number;
  transcriptSegments: Array<{
    id: string;
    sequence: number;
    startMs: number;
    endMs: number;
    text: string;
    speakerLabel: string | null;
  }>;
};

function formatDetailTime(seconds: number | null): string {
  if (!seconds) return 'Time unavailable';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(seconds * 1000));
}

function formatDuration(startedAt: number | null, endedAt: number | null): string {
  if (!startedAt || !endedAt || endedAt <= startedAt) return 'In progress';
  const minutes = Math.max(1, Math.round((endedAt - startedAt) / 60));
  return `${minutes} min`;
}

function formatSegmentTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function buildSummaryMarkdown(row: Row): string {
  if (row.transcriptSegments.length === 0) {
    if (row.status === 'ready') {
      return '*No transcript text was produced for this recording.*';
    }
    return '*Paper is still preparing the transcript. This page refreshes automatically while processing continues.*';
  }
  return row.transcriptSegments.map((s) => `- ${s.text.replace(/\n+/g, ' ').trim()}`).join('\n');
}

export function RecordingStatusClient(props: { workspaceId: string; recordingId: string }) {
  const { workspaceId, recordingId } = props;
  const [row, setRow] = useState<Row | null | false>(null);
  const [panel, setPanel] = useState<'transcript' | 'chat'>('transcript');

  const load = useCallback(async () => {
    const r = await fetch(`/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}`, {
      credentials: 'same-origin',
    });
    if (r.status === 401) {
      setRow(false);
      return;
    }
    if (!r.ok) {
      setRow(null);
      return;
    }
    setRow((await r.json()) as Row);
  }, [workspaceId, recordingId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      void load();
    }, 3_000);
    return () => clearInterval(t);
  }, [load]);

  const summaryMarkdown = useMemo(() => {
    if (row == null || row === false) return '';
    return buildSummaryMarkdown(row);
  }, [row]);

  if (row === false) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 text-xs text-neutral-900 sm:px-6 lg:px-8">
        <p>Sign in to view this recording.</p>
      </div>
    );
  }
  if (row == null) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 text-xs text-neutral-900 sm:px-6 lg:px-8">
        <p>Loading or recording not found…</p>
      </div>
    );
  }

  const timingLine = `${formatDetailTime(row.startedAt ?? row.createdAt)} · ${formatDuration(row.startedAt, row.endedAt)} · ${row.status}`;

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-7xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="truncate text-xs text-neutral-500" title={timingLine}>
            {timingLine}
          </p>
          <Link
            href={`/w/${encodeURIComponent(workspaceId)}`}
            className="group inline-flex w-fit items-center gap-2 rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
          >
            <motion.span
              aria-hidden
              className="inline-flex text-lg leading-none"
              initial={false}
              whileHover={{ x: -2 }}
              transition={{ duration: 0.12 }}
            >
              ‹
            </motion.span>
            Back to meetings
          </Link>
        </div>
        <div className="flex items-center gap-0.5 rounded-md bg-neutral-50 p-0.5">
          {[
            ['transcript', 'Transcript'],
            ['chat', 'Chat'],
          ].map(([key, item]) => (
            <button
              type="button"
              key={item}
              onClick={() => setPanel(key as 'transcript' | 'chat')}
              className={
                panel === key
                  ? 'rounded-md bg-white px-2 py-1 text-xs font-medium text-neutral-900'
                  : 'rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition hover:text-neutral-900'
              }
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="paper-scrollbar-hidden flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto pt-6 lg:flex-row lg:gap-10">
        <section className="min-w-0 flex-1 lg:min-h-0">
          <h2 className="text-xs font-semibold text-neutral-900">General Summary</h2>
          <div
            className="mt-3 min-h-[min(280px,45vh)] w-full max-w-3xl rounded-md bg-neutral-50/80 px-2 py-1 [font-family:var(--font-sans)]"
            role="region"
            aria-label="AI summary"
          >
            <AiSummaryMarkdown markdown={summaryMarkdown} />
          </div>
        </section>

        <aside className="flex min-h-[min(360px,50vh)] w-full min-w-0 flex-col lg:sticky lg:top-3 lg:h-[min(calc(100dvh-7.5rem),900px)] lg:w-[400px] lg:shrink-0">
          <label className="flex items-center gap-2 rounded-md bg-neutral-50 px-2 py-1 text-xs text-neutral-500">
            <span aria-hidden>⌕</span>
            <input
              type="text"
              placeholder="Find or Replace"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-neutral-400"
            />
          </label>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={panel}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.14 }}
              className="paper-scrollbar-hidden mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1"
            >
              {panel === 'chat' ? (
                <div className="px-2 py-1 text-xs leading-relaxed text-neutral-600">
                  Chat for this meeting will appear here once meeting Q&A is connected.
                </div>
              ) : row.transcriptSegments.length > 0 ? (
                row.transcriptSegments.map((segment) => (
                  <div key={segment.id} className="px-2 py-1 text-xs leading-relaxed">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 font-medium text-neutral-900">{segment.speakerLabel ?? 'Speaker'}</span>
                      <span className="ml-auto shrink-0 font-mono text-[11px] text-neutral-500">
                        {formatSegmentTime(segment.startMs)}
                      </span>
                    </div>
                    <p className="mt-2 text-neutral-700">{segment.text}</p>
                  </div>
                ))
              ) : (
                <p className="px-2 py-1 text-xs text-neutral-500">Transcript is not available yet.</p>
              )}
            </motion.div>
          </AnimatePresence>
        </aside>
      </div>
    </div>
  );
}
