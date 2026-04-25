'use client';

import { mktContainer, mktSerifTitle } from '@/lib/marketing';
import { useCallback, useEffect, useState } from 'react';

type Row = {
  id: string;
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

export function RecordingStatusClient(props: { workspaceId: string; recordingId: string }) {
  const { workspaceId, recordingId } = props;
  const [row, setRow] = useState<Row | null | false>(null);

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

  if (row === false) {
    return (
      <div className={`${mktContainer} bg-white p-6 text-sm text-neutral-900 sm:p-8`}>
        <p>Sign in to view this recording.</p>
      </div>
    );
  }
  if (row == null) {
    return (
      <div className={`${mktContainer} bg-white p-6 text-sm text-neutral-900 sm:p-8`}>
        <p>Loading or recording not found…</p>
      </div>
    );
  }

  return (
    <div className={`${mktContainer} bg-white p-6 text-sm text-neutral-900 sm:p-8`}>
      <h1 className={`${mktSerifTitle} text-xl sm:text-2xl`}>Recording</h1>
      <p className="mt-1 font-mono text-xs text-neutral-500">{row.id}</p>
      <dl className="mt-4 grid max-w-md gap-2 text-neutral-800">
        <div className="flex justify-between border-b border-neutral-200 py-1">
          <dt>Status</dt>
          <dd className="font-medium uppercase">{row.status}</dd>
        </div>
        <div className="flex justify-between border-b border-neutral-200 py-1">
          <dt>Capture</dt>
          <dd>{row.captureMode}</dd>
        </div>
        <div className="flex justify-between border-b border-neutral-200 py-1">
          <dt>Parts</dt>
          <dd>
            {row.uploadedParts}
            {row.expectedParts != null ? ` / ${row.expectedParts}` : ''}
          </dd>
        </div>
        <div className="flex justify-between border-b border-neutral-200 py-1">
          <dt>R2 prefix</dt>
          <dd className="max-w-xs truncate text-xs" title={row.r2Prefix ?? ''}>
            {row.r2Prefix ?? '—'}
          </dd>
        </div>
      </dl>
      <section className="mt-6 max-w-2xl">
        <h2 className="font-serif text-lg font-semibold text-neutral-900">Transcript</h2>
        {row.transcriptSegments.length > 0 ? (
          <div className="mt-3 space-y-3">
            {row.transcriptSegments.map((s) => (
              <p key={s.id} className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm leading-6 text-neutral-800">
                {s.text}
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-neutral-500">
            {row.status === 'ready' ? 'No transcript segments were produced.' : 'Transcription runs after upload finalizes. This page auto-refreshes.'}
          </p>
        )}
      </section>
    </div>
  );
}
