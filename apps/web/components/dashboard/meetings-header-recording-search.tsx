'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, type RefObject } from 'react';
import { useOptionalMeetingsRecordingSearch } from '@/components/dashboard/meetings-recording-search-context';

function SearchRecordingsGlyph({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width={17}
      height={17}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

type Props = {
  /** Skip blur-collapse when focus moves into the account dropdown */
  accountMenuRef: RefObject<HTMLDivElement | null>;
};

export function MeetingsHeaderRecordingSearch({ accountMenuRef }: Props) {
  const ctx = useOptionalMeetingsRecordingSearch();
  const inputRef = useRef<HTMLInputElement>(null);

  const panelOpen =
    ctx != null &&
    (ctx.recordingSearchOpenedByUser || ctx.recordingSearchInput.trim().length > 0);

  useEffect(() => {
    if (!ctx?.recordingSearchOpenedByUser) return;
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [ctx?.recordingSearchOpenedByUser]);

  useEffect(() => {
    if (!ctx || !panelOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      ctx.setRecordingSearchOpenedByUser(false);
      ctx.setRecordingSearchInput('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ctx, panelOpen]);

  if (!ctx) return null;

  const expanded =
    ctx.recordingSearchOpenedByUser || ctx.recordingSearchInput.trim().length > 0;

  return (
    <div className="flex min-h-8 min-w-0 max-w-[min(18rem,calc(100vw-5.5rem))] items-center justify-end">
      <AnimatePresence mode="popLayout" initial={false}>
        {!expanded ? (
          <motion.button
            key="recording-search-trigger"
            type="button"
            layout
            aria-label="Open recording search"
            aria-expanded={false}
            initial={{ opacity: 0, scale: 0.88 }}
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, scale: 0.9, filter: 'blur(1px)' }}
            transition={{ type: 'spring', stiffness: 520, damping: 34 }}
            className="inline-flex shrink-0 items-center justify-center rounded-md bg-transparent p-1.5 text-neutral-400 outline-none hover:bg-neutral-50 hover:text-neutral-500 focus-visible:bg-neutral-50 focus-visible:text-neutral-500"
            onClick={() => ctx.setRecordingSearchOpenedByUser(true)}
          >
            <motion.span
              className="inline-flex items-center justify-center"
              whileHover={{
                rotate: [0, -16, 14, -10, 8, 0],
                transition: { duration: 0.5, ease: 'easeInOut' },
              }}
              whileTap={{ scale: 0.88 }}
            >
              <SearchRecordingsGlyph />
            </motion.span>
          </motion.button>
        ) : (
          <motion.div
            key="recording-search-field"
            layout
            initial={{ opacity: 0, scaleX: 0.88, transformOrigin: '100% 50%' }}
            animate={{ opacity: 1, scaleX: 1, transformOrigin: '100% 50%' }}
            exit={{ opacity: 0, scaleX: 0.92, transformOrigin: '100% 50%' }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="flex w-full min-w-[11rem] max-w-sm flex-1"
          >
            <input
              ref={inputRef}
              type="search"
              value={ctx.recordingSearchInput}
              onChange={(e) => ctx.setRecordingSearchInput(e.target.value)}
              placeholder="Search recordings..."
              autoComplete="off"
              aria-label="Search recordings"
              className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none"
              onBlur={(e) => {
                const next = e.relatedTarget as Node | null;
                if (ctx.filtersAnchorEl?.contains(next)) return;
                if (accountMenuRef.current?.contains(next)) return;
                window.requestAnimationFrame(() => {
                  if (!ctx.recordingSearchInput.trim()) ctx.setRecordingSearchOpenedByUser(false);
                });
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
