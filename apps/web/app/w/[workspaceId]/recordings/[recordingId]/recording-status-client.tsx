'use client';

import { AiSummaryMarkdown } from '@/components/dashboard/ai-summary-markdown';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';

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

function titleForRow(row: Row): string {
  return row.title?.trim() || row.sourceTabTitle?.trim() || 'Untitled meeting';
}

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

function buildSummaryMarkdown(row: Row): string {
  if (row.transcriptSegments.length === 0) {
    if (row.status === 'ready') {
      return '*No transcript text was produced for this recording.*';
    }
    return '*Paper is still preparing the transcript. This page refreshes automatically while processing continues.*';
  }
  return row.transcriptSegments.map((s) => `- ${s.text.replace(/\n+/g, ' ').trim()}`).join('\n');
}

function isTerminalRecordingStatus(status: string): boolean {
  return status === 'ready' || status === 'failed' || status === 'aborted';
}

export function RecordingStatusClient(props: { workspaceId: string; recordingId: string }) {
  const { workspaceId, recordingId } = props;
  const [row, setRow] = useState<Row | null | false>(null);
  const [aiChatOpen, setAiChatOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const stopPolling = () => {
      if (intervalId != null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const url = `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}`;

    async function fetchOnce() {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (cancelled) return;

      if (r.status === 401) {
        setRow(false);
        stopPolling();
        return;
      }
      if (!r.ok) {
        setRow(null);
        stopPolling();
        return;
      }

      const data = (await r.json()) as Row;
      if (cancelled) return;
      setRow(data);

      if (isTerminalRecordingStatus(data.status)) {
        stopPolling();
      }
    }

    void fetchOnce();
    intervalId = setInterval(() => {
      void fetchOnce();
    }, 3_000);

    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [workspaceId, recordingId]);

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
      <div
        className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
        role="status"
        aria-label="Loading recording"
      >
        <div className="shrink-0 space-y-3 border-b border-neutral-200 pb-4">
          <div className="h-5 w-2/3 max-w-md rounded-md paper-skeleton-shimmer" />
          <div className="h-3 w-1/2 max-w-sm rounded paper-skeleton-shimmer" />
        </div>
        <div className="pt-6">
          <div className="h-3 w-32 rounded paper-skeleton-shimmer" />
          <div className="mt-3 space-y-2">
            <div className="h-3 w-full max-w-2xl rounded paper-skeleton-shimmer" />
            <div className="h-3 w-5/6 max-w-xl rounded paper-skeleton-shimmer" />
            <div className="h-3 w-4/5 max-w-lg rounded paper-skeleton-shimmer" />
          </div>
        </div>
      </div>
    );
  }

  const metaLine = [
    formatDetailTime(row.startedAt ?? row.createdAt),
    formatDuration(row.startedAt, row.endedAt),
    row.expectedParts != null ? `${row.uploadedParts}/${row.expectedParts} parts` : null,
    row.status,
  ]
    .filter((s): s is string => Boolean(s))
    .join(' · ');

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-7xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      <header className="shrink-0 border-b border-neutral-200 pb-4">
        <div className="flex items-center justify-between gap-3">
          <p
            className="min-w-0 truncate"
            title={`${titleForRow(row)} · ${metaLine}`}
          >
            <span className="text-base font-semibold tracking-tight text-neutral-900 sm:text-lg">{titleForRow(row)}</span>
            <span className="text-xs font-normal text-neutral-500"> · {metaLine}</span>
          </p>
          <button
            type="button"
            onClick={() => setAiChatOpen(true)}
            className="inline-flex shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50"
          >
            AI Chat
          </button>
        </div>
      </header>

      <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto pt-6">
        <section className="min-w-0">
          <h2 className="text-xs font-semibold text-neutral-900">General Summary</h2>
          <div
            className="mt-3 min-h-[min(280px,45vh)] w-full max-w-3xl rounded-md bg-white px-2 py-1 [font-family:var(--font-sans)]"
            role="region"
            aria-label="AI summary"
          >
            <AiSummaryMarkdown markdown={summaryMarkdown} />
          </div>
        </section>
      </div>

      <AnimatePresence>
        {aiChatOpen ? (
          <>
            <motion.button
              key="ai-chat-backdrop"
              type="button"
              aria-label="Close AI chat"
              className="fixed inset-0 z-50 bg-neutral-950/20"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setAiChatOpen(false)}
            />
            <motion.aside
              key="ai-chat-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ai-chat-title"
              className="fixed inset-y-0 right-0 z-[60] flex w-[min(100vw,420px)] flex-col bg-white"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <h2 id="ai-chat-title" className="text-xs font-semibold text-neutral-900">
                  AI Chat
                </h2>
                <button
                  type="button"
                  onClick={() => setAiChatOpen(false)}
                  className="rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
                >
                  Close
                </button>
              </div>
              <div className="paper-scrollbar-hidden flex-1 overflow-y-auto px-4 py-4">
                <p className="text-xs leading-relaxed text-neutral-600">
                  Chat for this meeting will appear here once meeting Q&A is connected.
                </p>
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
