'use client';

import { useEffect } from 'react';

type Props = {
  open: boolean;
  meetingTitle: string;
  busy: boolean;
  /** Shown above the actions when the last delete attempt failed. */
  error?: string | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
};

/** Matches recording title / reprocess modals: backdrop + rounded white sheet + footer actions. */
export function DeleteMeetingConfirmModal(props: Props) {
  const { open, meetingTitle, busy, error, onClose, onConfirm } = props;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-neutral-950/40 p-4" role="presentation">
      <button
        type="button"
        aria-label="Close"
        disabled={busy}
        className="absolute inset-0 cursor-pointer border-0 bg-transparent disabled:cursor-not-allowed"
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-meeting-modal-title"
        className="relative z-[1] w-full max-w-md rounded-xl border border-neutral-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 id="delete-meeting-modal-title" className="text-base font-semibold text-neutral-900">
            Delete meeting?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-neutral-600">
            Delete meeting “{meetingTitle}”?{' '}
            <span className="font-medium text-neutral-800">This cannot be undone.</span>
          </p>
          {error ? (
            <p className="mt-2 text-xs text-red-600" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-neutral-100 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="cursor-pointer rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className="cursor-pointer rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Deleting…' : 'Delete meeting'}
          </button>
        </div>
      </div>
    </div>
  );
}
