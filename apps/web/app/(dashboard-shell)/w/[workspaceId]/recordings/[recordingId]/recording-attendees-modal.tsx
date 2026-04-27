'use client';

import type { AttendeeItem } from '@/lib/recording-attendees';
import { useEffect } from 'react';

type Props = {
  open: boolean;
  title: string;
  subtitle: string;
  invited: AttendeeItem[];
  attended: AttendeeItem[];
  onClose: () => void;
};

export function RecordingAttendeesModal(props: Props) {
  const { open, title, subtitle, invited, attended, onClose } = props;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-neutral-950/40 p-4"
      role="presentation"
    >
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 cursor-pointer border-0 bg-transparent"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendees-modal-title"
        className="relative z-[1] max-h-[min(90vh,640px)] w-full max-w-md overflow-y-auto rounded-xl border border-neutral-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-4 py-3">
          <div className="min-w-0">
            <h2 id="attendees-modal-title" className="text-base font-semibold tracking-tight text-neutral-900">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
          >
            Close
          </button>
        </div>
        <div className="px-4 py-3 text-xs text-neutral-800">
          <h3 className="font-semibold text-neutral-900">Invited</h3>
          <ul className="mt-2 space-y-2">
            {invited.map((p) => (
              <li key={p.id} className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-emerald-800 text-[10px] font-semibold text-white">
                  {p.name.charAt(0).toUpperCase()}
                </span>
                <span>
                  <span className="font-medium text-neutral-900">{p.name}</span>
                  {p.role === 'host' ? (
                    <span className="ml-1.5 text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                      Host
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          <h3 className="mt-5 font-semibold text-neutral-900">Attended</h3>
          <ul className="mt-2 space-y-2">
            {attended.map((p) => (
              <li key={p.id} className="flex items-start gap-2">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-teal-700 text-[10px] font-semibold text-white">
                  {p.name.charAt(0).toUpperCase()}
                </span>
                <span>
                  <span className="font-medium text-neutral-900">{p.name}</span>
                  {p.detail ? <span className="mt-0.5 block text-[11px] text-neutral-500">{p.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
