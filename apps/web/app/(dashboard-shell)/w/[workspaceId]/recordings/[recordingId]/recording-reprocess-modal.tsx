'use client';

import type { MeetingLanguageOption } from '@/lib/meeting-language-options';
import { useEffect, useState } from 'react';

type Props = {
  open: boolean;
  languageOptions: MeetingLanguageOption[];
  selectedLanguageId: string;
  onSelectLanguageId: (id: string) => void;
  onClose: () => void;
  onTranslate: (languageId: string) => Promise<boolean>;
  busy: boolean;
};

export function RecordingReprocessModal(props: Props) {
  const { open, languageOptions, selectedLanguageId, onSelectLanguageId, onClose, onTranslate, busy } = props;
  const [localLang, setLocalLang] = useState(selectedLanguageId);

  useEffect(() => {
    if (open) {
      setLocalLang(selectedLanguageId);
    }
  }, [open, selectedLanguageId]);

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
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-neutral-950/40 p-4" role="presentation">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 cursor-pointer border-0 bg-transparent"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reprocess-modal-title"
        className="relative z-[1] w-full max-w-md rounded-xl border border-neutral-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 id="reprocess-modal-title" className="text-base font-semibold text-neutral-900">
            Update meeting language
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">
            Choose the display language for the AI summary, meeting title, and transcript. Paper translates your existing
            content — it does not re-run speech-to-text. You can switch between saved languages anytime from the header.
          </p>
        </div>
        <div className="space-y-4 px-5 py-4">
          <div>
            <label htmlFor="meeting-lang-select" className="sr-only">
              Meeting language
            </label>
            <select
              id="meeting-lang-select"
              value={localLang}
              onChange={(e) => setLocalLang(e.target.value)}
              className="w-full cursor-pointer rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 outline-none focus:border-neutral-400"
            >
              {languageOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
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
            onClick={async () => {
              onSelectLanguageId(localLang);
              const ok = await onTranslate(localLang);
              if (ok) onClose();
            }}
            className="cursor-pointer rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Translating…' : 'Translate'}
          </button>
        </div>
      </div>
    </div>
  );
}
