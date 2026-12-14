'use client';

import {
  AnimatePresence,
  type Variants,
  motion,
  useAnimation,
  useReducedMotion,
} from 'framer-motion';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  CopyIcon,
  type CopyIconHandle,
} from '@/components/dashboard/icons/copy-icon';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAgentThreads } from '@/components/dashboard/agent-threads-context';
import { dashboardThreadHref } from '@/components/dashboard/agent-thread-href';
import { AgentChatMarkdown } from '@/components/dashboard/agent-chat-markdown';
import { AgentChatSourcesRow } from '@/components/dashboard/agent-sources-row';
import {
  buildSourceClipboardFormats,
  splitTrailingWebSourcesMarkdown,
  stripInlineSiteCitationLines,
} from '@/components/dashboard/split-web-sources';
import { mktSerifTitle } from '@/lib/marketing';
import {
  consumeBranchComposerSeed,
  consumeBranchTranscript,
  readBranchInheritedMarker,
  stashBranchInheritedMarker,
  stashBranchTranscript,
  type BranchTranscriptTurn,
} from '@/lib/branch-chat-seed';
import {
  deriveFollowUpQuestions,
  FOLLOW_UP_MAX,
  shouldOfferFollowUpSuggestions,
} from '@/lib/derive-follow-up-questions';
import { useFollowUpsPreference } from '@/hooks/use-follow-ups-preference';

const ease: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

/** User-visible status while web lookups run (composer still says “Deep research”). */
const RESEARCHING_HEADLINE = 'Researching';

/** Shown when an opened thread's answer is still being generated (e.g. after navigating away mid-reply). */
const STILL_ANSWERING_HEADLINE = 'Still answering…';
const THREAD_RUNNING_POLL_MS = 3000;
/** Matches the Worker's stale-run window; stop polling after this even if it still says running. */
const THREAD_RUNNING_POLL_MAX_MS = 10 * 60 * 1000;
const THREAD_BUSY_MESSAGE =
  'Paper is still answering in this conversation. Wait for that reply to finish, then send again.';

function withWorkspaceQuery(path: string, workspaceId?: string | null): string {
  return workspaceId ? `${path}?workspaceId=${encodeURIComponent(workspaceId)}` : path;
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = window.setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(t);
        resolve();
      },
      { once: true }
    );
  });
}

type AgentActivity = { headline: string; subtitle?: string; researchQueries?: string[] };

function agentToolActivityHeadline(toolName: string): string {
  switch (toolName) {
    case 'paper_web_search':
      return RESEARCHING_HEADLINE;
    case 'paper_verify_web_source':
      return 'Verifying sources';
    case 'paper_list_recordings_for_date':
      return 'Looking up meetings';
    case 'paper_get_recording_transcript':
      return 'Loading transcript';
    case 'paper_delegate':
      return 'Delegating task';
    case 'paper_echo':
      return 'Working';
    default:
      return 'Working';
  }
}

function buildAssistantExportMd(bodyMd: string, sourcesRaw: string | null): string {
  const body = (bodyMd ?? '').trim();
  const src = (sourcesRaw ?? '').trim();
  if (!body && !src) return '';
  if (!src) return body;
  if (!body) return `## Sources\n\n${src}`;
  return `${body}\n\n## Sources\n\n${src}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function downloadTextFile(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function printMarkdownViaHiddenFrame(title: string, bodyText: string): void {
  const safeTitle = escapeHtml(title);
  const safeBody = escapeHtml(bodyText);
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>${safeTitle}</title><style>body{font-family:system-ui,-apple-system,sans-serif;margin:24px;color:#171717}pre{margin:0;white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.55}</style></head><body><pre>${safeBody}</pre></body></html>`;

  const iframe = document.createElement('iframe');
  iframe.title = `Print — ${safeTitle}`;
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
    right: '0',
    bottom: '0',
  } as Partial<CSSStyleDeclaration>);
  document.body.appendChild(iframe);

  try {
    const idoc = iframe.contentDocument ?? iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!idoc || !win) {
      iframe.remove();
      return;
    }

    idoc.open();
    idoc.write(html);
    idoc.close();

    const doPrint = () => {
      try {
        win.focus();
        win.print();
      } finally {
        window.setTimeout(() => {
          iframe.remove();
        }, 500);
      }
    };

    if (idoc.readyState === 'complete') queueMicrotask(doPrint);
    else win.addEventListener('load', doPrint, { once: true });
  } catch {
    iframe.remove();
  }
}


/** Stagger after send (short durations reduce layout jitter). */
const ASK_T_SUGGEST = 0.18;
const ASK_T_COMPOSER_DELAY = 0.18;
const ASK_T_COMPOSER = 0.22;
const ASK_T_HEADLINE_DELAY = 0.28;
const ASK_T_HEADLINE = 0.22;

function composerMaxHeightPx(): number {
  if (typeof window === 'undefined') return 256;
  return Math.min(window.innerHeight * 0.4, 256);
}

const COMPOSER_MIN_PX = 88;

const FILE_ACCEPT =
  '.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.html,.htm,.pdf,.doc,.docx,.csv,.tsv,.xlsx,.xls,image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,text/html,text/csv,text/tab-separated-values,text/plain,application/pdf,application/msword,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/csv';

const PLACEHOLDER =
  'Ask Paper anything about your meetings and notes—decisions, follow-ups, or whatever you need.';

const MAX_ATTACHMENTS = 5;
const MAX_MESSAGE_CHARS = 15_000;

/** Matches Worker `AGENT_ATTACHMENT_MAX_BYTES` (5 MiB). */
const CLIENT_AGENT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

type Suggestion = { id: string; label: string; icon: 'calendar' | 'list' | 'users' | 'target' };

const SUGGESTIONS: Suggestion[] = [
  { id: '1', label: 'Review what happened in my recent meetings', icon: 'calendar' },
  { id: '2', label: 'Turn scattered notes into clear next steps', icon: 'list' },
  { id: '3', label: 'See who said what across the team', icon: 'users' },
  { id: '4', label: 'Surface open decisions and follow-ups', icon: 'target' },
];

/** One line per full page load so copy changes on every refresh. */
const HEADLINES_NAMED = [
  'what should we work on together?',
  'where should Paper go with you next?',
  'what are we untangling on Paper today?',
  'what do you want to make sense of first?',
  'what should we capture with Paper right now?',
] as const;

const HEADLINES_NO_NAME = [
  'What should we work on together?',
  'Where should Paper go next?',
  'What are we untangling on Paper today?',
  'What do you want to make sense of first?',
  'What should we capture with Paper right now?',
] as const;

const suggestionRow: Variants = {
  rest: { backgroundColor: 'rgba(255, 255, 255, 0)' },
  hover: { backgroundColor: 'rgb(250, 250, 250)' },
};

const suggestionIconV: Variants = {
  rest: { rotate: 0, scale: 1 },
  hover: {
    rotate: [0, -7, 7, 0],
    scale: 1.12,
    transition: { duration: 0.45, ease },
  },
};

function SuggestionIcon({ type, controls }: { type: Suggestion['icon']; controls: ReturnType<typeof useAnimation> }) {
  const svg = (inner: ReactNode) => (
    <motion.span
      className="mt-0.5 inline-flex text-neutral-500"
      initial="rest"
      animate={controls}
      variants={suggestionIconV}
      aria-hidden
    >
      <svg
        className="h-3.5 w-3.5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        {inner}
      </svg>
    </motion.span>
  );

  switch (type) {
    case 'calendar':
      return svg(
        <>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" strokeLinecap="round" />
        </>
      );
    case 'list':
      return svg(
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" strokeLinecap="round" />
      );
    case 'users':
      return svg(
        <>
          <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" strokeLinecap="round" />
        </>
      );
    case 'target':
      return svg(
        <>
          <circle cx="12" cy="12" r="10" />
          <circle cx="12" cy="12" r="6" />
          <circle cx="12" cy="12" r="2" />
        </>
      );
  }
}

function useToolbarIcon() {
  const c = useAnimation();
  return {
    c,
    onEnter: () => c.start('hover'),
    onLeave: () => c.start('rest'),
  };
}

const toolbarIconMotion: Variants = {
  rest: { rotate: 0, scale: 1, y: 0, x: 0 },
  hover: {
    rotate: [0, -10, 8, 0],
    scale: 1.1,
    y: 0,
    x: 0,
    transition: { duration: 0.42, ease, rotate: { duration: 0.45, ease } },
  },
};

const sendIconMotion: Variants = {
  rest: { x: 0, y: 0, rotate: 0, scale: 1 },
  hover: {
    x: 3,
    y: -2,
    rotate: -8,
    scale: 1.08,
    transition: { type: 'spring', stiffness: 420, damping: 20 },
  },
};

function SendPaperPlaneIcon() {
  return (
    <svg
      className="text-neutral-800"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4L22 2z" />
    </svg>
  );
}

function PaperclipGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path
        d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/*
function UserPlusGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <line x1="20" y1="8" x2="20" y2="14" />
      <line x1="23" y1="11" x2="17" y2="11" />
    </svg>
  );
}
*/

type SuggestionRowProps = { s: Suggestion; onPick: (label: string) => void };
function SuggestionRowItem({ s, onPick }: SuggestionRowProps) {
  const iconC = useAnimation();
  return (
    <motion.li
      variants={{
        hidden: { opacity: 0, y: 8 },
        show: { opacity: 1, y: 0, transition: { duration: 0.35, ease } },
      }}
      className="min-w-0"
    >
      <motion.button
        type="button"
        variants={suggestionRow}
        initial="rest"
        whileHover="hover"
        whileTap={{ scale: 0.99 }}
        className="flex w-full min-w-0 items-start gap-2.5 rounded-lg border border-transparent bg-transparent px-2 py-2.5 text-left sm:px-2.5"
        onClick={() => onPick(s.label)}
        onMouseEnter={() => {
          void iconC.start('hover');
        }}
        onMouseLeave={() => {
          void iconC.start('rest');
        }}
        onTouchStart={(e) => {
          if (e.touches.length) {
            void iconC.start('hover');
          }
        }}
        onTouchEnd={() => {
          void iconC.start('rest');
        }}
        onTouchCancel={() => {
          void iconC.start('rest');
        }}
      >
        <SuggestionIcon type={s.icon} controls={iconC} />
        <span className="min-w-0 flex-1 text-pretty text-xs font-medium leading-snug text-neutral-800 sm:text-sm">
          {s.label}
        </span>
      </motion.button>
    </motion.li>
  );
}

function pickTitle(greetingName: string | null, index: number) {
  if (greetingName) {
    return `${greetingName}, ${HEADLINES_NAMED[index % HEADLINES_NAMED.length]}`;
  }
  return HEADLINES_NO_NAME[index % HEADLINES_NO_NAME.length] ?? 'What should we work on together?';
}

type AttachmentItem = { id: string; file: File; url: string; /** Stable when synthetic File size is wrong */ sizeBytes?: number };

function newAttachmentId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `att-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function clientAllowlistAgentFile(file: File): { ok: true } | { ok: false; reason: string } {
  if (file.size > CLIENT_AGENT_ATTACHMENT_MAX_BYTES) {
    return {
      ok: false,
      reason: `Each attachment must be ${(CLIENT_AGENT_ATTACHMENT_MAX_BYTES / (1024 * 1024)).toFixed(0)} MB or smaller.`,
    };
  }
  const name = file.name.trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot) : '';
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();

  const ALLOWED_EXT = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.gif',
    '.webp',
    '.heic',
    '.heif',
    '.html',
    '.htm',
    '.pdf',
    '.doc',
    '.docx',
    '.csv',
    '.tsv',
    '.xlsx',
    '.xls',
  ]);
  const ALLOWED_MIME = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/heic',
    'image/heif',
    'text/html',
    'text/csv',
    'text/tab-separated-values',
    'application/csv',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/msword',
  ]);

  if (mime === 'text/plain' && (ext === '.csv' || ext === '.tsv')) return { ok: true };
  if (ALLOWED_MIME.has(mime)) return { ok: true };
  if ((mime === '' || mime === 'application/octet-stream') && ext && ALLOWED_EXT.has(ext)) {
    return { ok: true };
  }
  if (ext && ALLOWED_EXT.has(ext)) return { ok: true };
  return {
    ok: false,
    reason: 'Only images, HTML, PDF, Word, and spreadsheets (CSV, TSV, Excel) are allowed — no video or zip archives.',
  };
}

function readFileAsStdBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    r.onerror = () => reject(new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

function fileKind(file: File): 'image' | 'video' | 'pdf' | 'other' {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (file.type === '' || file.type === 'application/octet-stream') {
    if (/\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|svg|ico)$/.test(name)) return 'image';
    if (/\.(mp4|webm|mov|m4v|ogv|mkv|avi|mpg|mpeg)$/.test(name)) return 'video';
  }
  return 'other';
}

function formatFileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentChip({
  item,
  onOpen,
  onRemove,
}: {
  item: AttachmentItem;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const k = fileKind(item.file);
  return (
    <div className="relative w-[3.5rem] shrink-0 sm:w-16">
      <button
        type="button"
        className="absolute -right-1 -top-1 z-[1] flex h-4 w-4 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-600 shadow-sm transition hover:bg-neutral-100"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        aria-label={`Remove ${item.file.name}`}
      >
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
          <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        onClick={onOpen}
        title="Open preview"
        className="flex w-full flex-col overflow-hidden rounded-md border border-neutral-200 bg-white text-left shadow-sm transition hover:border-neutral-300 hover:shadow"
      >
        {k === 'image' && (
          <img src={item.url} alt="" className="h-9 w-full object-cover sm:h-10" />
        )}
        {k === 'video' && (
          <div className="relative h-9 w-full bg-neutral-100 sm:h-10">
            <video src={item.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/55 px-0.5 text-[6px] font-medium uppercase text-white">
              Video
            </span>
          </div>
        )}
        {k === 'pdf' && (
          <div className="flex h-9 items-center justify-center bg-red-50 sm:h-10">
            <span className="text-[7px] font-bold uppercase text-red-800 sm:text-[8px]">PDF</span>
          </div>
        )}
        {k === 'other' && (
          <div className="flex h-9 items-center justify-center bg-neutral-100 sm:h-10">
            <span className="line-clamp-1 px-0.5 text-center text-[6px] font-medium uppercase text-neutral-600 sm:text-[7px]">
              {item.file.name.includes('.') ? item.file.name.split('.').pop() : 'File'}
            </span>
          </div>
        )}
        <span className="line-clamp-2 max-h-8 border-t border-neutral-100 px-0.5 py-0.5 text-left text-[6px] leading-tight text-neutral-600 sm:text-[7px] sm:leading-snug" title={item.file.name}>
          {item.file.name}
        </span>
      </button>
    </div>
  );
}

function RecordingPendingChip({ title, onRemove }: { title: string; onRemove: () => void }) {
  return (
    <div className="relative shrink-0 max-w-[min(100%,14rem)]">
      <button
        type="button"
        aria-label={`Remove attached meeting`}
        className="absolute -right-1 -top-1 z-[1] flex h-4 w-4 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-600 shadow-sm transition hover:bg-neutral-100"
        onClick={onRemove}
      >
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
          <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
        </svg>
      </button>
      <span
        className="inline-flex max-w-full items-center gap-1 rounded-xl border border-amber-200/80 bg-amber-50 px-2 py-1.5 pr-8 text-[11px] font-medium leading-tight text-amber-950"
        title={title}
      >
        <svg className="h-3.5 w-3.5 shrink-0 text-amber-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M12 3v1m0 16v1M4.93 4.93l.7.7M18.37 18.37l.7.7M3 12h1m16 0h1M4.93 19.07l.7-.7M18.37 5.63l.7-.7" strokeLinecap="round" />
        </svg>
        <span className="truncate">{title}</span>
      </span>
    </div>
  );
}

function AttachmentPreviewModal({ item, onClose }: { item: AttachmentItem | null; onClose: () => void }) {
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  const k = item ? fileKind(item.file) : 'other';

  return (
    <AnimatePresence>
      {item ? (
        <motion.div
          key={item.id}
          className="fixed inset-0 z-[300] flex items-center justify-center p-2 sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15, ease }}
        >
          <button type="button" className="absolute inset-0 bg-black/50" aria-label="Close preview" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal
            aria-labelledby="attachment-preview-title"
            className="relative z-[1] flex max-h-[min(92vh,900px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xl"
            initial={{ opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 6 }}
            transition={{ duration: 0.16, ease }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-100 px-3 py-2 sm:px-4">
              <p id="attachment-preview-title" className="min-w-0 flex-1 truncate pr-2 text-sm font-medium text-neutral-900" title={item.file.name}>
                {item.file.name}
              </p>
              <span className="hidden text-xs text-neutral-400 sm:inline">{formatFileSize(item.sizeBytes ?? item.file.size)}</span>
              <button
                type="button"
                className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100"
                onClick={onClose}
              >
                Close
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-neutral-50 p-2 sm:p-3">
              {k === 'image' && (
                <img
                  src={item.url}
                  alt=""
                  className="mx-auto max-h-[min(78vh,760px)] w-auto max-w-full object-contain"
                />
              )}
              {k === 'video' && (
                <video
                  src={item.url}
                  className="mx-auto max-h-[min(78vh,760px)] w-full max-w-full bg-black"
                  controls
                  playsInline
                />
              )}
              {k === 'pdf' && (
                <iframe
                  title={item.file.name}
                  src={item.url}
                  className="h-[min(78vh,760px)] w-full rounded-md border border-neutral-200 bg-white"
                />
              )}
              {k === 'other' && (
                <div className="flex flex-col items-center justify-center gap-3 py-8 text-center sm:py-10">
                  <p className="text-sm text-neutral-600">Preview isn’t available for this file in the browser.</p>
                  <p className="text-xs text-neutral-500">
                    {formatFileSize(item.sizeBytes ?? item.file.size)} · {item.file.type || 'Unknown type'}
                  </p>
                  <a
                    href={item.url}
                    download={item.file.name}
                    className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-900 transition hover:bg-neutral-50"
                  >
                    Download
                  </a>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
type UserAttachmentPreview = {
  id: string;
  url: string;
  kind: 'image' | 'video' | 'pdf' | 'other';
  name: string;
  /** Snapshot size for transcript rows (live `File` is not persisted). */
  sizeBytes?: number;
  /** True while the file is still uploading to R2 (optimistic transcript row only). */
  uploadPending?: boolean;
};

type ChatTurn =
  | {
      role: 'user';
      text: string;
      createdAt?: number;
      attachments?: UserAttachmentPreview[];
      /** Paper meetings attached via dashboard composer or deep link. */
      recordings?: Array<{ id: string; title: string }>;
      /** Persisted `agent_messages.id` when loaded from server. */
      serverMessageId?: string;
    }
  | {
      role: 'assistant';
      text: string;
      createdAt?: number;
      /** Future: multimodal assistant turns still render when present without text. */
      attachments?: UserAttachmentPreview[];
      serverMessageId?: string;
      /** Child threads created via Branch from this assistant row (parent transcript only). */
      branchedIntoThreadIds?: string[];
    };

function branchTurnsFromChat(rows: ChatTurn[]): BranchTranscriptTurn[] {
  const out: BranchTranscriptTurn[] = [];
  for (const m of rows) {
    if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        text: m.text,
        ...(m.createdAt != null ? { createdAt: m.createdAt } : {}),
      });
    } else {
      out.push({
        role: 'user',
        text: m.text,
        ...(m.createdAt != null ? { createdAt: m.createdAt } : {}),
        ...(m.recordings?.length ? { recordings: m.recordings } : {}),
      });
    }
  }
  return out;
}

function branchSnapshotToChatTurns(rows: BranchTranscriptTurn[]): ChatTurn[] {
  return rows.map((row) =>
    row.role === 'assistant'
      ? {
          role: 'assistant' as const,
          text: row.text,
          ...(row.createdAt != null ? { createdAt: row.createdAt } : {}),
        }
      : {
          role: 'user' as const,
          text: row.text,
          ...(row.createdAt != null ? { createdAt: row.createdAt } : {}),
          ...(row.recordings?.length ? { recordings: row.recordings } : {}),
        }
  );
}
const CHAT_AGENT_LABEL = 'Paper';

type TranscriptRow =
  | { kind: 'user'; message: Extract<ChatTurn, { role: 'user' }> }
  | { kind: 'assistant-group'; messages: Array<Extract<ChatTurn, { role: 'assistant' }>> };

function groupTranscriptRows(transcript: ChatTurn[]): TranscriptRow[] {
  const out: TranscriptRow[] = [];
  let i = 0;
  while (i < transcript.length) {
    const m = transcript[i]!;
    if (m.role === 'user') {
      out.push({ kind: 'user', message: m });
      i++;
      continue;
    }
    const msgs: Array<Extract<ChatTurn, { role: 'assistant' }>> = [];
    while (i < transcript.length && transcript[i]!.role === 'assistant') {
      msgs.push(transcript[i] as Extract<ChatTurn, { role: 'assistant' }>);
      i++;
    }
    if (msgs.length > 0) out.push({ kind: 'assistant-group', messages: msgs });
  }
  return out;
}

/**
 * Transcript turn index at which each grouped row starts (plus the total). Precomputed so render
 * code never mutates a counter that is also captured by JSX keys / callbacks.
 */
function transcriptRowStartOffsets(rows: TranscriptRow[]): { starts: number[]; total: number } {
  const starts: number[] = [];
  let acc = 0;
  for (const row of rows) {
    starts.push(acc);
    acc += row.kind === 'user' ? 1 : row.messages.length;
  }
  return { starts, total: acc };
}

function combinedAssistantMarkdown(
  messages: Array<Extract<ChatTurn, { role: 'assistant' }>>
): string {
  return messages.map((m) => m.text.trim()).filter(Boolean).join('\n\n');
}

function syntheticAttachmentItem(att: UserAttachmentPreview): AttachmentItem {
  const mime =
    att.kind === 'image'
      ? 'image/jpeg'
      : att.kind === 'video'
        ? 'video/mp4'
        : att.kind === 'pdf'
          ? 'application/pdf'
          : 'application/octet-stream';
  return {
    id: att.id,
    url: att.url,
    file: new File([], att.name, { type: mime }),
    sizeBytes: typeof att.sizeBytes === 'number' && att.sizeBytes >= 0 ? att.sizeBytes : undefined,
  };
}

function revokeChatTurnBlobUrls(turns: ChatTurn[]) {
  for (const turn of turns) {
    if (turn.role !== 'user' || !turn.attachments?.length) continue;
    for (const a of turn.attachments) {
      try {
        URL.revokeObjectURL(a.url);
      } catch {
        // ignore
      }
    }
  }
}

function UserMessageAttachmentThumb({
  att,
  onOpen,
}: {
  att: UserAttachmentPreview;
  onOpen: () => void;
}) {
  const uploading = !!att.uploadPending;
  const box =
    'h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm transition hover:border-neutral-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/40';
  if (att.kind === 'image') {
    return (
      <button
        type="button"
        onClick={() => {
          if (!uploading) onOpen();
        }}
        disabled={uploading}
        aria-busy={uploading}
        className={`relative ${box}${uploading ? ' cursor-default' : ''}`}
        title={att.name}
        aria-label={`Open attachment ${att.name}`}
      >
        <img src={att.url} alt="" className="h-full w-full object-cover" />
        {uploading ? (
          <div
            className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-neutral-950/35 backdrop-blur-[0.5px]"
            aria-hidden
          >
            <svg className="h-6 w-6 animate-spin text-white" fill="none" viewBox="0 0 24 24" aria-hidden>
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
          </div>
        ) : null}
      </button>
    );
  }
  if (att.kind === 'video') {
    return (
      <button
        type="button"
        onClick={() => {
          if (!uploading) onOpen();
        }}
        disabled={uploading}
        aria-busy={uploading}
        className={`relative ${box}${uploading ? ' cursor-default' : ''}`}
        title={att.name}
        aria-label={`Open attachment ${att.name}`}
      >
        <video src={att.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
        <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-0.5 text-[6px] font-semibold uppercase text-white">
          Video
        </span>
        {uploading ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-neutral-950/35" aria-hidden>
            <svg className="h-6 w-6 animate-spin text-white" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
          </div>
        ) : null}
      </button>
    );
  }
  if (att.kind === 'pdf') {
    return (
      <button
        type="button"
        onClick={() => {
          if (!uploading) onOpen();
        }}
        disabled={uploading}
        aria-busy={uploading}
        className={`relative flex items-center justify-center ${box}${uploading ? ' cursor-default' : ''}`}
        title={att.name}
        aria-label={`Open PDF ${att.name}`}
      >
        <span className="text-[8px] font-bold uppercase text-red-800">PDF</span>
        {uploading ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-white/85" aria-hidden>
            <svg className="h-5 w-5 animate-spin text-neutral-700" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
          </div>
        ) : null}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        if (!uploading) onOpen();
      }}
      disabled={uploading}
      aria-busy={uploading}
      className={`relative flex items-center justify-center ${box}${uploading ? ' cursor-default' : ''}`}
      title={att.name}
      aria-label={`Open file ${att.name}`}
    >
      <span className="line-clamp-2 px-0.5 text-center text-[7px] font-medium uppercase leading-tight text-neutral-600">
        {att.name.includes('.') ? att.name.split('.').pop() : 'File'}
      </span>
      {uploading ? (
        <div className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-white/90" aria-hidden>
          <svg className="h-5 w-5 animate-spin text-neutral-700" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
              className="opacity-90"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        </div>
      ) : null}
    </button>
  );
}

function formatMessageTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

function MessageMetaRow({
  variant,
  createdAt,
  textToCopy,
  tone = 'light',
}: {
  variant: 'user' | 'assistant';
  createdAt: number;
  textToCopy: string;
  tone?: 'light' | 'dark';
}) {
  const copyIconRef = useRef<CopyIconHandle>(null);
  const align = variant === 'user' ? 'justify-end' : 'justify-start';
  const label = formatMessageTime(createdAt);
  const copy = () => {
    void navigator.clipboard.writeText(textToCopy);
  };
  const timeClass = tone === 'dark' ? 'text-neutral-500' : 'text-neutral-400';
  const btnClass =
    tone === 'dark'
      ? 'text-neutral-400 hover:bg-white/10 hover:text-neutral-100'
      : 'text-neutral-400 hover:text-neutral-700';
  return (
    <div className={`flex w-full max-w-full items-center gap-2 ${align}`}>
      {label ? (
        <time className={`text-[11px] tabular-nums ${timeClass}`} dateTime={new Date(createdAt).toISOString()}>
          {label}
        </time>
      ) : null}
      <button
        type="button"
        className={`-m-1 inline-flex shrink-0 rounded-md p-1 outline-none transition focus-visible:ring-2 focus-visible:ring-neutral-400/40 ${btnClass}`}
        aria-label="Copy message"
        onClick={copy}
        onMouseEnter={() => copyIconRef.current?.startAnimation()}
      >
        <CopyIcon ref={copyIconRef} size={14} isAnimated className="text-current" />
      </button>
    </div>
  );
}

function ChevronMicroDown({ className = '' }: { className?: string }) {
  return (
    <svg className={className} width={10} height={10} viewBox="0 0 24 24" fill="none" aria-hidden stroke="currentColor">
      <path d="M6 9l6 6 6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BranchChatGlyph({ className = '' }: { className?: string }) {
  /* Fork: trunk on the left splits to two endpoints (clear at small sizes). */
  return (
    <svg className={className} width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
      <circle cx={5} cy={12} r={2.3} strokeWidth="2" />
      <path d="M7.3 12H14.2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14.2 12L19 7M14.2 12L19 17" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={19} cy={7} r={2.3} strokeWidth="2" />
      <circle cx={19} cy={17} r={2.3} strokeWidth="2" />
    </svg>
  );
}

function DownloadTrayGlyph({ className = '' }: { className?: string }) {
  return (
    <svg className={className} width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
      <path
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"
      />
    </svg>
  );
}

function BranchedOffDivider() {
  return (
    <div
      role="separator"
      className="my-10 flex w-full min-w-0 items-center gap-4 px-0"
      aria-label="Branched off"
    >
      <div className="h-px min-w-[1rem] flex-1 bg-neutral-200" />
      <span className="shrink-0 text-[11px] font-medium tracking-wide text-neutral-500">
        Branched off
      </span>
      <div className="h-px min-w-[1rem] flex-1 bg-neutral-200" />
    </div>
  );
}

function AssistantMessageActionsRow({
  createdAt,
  textToCopy,
  sourcesText,
  exportMd,
  onBranch,
}: {
  createdAt: number;
  textToCopy: string;
  sourcesText: string | null;
  exportMd: string;
  onBranch?: () => void | Promise<void>;
}) {
  const srcPack = sourcesText?.trim() ? buildSourceClipboardFormats(sourcesText) : null;
  const copyReplyRef = useRef<CopyIconHandle>(null);
  const sourcesRootRef = useRef<HTMLDivElement>(null);
  const downloadRootRef = useRef<HTMLDivElement>(null);
  const sourcesMenuPortalRef = useRef<HTMLDivElement>(null);
  const downloadMenuPortalRef = useRef<HTMLDivElement>(null);
  const [sourcesMoreOpen, setSourcesMoreOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [floatedPos, setFloatedPos] = useState<{ top: number; right: number } | null>(null);

  const activeMenu = sourcesMoreOpen ? ('sources' as const) : downloadOpen ? ('download' as const) : null;

  useLayoutEffect(() => {
    if (!activeMenu) {
      setFloatedPos(null);
      return;
    }
    const anchor = activeMenu === 'sources' ? sourcesRootRef.current : downloadRootRef.current;
    if (!anchor) return;

    const update = () => {
      const r = anchor.getBoundingClientRect();
      setFloatedPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    };
    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [activeMenu]);

  useEffect(() => {
    if (!sourcesMoreOpen && !downloadOpen) return;
    const inside = (n: Node) =>
      !!(sourcesRootRef.current?.contains(n)) ||
      !!(downloadRootRef.current?.contains(n)) ||
      !!(sourcesMenuPortalRef.current?.contains(n)) ||
      !!(downloadMenuPortalRef.current?.contains(n));

    const onDoc = (e: PointerEvent) => {
      const n = e.target;
      if (!(n instanceof Node)) return;
      if (!inside(n)) {
        setSourcesMoreOpen(false);
        setDownloadOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDoc, true);
    return () => document.removeEventListener('pointerdown', onDoc, true);
  }, [sourcesMoreOpen, downloadOpen]);

  const label = formatMessageTime(createdAt);
  const btnClass =
    'text-neutral-400 hover:text-neutral-700 inline-flex shrink-0 items-center justify-center outline-none transition focus-visible:ring-2 focus-visible:ring-neutral-400/40';
  const iconPad = '-m-1 rounded-md p-1';

  const menuShellClass =
    'min-w-[11.5rem] max-w-[min(17rem,calc(100vw-5rem))] rounded-lg border border-neutral-200 bg-white py-1 text-left shadow-xl';

  const sourcesFloatedMenu =
    srcPack && sourcesMoreOpen && floatedPos ? (
      <div
        ref={sourcesMenuPortalRef}
        className="pointer-events-auto z-[300]"
        style={{ position: 'fixed', top: floatedPos.top, right: floatedPos.right }}
      >
        <ul
          role="menu"
          className={menuShellClass}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                void navigator.clipboard.writeText(textToCopy);
                setSourcesMoreOpen(false);
              }}
            >
              Copy response
            </button>
          </li>
          <li role="presentation" className="my-1 h-px bg-neutral-100" aria-hidden />
          <li role="presentation" className="px-3 pb-1 pt-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">Source URLs</span>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                void navigator.clipboard.writeText(srcPack.commaUrls);
                setSourcesMoreOpen(false);
              }}
            >
              Comma-separated
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                void navigator.clipboard.writeText(srcPack.markdownBullets);
                setSourcesMoreOpen(false);
              }}
            >
              Markdown list
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                void navigator.clipboard.writeText(srcPack.newlineUrls);
                setSourcesMoreOpen(false);
              }}
            >
              One URL per line
            </button>
          </li>
        </ul>
      </div>
    ) : null;

  const downloadFloatedMenu =
    exportMd.trim().length > 0 && downloadOpen && floatedPos ? (
      <div
        ref={downloadMenuPortalRef}
        className="pointer-events-auto z-[300]"
        style={{ position: 'fixed', top: floatedPos.top, right: floatedPos.right }}
      >
        <ul
          role="menu"
          className={menuShellClass}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                downloadTextFile('paper-reply.md', exportMd, 'text/markdown;charset=utf-8');
                setDownloadOpen(false);
              }}
            >
              Markdown
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                const wordHtml =
                  `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"></head><body><pre style="white-space:pre-wrap;font-family:Calibri,sans-serif;font-size:11pt;">${escapeHtml(
                    exportMd
                  )}</pre></body></html>`;
                downloadTextFile('paper-reply.doc', wordHtml, 'application/msword;charset=utf-8');
                setDownloadOpen(false);
              }}
            >
              Word
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
              onClick={() => {
                printMarkdownViaHiddenFrame('Paper reply', exportMd);
                setDownloadOpen(false);
              }}
            >
              PDF (print…)
            </button>
          </li>
        </ul>
      </div>
    ) : null;

  const sourcesPortal =
    typeof document !== 'undefined' && sourcesFloatedMenu
      ? createPortal(sourcesFloatedMenu, document.body)
      : null;

  const downloadPortal =
    typeof document !== 'undefined' && downloadFloatedMenu
      ? createPortal(downloadFloatedMenu, document.body)
      : null;

  return (
    <div className="flex w-full min-w-0 max-w-full flex-nowrap items-center gap-x-2 overflow-x-auto pt-0.5 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      {label ? (
        <time
          className="shrink-0 text-[11px] tabular-nums text-neutral-400"
          dateTime={new Date(createdAt).toISOString()}
        >
          {label}
        </time>
      ) : null}
      {srcPack ? (
        <div ref={sourcesRootRef} className="relative inline-flex shrink-0 items-stretch">
          <button
            type="button"
            className={`${btnClass} ${iconPad} rounded-l-md rounded-r-none pr-2`}
            aria-label="Copy assistant response"
            title="Copy response"
            onClick={() => void navigator.clipboard.writeText(textToCopy)}
            onMouseEnter={() => copyReplyRef.current?.startAnimation()}
          >
            <CopyIcon ref={copyReplyRef} size={14} isAnimated className="text-current" />
          </button>
          <button
            type="button"
            className={`${btnClass} ${iconPad} rounded-r-md rounded-l-none border-l border-neutral-200/70 px-1.5`}
            aria-label="More copy options: response text and source URLs"
            title="Response · source URL formats"
            aria-expanded={sourcesMoreOpen}
            aria-haspopup="menu"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDownloadOpen(false);
              setSourcesMoreOpen((o) => !o);
            }}
          >
            <ChevronMicroDown className="-mt-px" />
          </button>
          {sourcesPortal}
        </div>
      ) : (
        <button
          type="button"
          className={`${btnClass} ${iconPad} shrink-0`}
          aria-label="Copy assistant response"
          title="Copy response"
          onClick={() => void navigator.clipboard.writeText(textToCopy)}
          onMouseEnter={() => copyReplyRef.current?.startAnimation()}
        >
          <CopyIcon ref={copyReplyRef} size={14} isAnimated className="text-current" />
        </button>
      )}
      {onBranch ? (
        <button
          type="button"
          className={`${btnClass} ${iconPad} shrink-0`}
          aria-label="Branch into a new chat"
          title="New chat seeded with this conversation"
          onClick={() => void onBranch()}
        >
          <BranchChatGlyph />
        </button>
      ) : null}
      {exportMd.trim().length > 0 ? (
        <div ref={downloadRootRef} className="relative inline-flex shrink-0">
          <button
            type="button"
            className={`${btnClass} ${iconPad}`}
            aria-label="Download reply"
            aria-expanded={downloadOpen}
            aria-haspopup="menu"
            onPointerDown={(e) => {
              e.stopPropagation();
              setSourcesMoreOpen(false);
              setDownloadOpen((o) => !o);
            }}
          >
            <DownloadTrayGlyph />
          </button>
          {downloadPortal}
        </div>
      ) : null}
    </div>
  );
}

function UserRecordingChips({ items }: { items: Array<{ id: string; title: string }> }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Attached meetings">
      {items.map((r) => (
        <span
          key={r.id}
          className="inline-flex max-w-[min(100%,14rem)] items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-950"
          title={r.title}
        >
          <svg className="h-3 w-3 shrink-0 text-amber-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M12 3v1m0 16v1M4.93 4.93l.7.7M18.37 18.37l.7.7M3 12h1m16 0h1M4.93 19.07l.7-.7M18.37 5.63l.7-.7" strokeLinecap="round" />
          </svg>
          <span className="truncate">{r.title}</span>
        </span>
      ))}
    </div>
  );
}

function UserMessageBubble({
  children,
  meta,
  attachments,
  recordings,
  onOpenUserAttachment,
}: {
  children: React.ReactNode;
  meta?: { createdAt: number; textToCopy?: string };
  attachments?: UserAttachmentPreview[];
  recordings?: Array<{ id: string; title: string }>;
  onOpenUserAttachment?: (att: UserAttachmentPreview) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const textContent = typeof children === 'string' ? children.trim() : String(children ?? '').trim();
  const showText = textContent.length > 0;

  return (
    <div className="flex w-full flex-col items-end gap-0">
      <span className="sr-only">Your message</span>
      <article className="w-fit max-w-[60%] min-w-0 rounded-2xl">
        <div className="flex flex-col gap-1.5 p-2.5 sm:gap-2 sm:p-3">
          {(recordings && recordings.length > 0) || (attachments && attachments.length > 0) ? (
            <div className="flex w-full flex-col items-end gap-2">
              {recordings && recordings.length > 0 ? <UserRecordingChips items={recordings} /> : null}
              {attachments && attachments.length > 0 ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {attachments.map((att) => (
                    <UserMessageAttachmentThumb
                      key={att.id}
                      att={att}
                      onOpen={() => onOpenUserAttachment?.(att)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {showText ? (
          <div
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse message' : 'Expand message'}
            onClick={() => setExpanded((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded((v) => !v);
              }
            }}
            className={`w-full min-w-0 cursor-pointer rounded-xl text-left outline-none transition-[max-height] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-neutral-400/40 ${
              expanded
                ? 'max-h-[min(70vh,28rem)] overflow-y-auto paper-scrollbar-hidden'
                : 'max-h-36 overflow-hidden'
            }`}
          >
            <div className="whitespace-pre-wrap font-sans text-xs leading-snug tracking-normal text-neutral-900 sm:text-[13px]">
              {children}
            </div>
          </div>
          ) : null}
          {meta ? (
            <div className="flex shrink-0 justify-end pt-0.5">
              <MessageMetaRow variant="user" tone="light" createdAt={meta.createdAt} textToCopy={meta.textToCopy ?? ''} />
            </div>
          ) : null}
        </div>
      </article>
    </div>
  );
}

function ChatMessageBlock({
  label,
  variant,
  children,
  meta,
  attachments,
  recordings,
  onOpenUserAttachment,
  assistantTrailing,
  onBranch,
  branchBadge,
}: {
  label?: string | null;
  variant: 'user' | 'assistant';
  children: React.ReactNode;
  /** Timestamp + copy; omit while assistant reply is still streaming. */
  meta?: { createdAt: number; textToCopy?: string };
  attachments?: UserAttachmentPreview[];
  recordings?: Array<{ id: string; title: string }>;
  onOpenUserAttachment?: (att: UserAttachmentPreview) => void;
  /** Rendered after assistant markdown (e.g. streaming status). */
  assistantTrailing?: ReactNode;
  /** Fork this thread into a blank composer with context. */
  onBranch?: () => void | Promise<void>;
  /** Persisted branches from this bubble (bottom-right label + links). */
  branchBadge?: { threadIds: string[]; workspaceId?: string | null };
}) {
  const user = variant === 'user';
  const showLabel = typeof label === 'string' && label.trim().length > 0;

  if (user) {
    return (
      <UserMessageBubble
        attachments={attachments}
        recordings={recordings}
        meta={meta}
        onOpenUserAttachment={onOpenUserAttachment}
      >
        {children}
      </UserMessageBubble>
    );
  }

  const markdownSource =
    typeof children === 'string'
      ? children
      : typeof children === 'number'
        ? String(children)
        : '';

  const splitBase = stripInlineSiteCitationLines(markdownSource);
  const { body: assistantBodyMarkdown, sourcesText: assistantSourcesText } =
    splitTrailingWebSourcesMarkdown(splitBase);
  const sourcesBelowBubble = (assistantSourcesText?.trim() ?? '').length > 0;

  /** Visible assistant body only; excludes appendix surfaced in Sources. */
  const copyAssistantBody =
    assistantBodyMarkdown.trim().length > 0 ? assistantBodyMarkdown : markdownSource.trim();

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <article className="w-full min-w-0 rounded-2xl bg-neutral-50 shadow-sm">
        <div className="flex flex-col gap-3 p-2.5 text-left sm:gap-3.5 sm:p-3 items-start">
          {showLabel ? (
            <span className="max-w-[min(18rem,calc(100vw-8rem))] truncate font-serif font-semibold tracking-tight text-xs leading-none text-neutral-600 sm:text-[13px]">
              {label}
            </span>
          ) : null}
          <div className="w-full min-w-0 max-w-full text-left [&_a]:break-words [&_pre]:max-w-full">
            <AgentChatMarkdown markdown={assistantBodyMarkdown} />
            {assistantTrailing ? (
              <div className="mt-2">{assistantTrailing}</div>
            ) : null}
          </div>
          {meta ? (
            <>
              <AssistantMessageActionsRow
                createdAt={meta.createdAt}
                textToCopy={copyAssistantBody}
                sourcesText={sourcesBelowBubble ? assistantSourcesText : null}
                exportMd={buildAssistantExportMd(assistantBodyMarkdown, assistantSourcesText)}
                onBranch={onBranch}
              />
              {branchBadge && branchBadge.threadIds.length > 0 ? (
                <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                    Branched off
                  </span>
                  {branchBadge.threadIds.map((cid) => (
                    <Link
                      key={cid}
                      href={dashboardThreadHref(cid, branchBadge.workspaceId)}
                      className="text-[11px] font-medium text-neutral-600 underline-offset-2 hover:text-neutral-900 hover:underline"
                    >
                      Open thread
                    </Link>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </article>
      {sourcesBelowBubble && assistantSourcesText ? (
        <AgentChatSourcesRow sourcesText={assistantSourcesText} />
      ) : null}
    </div>
  );
}

function ResearchingShimmerWord() {
  return (
    <span className="paper-thinking-label tabular-nums" aria-live="polite">
      Researching
    </span>
  );
}

function ResearchingQueriesRow(props: { queries?: string[] }) {
  const { queries } = props;
  const prefersReducedMotion = useReducedMotion();
  const list = useMemo(
    () => (queries ?? []).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean),
    [queries]
  );

  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [list]);

  useEffect(() => {
    if (list.length <= 1) return undefined;
    const id = window.setInterval(() => {
      setIdx((i) => (i + 1) % list.length);
    }, 2800);
    return () => window.clearInterval(id);
  }, [list]);

  const line = list.length > 0 ? list[idx % list.length] ?? '' : '';

  if (list.length === 0) {
    return (
      <p className="m-0 font-sans text-xs leading-snug" aria-busy="true">
        <ResearchingShimmerWord />
      </p>
    );
  }

  return (
    <div
      className="flex min-w-0 flex-nowrap items-center gap-x-2 font-sans text-neutral-600"
      aria-busy="true"
    >
      <span className="shrink-0">
        <ResearchingShimmerWord />
      </span>
      <div className="flex min-w-0 flex-1 items-center overflow-hidden" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={line.length > 0 ? `${idx}-${line}` : `idle-${idx}`}
            initial={{
              opacity: prefersReducedMotion ? 1 : 0,
              x: prefersReducedMotion ? 0 : 10,
            }}
            animate={{ opacity: 1, x: 0 }}
            exit={{
              opacity: prefersReducedMotion ? 1 : 0,
              x: prefersReducedMotion ? 0 : -10,
            }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease }}
            className="block w-full min-w-0 truncate text-[0.75rem] font-normal leading-4 tracking-normal text-neutral-500 sm:text-[13px] sm:leading-5"
            title={line || undefined}
            role="status"
          >
            {line.length > 0 ? line : '\u00A0'}
          </motion.span>
        </AnimatePresence>
      </div>
    </div>
  );
}

function ThinkingLabel() {
  return (
    <span className="paper-thinking-label tabular-nums" aria-live="polite">
      Thinking…
    </span>
  );
}

/** Status under streaming assistant markdown (streaming pipe disabled per product spec). */
function AgentStreamActivityFooter(props: { activity: AgentActivity | null }) {
  const { activity } = props;
  if (!activity?.headline) {
    return (
      <div className="mt-2 font-sans text-xs leading-snug">
        <ThinkingLabel />
      </div>
    );
  }
  if (activity.headline === RESEARCHING_HEADLINE) {
    return (
      <div className="mt-2 font-sans">
        <ResearchingQueriesRow queries={activity.researchQueries} />
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-1 font-sans text-xs leading-snug text-neutral-500" aria-busy="true">
      <p className="m-0 font-medium text-neutral-700">{activity.headline}</p>
      {activity.subtitle ? (
        <p className="m-0 break-words text-[11px] text-neutral-500 sm:text-xs">{activity.subtitle}</p>
      ) : null}
    </div>
  );
}

function AgentStreamWaitingShell(props: { activity: AgentActivity | null }) {
  const { activity } = props;
  const headline = activity?.headline?.trim() || 'Thinking…';
  const subtitle =
    headline === 'Thinking…' && !activity?.subtitle ? null : activity?.subtitle;

  return (
    <article className="w-full min-w-0 rounded-2xl bg-neutral-50 shadow-sm">
      <div className="flex flex-col gap-2.5 p-2.5 sm:p-3" aria-busy="true" aria-live="polite">
        <span className="font-serif font-semibold tracking-tight text-xs leading-none text-neutral-600 sm:text-[13px]">
          {CHAT_AGENT_LABEL}
        </span>
        {headline === 'Thinking…' && !subtitle ? (
          <p className="m-0 font-sans text-xs leading-snug">
            <ThinkingLabel />
          </p>
        ) : headline === RESEARCHING_HEADLINE ? (
          <ResearchingQueriesRow queries={activity?.researchQueries} />
        ) : (
          <div className="m-0 font-sans text-xs leading-snug text-neutral-500">
            <p className="m-0 font-medium text-neutral-700">{headline}</p>
            {subtitle ? (
              <p className="m-0 mt-1 break-words text-[11px] leading-snug text-neutral-500 sm:text-xs">
                {subtitle}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Stable identity for follow-up suggestions tied to one assistant bubble (per thread). */
function followUpsApiCacheKey(last: Extract<ChatTurn, { role: 'assistant' }>): string {
  const body = last.text;
  let h = 2166136261;
  for (let i = 0; i < body.length; i++) {
    h = Math.imul(h ^ body.charCodeAt(i), 16777619);
  }
  return `h|${body.length}|${h}`;
}

function normalizeWireResearchQueries(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const t = x.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    out.push(t);
    if (out.length >= 36) break;
  }
  return out.length > 0 ? out : undefined;
}

function parseEnvelopeData(dataLine: string): {
  event?: {
    kind?: string;
    text?: string;
    message?: string;
    code?: string;
    title?: string;
    toolName?: string;
    toolCallId?: string;
    detail?: string;
    researchQueries?: unknown;
    resultPreview?: string;
    isError?: boolean;
  };
  seq?: number;
  threadId?: string;
} | null {
  try {
    return JSON.parse(dataLine) as {
      event?: {
        kind?: string;
        text?: string;
        message?: string;
        code?: string;
        title?: string;
        toolName?: string;
        toolCallId?: string;
        detail?: string;
        researchQueries?: unknown;
        resultPreview?: string;
        isError?: boolean;
      };
      seq?: number;
      threadId?: string;
    };
  } catch {
    return null;
  }
}

export function DashboardHomeAsk({ greetingName }: { greetingName: string | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const threadFromUrl = searchParams.get('thread');
  /** Workspace of the thread in the URL when it isn't the personal one (see `dashboardThreadHref`). */
  const threadWorkspaceFromUrl = searchParams.get('ws')?.trim() || null;
  const attachRecording = searchParams.get('attachRecording');
  const attachWorkspace = searchParams.get('attachWorkspace');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [pendingRecording, setPendingRecording] = useState<{
    /** The recording's own workspace. */
    workspaceId: string;
    recordingId: string;
    title: string;
    /**
     * Workspace a chat about it lives in: the recording's, or null (the personal workspace) when it
     * was shared with the user from a workspace they aren't a member of.
     */
    threadWorkspaceId: string | null;
  } | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  /** Index 0 for SSR + hydration (no mismatch); a random line is picked once mounted. */
  const [titleIndex, setTitleIndex] = useState(0);
  const titleText = pickTitle(greetingName, titleIndex);
  const [portalReady, setPortalReady] = useState(false);
  const [conversationActive, setConversationActive] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const td = (s: number) => (prefersReducedMotion ? 0 : s);
  const tdur = (s: number) => (prefersReducedMotion ? 0.02 : s);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachmentUrlsRef = useRef<AttachmentItem[]>([]);
  const composerId = useId();
  const composerLimitDescId = useId();
  const [threadId, setThreadId] = useState<string | null>(null);
  /** Workspace the current thread lives in; null = the personal workspace (route default). */
  const [threadWorkspaceId, setThreadWorkspaceId] = useState<string | null>(null);
  /** Loaded thread whose answer is still being generated server-side (no live stream here). */
  const [threadRunning, setThreadRunning] = useState(false);
  /** After branch: number of inherited `ChatTurn`s; divider shows before the first new turn. */
  const [branchInheritedTurnCount, setBranchInheritedTurnCount] = useState<number | null>(null);
  const [transcript, setTranscript] = useState<ChatTurn[]>([]);
  const transcriptRef = useRef<ChatTurn[]>([]);
  const [streamingAssistant, setStreamingAssistant] = useState('');
  /** Current user-visible agent step (tools / deep research), cleared when tokens stream. */
  const [agentActivity, setAgentActivity] = useState<AgentActivity | null>(null);
  const [agentBusy, setAgentBusy] = useState(false);
  const [outboundSending, setOutboundSending] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  /** Multi-phase web lookups (dashboard → Worker clientContext). */
  const [deepResearch, setDeepResearch] = useState(false);
  const suppressHistoryFetchRef = useRef<string | null>(null);
  /** One-shot skip: branch navigates away but URL may still contain the old thread for a frame — avoid reloading it. */
  const branchDiscardThreadIdRef = useRef<string | null>(null);
  const syncedFromUrlRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  /** Prevents overlapping sends while optimistic upload + SSE are in-flight. */
  const submitInFlightRef = useRef(false);
  /** Bump when conversation context changes so stale SSE streams stop updating UI. */
  const agentConversationEpochRef = useRef(0);
  const submitFetchAbortRef = useRef<AbortController | null>(null);

  const abandonAgentConversation = useCallback(() => {
    agentConversationEpochRef.current += 1;
    submitFetchAbortRef.current?.abort();
    submitFetchAbortRef.current = null;
  }, []);

  const attachA = useToolbarIcon();
  const sendA = useAnimation();
  const { homeWorkspaceId, refreshThreads, patchThreadTitle } = useAgentThreads();

  /** Stop updating from an in-flight stream once the chat unmounts (the Worker keeps answering). */
  useEffect(() => () => abandonAgentConversation(), [abandonAgentConversation]);

  useEffect(() => {
    setTitleIndex(Math.floor(Math.random() * HEADLINES_NAMED.length));
  }, []);
  const followUpsPreference = useFollowUpsPreference();

  const branchIntoNewChat = useCallback(
    async (opts?: { endExclusive?: number; branchAnchorMessageId?: string }) => {
      const tid = (threadFromUrl?.trim() || threadId?.trim()) ?? '';
      if (!UUID_RE.test(tid)) return;
      branchDiscardThreadIdRef.current = tid;
      try {
        const live = transcriptRef.current;

        let turns: BranchTranscriptTurn[];

        if (live.length > 0) {
          const sliceEnd =
            opts?.endExclusive != null
              ? Math.min(Math.max(0, opts.endExclusive), live.length)
              : live.length;
          turns = branchTurnsFromChat(sliceEnd > 0 ? live.slice(0, sliceEnd) : []);
        } else {
          const r = await fetch(
            withWorkspaceQuery(`/api/agent/threads/${encodeURIComponent(tid)}/messages`, threadWorkspaceId),
            { cache: 'no-store' }
          );
          if (!r.ok) {
            branchDiscardThreadIdRef.current = null;
            return;
          }
          const j = (await r.json()) as {
            messages?: Array<{
              role: string;
              text: string;
              createdAt?: number;
              recordings?: Array<{ id: string; title: string }>;
            }>;
          };
          const rows = Array.isArray(j.messages) ? j.messages : [];
          const branchRows: BranchTranscriptTurn[] = rows
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) =>
              m.role === 'assistant'
                ? ({
                    role: 'assistant',
                    text: String(m.text ?? ''),
                    ...(typeof m.createdAt === 'number' ? { createdAt: m.createdAt } : {}),
                  } satisfies BranchTranscriptTurn)
                : ({
                    role: 'user',
                    text: String(m.text ?? ''),
                    ...(typeof m.createdAt === 'number' ? { createdAt: m.createdAt } : {}),
                    ...(m.recordings?.length ? { recordings: m.recordings } : {}),
                  } satisfies BranchTranscriptTurn)
            );
          const lim =
            opts?.endExclusive != null
              ? Math.min(Math.max(0, opts.endExclusive), branchRows.length)
              : branchRows.length;
          turns = lim > 0 ? branchRows.slice(0, lim) : [];
        }

        if (!turns.length) {
          branchDiscardThreadIdRef.current = null;
          return;
        }

        const anchorId = opts?.branchAnchorMessageId?.trim();
        stashBranchTranscript({
          turns,
          ...(anchorId && UUID_RE.test(anchorId)
            ? { parentThreadId: tid, branchAnchorMessageId: anchorId }
            : {}),
          ...(threadWorkspaceId ? { workspaceId: threadWorkspaceId } : {}),
        });
        window.dispatchEvent(new CustomEvent('paper:new-chat'));
      } catch {
        branchDiscardThreadIdRef.current = null;
        /* noop */
      }
    },
    [threadFromUrl, threadId, threadWorkspaceId]
  );

  const [followUpPrompts, setFollowUpPrompts] = useState<string[]>([]);
  /** Bumps when follow-up scheduling restarts so stale timers or responses never apply. */
  const followUpsScheduleSerial = useRef(0);
  const followUpsInflightAbortRef = useRef<AbortController | null>(null);
  const followUpsInflightKeyRef = useRef<string | null>(null);
  /** Avoid repeat follow-up LLM calls when revisiting the same assistant reply. */
  const followUpsFinalCacheRef = useRef<Map<string, string[]>>(new Map());

  useEffect(() => {
    const cancelInflightFollowUps = () => {
      followUpsInflightAbortRef.current?.abort();
      followUpsInflightAbortRef.current = null;
      followUpsInflightKeyRef.current = null;
      followUpsScheduleSerial.current += 1;
    };

    const branchWaitingFirstTurnOnly =
      branchInheritedTurnCount !== null &&
      transcript.length <= branchInheritedTurnCount;

    if (
      !followUpsPreference ||
      !conversationActive ||
      historyLoading ||
      agentBusy ||
      streamingAssistant.trim() ||
      branchWaitingFirstTurnOnly
    ) {
      cancelInflightFollowUps();
      setFollowUpPrompts([]);
      return;
    }

    const last = transcript[transcript.length - 1];
    if (!last || last.role !== 'assistant' || !last.text.trim()) {
      cancelInflightFollowUps();
      setFollowUpPrompts([]);
      return;
    }

    const assistantKey = followUpsApiCacheKey(last);

    if (followUpsFinalCacheRef.current.has(assistantKey)) {
      setFollowUpPrompts(followUpsFinalCacheRef.current.get(assistantKey) ?? []);
      return;
    }
    if (followUpsInflightKeyRef.current === assistantKey) {
      return;
    }

    let lastUserText = '';
    for (let i = transcript.length - 2; i >= 0; i--) {
      if (transcript[i].role === 'user') {
        lastUserText = transcript[i].text;
        break;
      }
    }

    if (
      !shouldOfferFollowUpSuggestions({
        lastUser: lastUserText,
        lastAssistant: last.text,
      })
    ) {
      cancelInflightFollowUps();
      setFollowUpPrompts([]);
      return;
    }

    const fallback = (): string[] =>
      deriveFollowUpQuestions({
        lastUser: lastUserText || undefined,
        lastAssistant: last.text,
      }).slice(0, FOLLOW_UP_MAX);

    /** Instant chips from client-side derivation */
    const instant = fallback();
    const instantSnapshot = instant.slice();
    setFollowUpPrompts(instant);

    const scheduleSerial = ++followUpsScheduleSerial.current;

    const timerId = window.setTimeout(() => {
      if (scheduleSerial !== followUpsScheduleSerial.current) return;

      followUpsInflightAbortRef.current?.abort();
      const ac = new AbortController();
      followUpsInflightAbortRef.current = ac;
      followUpsInflightKeyRef.current = assistantKey;

      void (async () => {
        try {
          const r = await fetch('/api/agent/follow-up-suggestions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              lastUserMessage: lastUserText,
              lastAssistantMessage: last.text,
              // The thread's workspace pays (its own OpenRouter key when it has one).
              ...(threadWorkspaceId ? { workspaceId: threadWorkspaceId } : {}),
            }),
            signal: ac.signal,
          });

          if (scheduleSerial !== followUpsScheduleSerial.current) return;

          if (!r.ok) {
            followUpsFinalCacheRef.current.set(assistantKey, instantSnapshot);
            return;
          }

          let parsed: unknown;
          try {
            parsed = await r.json();
          } catch {
            followUpsFinalCacheRef.current.set(assistantKey, instantSnapshot);
            return;
          }
          const rec = parsed as { questions?: unknown };
          const qs = Array.isArray(rec.questions)
            ? rec.questions.filter((q): q is string => typeof q === 'string' && q.trim().length >= 12)
            : [];

          if (qs.length >= 3) {
            const next = qs.slice(0, FOLLOW_UP_MAX);
            followUpsFinalCacheRef.current.set(assistantKey, next);
            setFollowUpPrompts((prev) =>
              prev.length === next.length && prev.every((p, i) => p === next[i]) ? prev : next
            );
          } else {
            followUpsFinalCacheRef.current.set(assistantKey, instantSnapshot);
          }
        } catch {
          if (
            ac.signal.aborted ||
            scheduleSerial !== followUpsScheduleSerial.current
          ) {
            return;
          }
          followUpsFinalCacheRef.current.set(assistantKey, instantSnapshot);
        } finally {
          if (followUpsInflightKeyRef.current === assistantKey) {
            followUpsInflightKeyRef.current = null;
            followUpsInflightAbortRef.current = null;
          }
        }
      })();
    }, 140);

    return () => {
      window.clearTimeout(timerId);
      const sameInflight = followUpsInflightKeyRef.current === assistantKey;
      if (!sameInflight) {
        followUpsInflightAbortRef.current?.abort();
        followUpsInflightAbortRef.current = null;
        followUpsScheduleSerial.current += 1;
      }
    };
  }, [
    agentBusy,
    branchInheritedTurnCount,
    conversationActive,
    followUpsPreference,
    historyLoading,
    streamingAssistant,
    threadWorkspaceId,
    transcript,
  ]);

  const resolvePreviewAttachment = useCallback((id: string): AttachmentItem | null => {
    const live = attachments.find((a) => a.id === id);
    if (live) return live;
    for (const m of transcript) {
      if (m.role !== 'user') continue;
      const hit = m.attachments?.find((a) => a.id === id);
      if (hit) return syntheticAttachmentItem(hit);
    }
    return null;
  }, [attachments, transcript]);

  const autoSizeComposer = useCallback(() => {
    const el = composerInputRef.current;
    if (!el) return;
    const max = composerMaxHeightPx();
    el.style.height = 'auto';
    const scroll = el.scrollHeight;
    const h = Math.max(COMPOSER_MIN_PX, Math.min(scroll, max));
    el.style.height = `${h}px`;
  }, []);

  useLayoutEffect(() => {
    autoSizeComposer();
  }, [draft, attachments.length, pendingRecording?.recordingId, autoSizeComposer]);

  useLayoutEffect(() => {
    const onResize = () => {
      autoSizeComposer();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [autoSizeComposer]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    attachmentUrlsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    const onPageHide = () => {
      revokeChatTurnBlobUrls(transcriptRef.current);
      attachmentUrlsRef.current.forEach((a) => {
        try {
          URL.revokeObjectURL(a.url);
        } catch {
          // ignore
        }
      });
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    const rid = attachRecording?.trim();
    const ws = attachWorkspace?.trim();
    if (!rid || !ws) return;

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/recordings/${encodeURIComponent(ws)}/${encodeURIComponent(rid)}`, {
          credentials: 'same-origin',
        });
        const raw = await res.json().catch(() => null);
        if (
          !cancelled &&
          res.ok &&
          raw &&
          typeof raw === 'object' &&
          !('error' in raw && (raw as { error?: unknown }).error)
        ) {
          const j = raw as { title?: string | null; viewerIsWorkspaceMember?: boolean };
          const title =
            typeof j.title === 'string' && j.title.trim() ? j.title.trim() : 'Recording';
          setPendingRecording({
            workspaceId: ws,
            recordingId: rid,
            title,
            threadWorkspaceId: j.viewerIsWorkspaceMember === false ? null : ws,
          });
        }
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) router.replace('/dashboard', { scroll: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attachRecording, attachWorkspace, router]);

  useEffect(() => {
    const tid = threadFromUrl?.trim() ?? '';
    const valid = UUID_RE.test(tid);

    if (branchDiscardThreadIdRef.current && valid && tid !== branchDiscardThreadIdRef.current) {
      branchDiscardThreadIdRef.current = null;
    }

    if (!valid) {
      branchDiscardThreadIdRef.current = null;
      if (syncedFromUrlRef.current) {
        abandonAgentConversation();
        syncedFromUrlRef.current = false;
        suppressHistoryFetchRef.current = null;
        setThreadId(null);
        setBranchInheritedTurnCount(null);
        setTranscript((prev) => {
          revokeChatTurnBlobUrls(prev);
          return [];
        });
        setStreamingAssistant('');
        setAgentActivity(null);
        setConversationActive(false);
        setAgentError(null);
        setHistoryLoading(false);
        setThreadWorkspaceId(null);
        setThreadRunning(false);
      }
      return;
    }

    // While navigating away after branch, old ?thread= may still match briefly; skip fetch so branch seed wins.
    if (valid && branchDiscardThreadIdRef.current === tid) {
      return;
    }

    if (suppressHistoryFetchRef.current === tid) {
      suppressHistoryFetchRef.current = null;
      syncedFromUrlRef.current = true;
      setThreadId(tid);
      setThreadWorkspaceId(threadWorkspaceFromUrl);
      setConversationActive(true);
      return;
    }

    abandonAgentConversation();

    const ac = new AbortController();
    syncedFromUrlRef.current = true;
    setConversationActive(true);
    setAgentError(null);
    setStreamingAssistant('');
    setAgentActivity(null);
    setThreadId(tid);
    setThreadWorkspaceId(threadWorkspaceFromUrl);
    setThreadRunning(false);
    setHistoryLoading(true);

    const messagesUrl = withWorkspaceQuery(
      `/api/agent/threads/${encodeURIComponent(tid)}/messages`,
      threadWorkspaceFromUrl
    );

    const loadTurns = async (): Promise<{ mapped: ChatTurn[]; running: boolean }> => {
      const r = await fetch(messagesUrl, {
        signal: ac.signal,
        cache: 'no-store',
      });
      if (!r.ok) throw new Error('Could not load conversation');
      const j = (await r.json()) as {
        messages?: Array<{
          id?: string;
          role: string;
          text: string;
          createdAt?: number;
          recordings?: Array<{ id: string; title: string }>;
          branchedIntoThreadIds?: string[];
        }>;
        threadStatus?: string | null;
      };
      const rows = Array.isArray(j.messages) ? j.messages : [];
      const mapped: ChatTurn[] = rows
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => {
          const mid = typeof m.id === 'string' ? m.id.trim() : '';
          const sid = mid && UUID_RE.test(mid) ? mid : undefined;
          if (m.role === 'user') {
            const u: Extract<ChatTurn, { role: 'user' }> = {
              role: 'user',
              text: String(m.text ?? ''),
              ...(typeof m.createdAt === 'number' ? { createdAt: m.createdAt } : {}),
              ...(m.recordings?.length ? { recordings: m.recordings } : {}),
              ...(sid ? { serverMessageId: sid } : {}),
            };
            return u;
          }
          const rawBr = m.branchedIntoThreadIds;
          const branchIds =
            Array.isArray(rawBr) && rawBr.length > 0
              ? rawBr.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x.trim()))
              : [];
          const a: Extract<ChatTurn, { role: 'assistant' }> = {
            role: 'assistant',
            text: String(m.text ?? ''),
            ...(typeof m.createdAt === 'number' ? { createdAt: m.createdAt } : {}),
            ...(sid ? { serverMessageId: sid } : {}),
            ...(branchIds.length ? { branchedIntoThreadIds: branchIds } : {}),
          };
          return a;
        });
      return { mapped, running: j.threadStatus === 'running' };
    };

    /** Cheap change check so polling only re-renders (and scrolls) when the transcript changed. */
    const turnsSignature = (turns: ChatTurn[]) => {
      const last = turns[turns.length - 1];
      return `${turns.length}:${last?.role ?? ''}:${last?.text.length ?? 0}`;
    };

    void (async () => {
      let running = false;
      let signature = '';
      try {
        const first = await loadTurns();
        if (ac.signal.aborted) return;
        const marker = readBranchInheritedMarker(tid);
        setBranchInheritedTurnCount(marker != null && marker <= first.mapped.length ? marker : null);
        setTranscript((prev) => {
          revokeChatTurnBlobUrls(prev);
          return first.mapped;
        });
        running = first.running;
        signature = turnsSignature(first.mapped);
        setThreadRunning(running);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        setAgentError(e instanceof Error ? e.message : 'Failed to load');
        setBranchInheritedTurnCount(null);
        setTranscript((prev) => {
          revokeChatTurnBlobUrls(prev);
          return [];
        });
      } finally {
        if (!ac.signal.aborted) setHistoryLoading(false);
      }

      // The answer is still being generated (e.g. the user navigated away mid-reply): poll until
      // the Worker marks the run finished, keeping the composer blocked meanwhile.
      const pollUntil = Date.now() + THREAD_RUNNING_POLL_MAX_MS;
      const polled = running;
      while (running && !ac.signal.aborted && Date.now() < pollUntil) {
        await sleepUnlessAborted(THREAD_RUNNING_POLL_MS, ac.signal);
        if (ac.signal.aborted) return;
        try {
          const next = await loadTurns();
          if (ac.signal.aborted) return;
          const sig = turnsSignature(next.mapped);
          if (sig !== signature) {
            signature = sig;
            setTranscript((prev) => {
              revokeChatTurnBlobUrls(prev);
              return next.mapped;
            });
          }
          running = next.running;
        } catch {
          if (ac.signal.aborted) return;
          running = false;
        }
      }
      if (polled && !ac.signal.aborted) {
        setThreadRunning(false);
        void refreshThreads();
      }
    })();

    return () => ac.abort();
  }, [abandonAgentConversation, refreshThreads, threadFromUrl, threadWorkspaceFromUrl]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [transcript, streamingAssistant, agentBusy, historyLoading, conversationActive, prefersReducedMotion]);

  const onPickSuggestion = useCallback(
    (label: string) => {
      setDraft(label);
      composerInputRef.current?.focus();
    },
    []
  );

  const resetDashboardChat = useCallback(() => {
    abandonAgentConversation();
    suppressHistoryFetchRef.current = null;
    syncedFromUrlRef.current = false;
    setDraft('');
    setAttachments((prev) => {
      for (const a of prev) {
        try {
          URL.revokeObjectURL(a.url);
        } catch {
          /* noop */
        }
      }
      return [];
    });
    setPreviewId(null);
    setPendingRecording(null);
    setTranscript((prev) => {
      revokeChatTurnBlobUrls(prev);
      return [];
    });
    setStreamingAssistant('');
    setAgentActivity(null);
    setThreadId(null);
    setThreadWorkspaceId(null);
    setThreadRunning(false);
    setConversationActive(false);
    setAgentError(null);
    setHistoryLoading(false);
    setBranchInheritedTurnCount(null);
    router.replace('/dashboard', { scroll: false });
  }, [abandonAgentConversation, router]);

  useEffect(() => {
    const onNewChat = () => {
      const branchSnap = consumeBranchTranscript();
      resetDashboardChat();
      queueMicrotask(() => {
        if (branchSnap?.turns?.length) {
          const n = branchSnap.turns.length;
          setBranchInheritedTurnCount(n);
          setTranscript(branchSnapshotToChatTurns(branchSnap.turns));
          setConversationActive(true);
          void (async () => {
            try {
              const res = await fetch('/api/agent/threads/seed-branch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  turns: branchSnap.turns,
                  ...(branchSnap.parentThreadId?.trim() && branchSnap.branchAnchorMessageId?.trim()
                    ? {
                        parentThreadId: branchSnap.parentThreadId.trim(),
                        branchAnchorMessageId: branchSnap.branchAnchorMessageId.trim(),
                      }
                    : {}),
                  ...(branchSnap.workspaceId ? { workspaceId: branchSnap.workspaceId } : {}),
                }),
                cache: 'no-store',
              });
              const j = (await res.json()) as {
                threadId?: string;
                inheritedTurnCount?: number;
                error?: unknown;
              };
              if (!res.ok || !j.threadId?.trim()) {
                throw new Error(typeof j.error === 'string' ? j.error : 'Seed failed');
              }
              const tid = j.threadId.trim();
              const inherited =
                typeof j.inheritedTurnCount === 'number' && Number.isFinite(j.inheritedTurnCount)
                  ? Math.floor(j.inheritedTurnCount)
                  : n;
              stashBranchInheritedMarker(tid, inherited);
              suppressHistoryFetchRef.current = tid;
              void refreshThreads();
              router.replace(dashboardThreadHref(tid, branchSnap.workspaceId), { scroll: false });
            } catch {
              /* keep local-only transcript */
            }
          })();
          return;
        }
        const seed = consumeBranchComposerSeed();
        if (seed?.draft.trim()) {
          setDraft(seed.draft);
          window.setTimeout(() => composerInputRef.current?.focus(), 0);
        }
      });
    };
    window.addEventListener('paper:new-chat', onNewChat);
    return () => window.removeEventListener('paper:new-chat', onNewChat);
  }, [refreshThreads, resetDashboardChat, router]);

  const submitToAgent = useCallback(async () => {
    const draftText = draft.trim();
    const pick = attachments;
    if (
      (!draftText && pick.length === 0 && !pendingRecording) ||
      agentBusy ||
      historyLoading ||
      threadRunning
    ) {
      return;
    }
    if (submitInFlightRef.current) return;

    for (const it of pick) {
      const v = clientAllowlistAgentFile(it.file);
      if (!v.ok) {
        setAgentError(v.reason);
        return;
      }
    }

    // A thread lives in one workspace; a recording whose chats live in another can only start a new chat.
    if (
      threadId &&
      pendingRecording &&
      (pendingRecording.threadWorkspaceId ?? homeWorkspaceId) !== (threadWorkspaceId ?? homeWorkspaceId)
    ) {
      setAgentError('This recording is from another workspace. Start a new chat to ask about it.');
      return;
    }

    const priorThreadId = threadId;
    let rollbackUserCreatedAt = 0;
    let postedToWorker = false;

    submitInFlightRef.current = true;
    setOutboundSending(true);

    try {
      const epochAtSubmit = agentConversationEpochRef.current;
      const sentAt = Date.now();
      rollbackUserCreatedAt = sentAt;

      const snapshotAttachments =
        pick.length === 0
          ? undefined
          : pick.map((a) => ({
              id: a.id,
              url: a.url,
              kind: fileKind(a.file),
              name: a.file.name,
              sizeBytes: a.file.size,
              uploadPending: true,
            }));

      const snapshotRecordings =
        pendingRecording != null
          ? [{ id: pendingRecording.recordingId, title: pendingRecording.title }]
          : undefined;

      const recordingIdsForBody =
        pendingRecording != null ? [pendingRecording.recordingId] : undefined;
      /**
       * The thread's workspace: an attached (team) recording's for a new chat, else the workspace the
       * thread already lives in. Undefined = the personal workspace (route default), which is also
       * where a recording shared from a workspace the user isn't in is asked about.
       */
      const workspaceIdForBody =
        (pendingRecording ? pendingRecording.threadWorkspaceId : threadWorkspaceId) ?? undefined;

      setConversationActive(true);
      setAgentError(null);
      setDraft('');
      setStreamingAssistant('');
      setAgentActivity(
        deepResearch ? { headline: RESEARCHING_HEADLINE } : { headline: 'Thinking…' }
      );
      setTranscript((prev) => [
        ...prev,
        {
          role: 'user',
          text: draftText,
          createdAt: sentAt,
          ...(snapshotAttachments ? { attachments: snapshotAttachments } : {}),
          ...(snapshotRecordings ? { recordings: snapshotRecordings } : {}),
        },
      ]);
      setAttachments([]);
      setPendingRecording(null);

      const refs: Array<{ objectKey: string; mimeType: string; fileName?: string }> =
        pick.length === 0
          ? []
          : await Promise.all(
              pick.map(async (it) => {
                const dataBase64 = await readFileAsStdBase64(it.file);
                const up = await fetch('/api/agent/attachments', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    fileName: it.file.name,
                    contentType: it.file.type || 'application/octet-stream',
                    dataBase64,
                    ...(workspaceIdForBody ? { workspaceId: workspaceIdForBody } : {}),
                  }),
                  cache: 'no-store',
                });
                const jRaw = await up.json().catch(() => null);
                if (!up.ok) {
                  const errText =
                    jRaw && typeof jRaw === 'object' && 'error' in jRaw
                      ? String((jRaw as { error: unknown }).error)
                      : '';
                  throw new Error(errText || `Upload failed (${up.status})`);
                }
                const j = jRaw as { objectKey?: string; mimeType?: string };
                if (!j.objectKey || !j.mimeType) {
                  throw new Error('Upload response missing fields');
                }
                return { objectKey: j.objectKey, mimeType: j.mimeType, fileName: it.file.name };
              })
            );

      if (pick.length > 0) {
        setTranscript((prev) =>
          prev.map((m) =>
            m.role === 'user' && m.createdAt === sentAt
              ? {
                  ...m,
                  attachments: m.attachments?.map((a) => ({ ...a, uploadPending: false })),
                }
              : m
          )
        );
      }

      if (agentConversationEpochRef.current !== epochAtSubmit) {
        throw new DOMException('Aborted', 'AbortError');
      }

      setAgentBusy(true);

      const streamAbort = new AbortController();
      submitFetchAbortRef.current = streamAbort;

      const clientMessageId =
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined;
      const res = await fetch('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: draftText,
          threadId,
          clientMessageId,
          ...(refs.length ? { attachments: refs } : {}),
          ...(recordingIdsForBody?.length ? { recordingIds: recordingIdsForBody } : {}),
          ...(workspaceIdForBody ? { workspaceId: workspaceIdForBody } : {}),
          clientContext: {
            utcIso: new Date().toISOString(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            utcOffsetMinutes: -new Date().getTimezoneOffset(),
            ...(deepResearch ? { deepResearch: true as const } : {}),
          },
        }),
        cache: 'no-store',
        signal: streamAbort.signal,
      });
      const nextThread = res.headers.get('x-paper-agent-thread-id') ?? res.headers.get('X-Paper-Agent-Thread-Id');
      if (nextThread) {
        setThreadId(nextThread);
        setThreadWorkspaceId(workspaceIdForBody ?? null);
        if (!priorThreadId) {
          suppressHistoryFetchRef.current = nextThread;
        }
        router.replace(dashboardThreadHref(nextThread, workspaceIdForBody), { scroll: false });
      }
      if (!res.ok) {
        const msg = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null;
        const errText = msg && typeof msg.error === 'string' ? msg.error : '';
        const code = msg && typeof msg.code === 'string' ? msg.code : '';
        if (res.status === 409 && !code) {
          // The thread is still answering an earlier message (another tab, or a reply that kept
          // running after navigating away). Give the text back so it can be resent.
          setDraft((d) => d || draftText);
          throw new Error(THREAD_BUSY_MESSAGE);
        }
        if (code === 'openrouter_key_required' || code === 'openrouter_key_unavailable') {
          // Nothing was sent: keep the message so it can be resent once the key is added.
          setDraft((d) => d || draftText);
        }
        throw new Error(errText || `${res.status}`);
      }
      if (!res.body) throw new Error('No response stream');
      postedToWorker = true;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let backlog = '';
      let accAssistant = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        backlog += decoder.decode(value, { stream: true });
        backlog = backlog.replace(/\r\n/g, '\n');
        while (true) {
          const idx = backlog.indexOf('\n\n');
          if (idx === -1) break;
          const rawBlock = backlog.slice(0, idx);
          backlog = backlog.slice(idx + 2);

          let dataLine = '';
          for (const line of rawBlock.split('\n')) {
            const lineTrim = line.trimEnd();
            if (lineTrim === '' || lineTrim.startsWith(':')) continue;
            if (lineTrim.startsWith('data:')) {
              dataLine = lineTrim.slice(5).trimStart();
            }
          }
          if (!dataLine) continue;

          const parsed = parseEnvelopeData(dataLine);
          const ev = parsed?.event;
          const kind = ev?.kind;
          if (!kind || !ev) continue;

          if (kind === 'thread_title') {
            const title = typeof ev.title === 'string' ? ev.title.trim() : '';
            const tid = typeof parsed.threadId === 'string' ? parsed.threadId.trim() : '';
            if (title && tid) patchThreadTitle(tid, title, workspaceIdForBody);
          }

          if (kind === 'assistant_delta') {
            const dx = typeof ev.text === 'string' ? ev.text : '';
            accAssistant += dx;
            setStreamingAssistant(accAssistant);
            setAgentActivity(null);
          }

          if (kind === 'assistant_message') {
            const full = typeof ev.text === 'string' ? ev.text : '';
            accAssistant = full;
            setStreamingAssistant(full);
            setAgentActivity(null);
          }

          if (kind === 'tool_start') {
            const tn = typeof ev.toolName === 'string' ? ev.toolName.trim() : '';
            if (tn === 'paper_web_search') {
              const fromWire = normalizeWireResearchQueries(ev.researchQueries);
              const detailFallback =
                typeof ev.detail === 'string' && ev.detail.trim() ? ev.detail.trim() : '';
              const researchQueries =
                fromWire ??
                (detailFallback.length > 0 ? [detailFallback.slice(0, 520)] : undefined);
              setAgentActivity({
                headline: RESEARCHING_HEADLINE,
                researchQueries: researchQueries ?? undefined,
              });
            } else if (tn) {
              const detailRaw = typeof ev.detail === 'string' ? ev.detail.trim().slice(0, 280) : '';
              setAgentActivity({
                headline: agentToolActivityHeadline(tn),
                subtitle: detailRaw || undefined,
              });
            }
          }

          if (kind === 'error') {
            throw new Error(typeof ev.message === 'string' ? ev.message : 'Agent error');
          }
        }
      }
      if (agentConversationEpochRef.current !== epochAtSubmit) {
        setStreamingAssistant('');
        setAgentActivity(null);
      } else {
        setTranscript((prev) => [
          ...prev,
          { role: 'assistant', text: accAssistant, createdAt: Date.now() },
        ]);
        setStreamingAssistant('');
        setAgentActivity(null);
      }
    } catch (e) {
      const aborted =
        (typeof DOMException !== 'undefined' &&
          e instanceof DOMException &&
          e.name === 'AbortError') ||
        (e instanceof Error && e.name === 'AbortError');

      if (!postedToWorker && rollbackUserCreatedAt > 0) {
        setTranscript((prev) =>
          prev.filter((m) => !(m.role === 'user' && m.createdAt === rollbackUserCreatedAt))
        );
      }
      setStreamingAssistant('');
      setAgentActivity(null);
      if (!aborted) {
        setAgentError(e instanceof Error ? e.message : 'Request failed');
      }
    } finally {
      submitFetchAbortRef.current = null;
      submitInFlightRef.current = false;
      setOutboundSending(false);
      setAgentBusy(false);
      setAgentActivity(null);
      void refreshThreads();
      window.setTimeout(() => {
        void refreshThreads();
      }, 2800);
    }
  }, [agentBusy, attachments, deepResearch, draft, historyLoading, patchThreadTitle, pendingRecording, refreshThreads, router, threadId, threadRunning, threadWorkspaceId, homeWorkspaceId]);

  const handleComposerKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key !== 'Enter') return;
      if (e.shiftKey) return;
      if (e.nativeEvent.isComposing) return;
      if (agentBusy || outboundSending || historyLoading || threadRunning) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      void submitToAgent();
    },
    [agentBusy, historyLoading, outboundSending, submitToAgent, threadRunning]
  );

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const t = prev.find((x) => x.id === id);
      if (t) {
        try {
          URL.revokeObjectURL(t.url);
        } catch {
          // ignore
        }
      }
      return prev.filter((x) => x.id !== id);
    });
    setPreviewId((p) => (p === id ? null : p));
  }, []);

  const onFileInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const list = input.files;
    if (!list?.length) {
      input.value = '';
      return;
    }
    const picked = Array.from(list);
    setAttachments((prev) => {
      const room = Math.max(0, MAX_ATTACHMENTS - prev.length);
      if (room <= 0) {
        return prev;
      }
      const incoming = picked.slice(0, room);
      const next = [...prev];
      for (const file of incoming) {
        const v = clientAllowlistAgentFile(file);
        if (!v.ok) {
          setAgentError(v.reason);
          continue;
        }
        next.push({ id: newAttachmentId(), file, url: URL.createObjectURL(file) });
      }
      return next;
    });
    window.setTimeout(() => {
      input.value = '';
    }, 0);
  }, []);

  return (
    <div className="mx-auto flex h-full max-h-full min-h-0 w-full max-w-5xl flex-1 flex-col overflow-hidden overscroll-none px-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-2 sm:px-6 lg:px-8">
      <motion.section
        id="ask"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease }}
            className={
          conversationActive
            ? 'flex min-h-0 flex-1 basis-0 flex-col gap-0 overflow-hidden pt-2'
            : 'flex min-h-0 max-h-full flex-1 flex-col justify-center overflow-y-auto overscroll-contain py-8 sm:py-14'
        }
      >
        <div
          className={`mx-auto flex w-full max-w-2xl flex-col ${conversationActive ? 'min-h-0 flex-1 basis-0 overflow-hidden text-left' : 'text-center'}`}
        >
          <div
            className={`flex min-h-0 w-full flex-col overflow-hidden text-left ${
              conversationActive ? 'min-w-0 flex-1 basis-0 overflow-hidden' : 'pointer-events-none max-h-0 shrink-0 overflow-hidden'
            }`}
          >
            {conversationActive ? (
              <div className="paper-scrollbar-hidden flex min-h-0 min-w-0 flex-1 flex-col gap-7 overflow-y-auto overscroll-y-contain px-0 py-1 pb-6 [scrollbar-gutter:stable]">
                {historyLoading && transcript.length === 0 && !agentBusy ? (
                  <div className="flex flex-col gap-3 pt-1" aria-busy="true">
                    <div className="paper-chat-shimmer-wave h-3 w-full max-w-[12rem] rounded-full" />
                    <div className="paper-chat-shimmer-wave h-3 w-[88%] max-w-[10rem] rounded-full opacity-90" />
                  </div>
                ) : null}
                {(() => {
                  const grouped = groupTranscriptRows(transcript);
                  const { starts: rowStarts, total: totalTurns } = transcriptRowStartOffsets(grouped);
                  const out: ReactNode[] = [];
                  const canBranchFromUrl = UUID_RE.test(
                    (threadFromUrl?.trim() || threadId?.trim()) ?? ''
                  );
                  for (let gi = 0; gi < grouped.length; gi++) {
                    const row = grouped[gi]!;
                    const rowStart = rowStarts[gi]!;
                    if (
                      branchInheritedTurnCount !== null &&
                      rowStart === branchInheritedTurnCount
                    ) {
                      out.push(<BranchedOffDivider key={`branch-off-${rowStart}`} />);
                    }
                    if (row.kind === 'user') {
                      const m = row.message;
                      const meta =
                        m.createdAt != null
                          ? { createdAt: m.createdAt, textToCopy: m.text }
                          : undefined;
                      out.push(
                        <ChatMessageBlock
                          key={`u-${gi}-${m.createdAt ?? gi}`}
                          variant="user"
                          attachments={m.attachments}
                          recordings={m.recordings}
                          meta={meta}
                          onOpenUserAttachment={(att) => setPreviewId(att.id)}
                        >
                          {m.text}
                        </ChatMessageBlock>
                      );
                      continue;
                    }
                    const rawAssistants = row.messages;
                    const assistantGroupLen = rawAssistants.length;
                    const msgs = rawAssistants.filter(
                      (am) =>
                        am.text.trim().length > 0 || (am.attachments?.length ?? 0) > 0
                    );
                    if (msgs.length === 0) {
                      continue;
                    }
                    const md = combinedAssistantMarkdown(msgs);
                    const lastTs = msgs.reduce((acc, tm) => Math.max(acc, tm.createdAt ?? 0), 0);
                    const meta =
                      lastTs > 0
                        ? {
                            createdAt: lastTs,
                          }
                        : undefined;
                    const branchThreadIds = [
                      ...new Set(
                        rawAssistants.flatMap((tm) =>
                          Array.isArray(tm.branchedIntoThreadIds) ? tm.branchedIntoThreadIds : []
                        )
                      ),
                    ];
                    const anchorForBranch = [...rawAssistants]
                      .reverse()
                      .find((tm) => tm.serverMessageId?.trim())?.serverMessageId;
                    out.push(
                      <ChatMessageBlock
                        key={`a-${gi}-${lastTs}`}
                        label={CHAT_AGENT_LABEL}
                        variant="assistant"
                        meta={meta}
                        onBranch={
                          canBranchFromUrl
                            ? () =>
                                void branchIntoNewChat({
                                  endExclusive: rowStart + assistantGroupLen,
                                  ...(anchorForBranch
                                    ? { branchAnchorMessageId: anchorForBranch }
                                    : {}),
                                })
                            : undefined
                        }
                        branchBadge={
                          branchThreadIds.length > 0
                            ? { threadIds: branchThreadIds, workspaceId: threadWorkspaceId }
                            : undefined
                        }
                      >
                        {md}
                      </ChatMessageBlock>
                    );
                  }
                  if (
                    branchInheritedTurnCount !== null &&
                    totalTurns === branchInheritedTurnCount
                  ) {
                    out.push(<BranchedOffDivider key={`branch-off-tail-${totalTurns}`} />);
                  }
                  return out;
                })()}
                {(agentBusy || threadRunning) && streamingAssistant === '' ? (
                  <AgentStreamWaitingShell
                    activity={agentBusy ? agentActivity : { headline: STILL_ANSWERING_HEADLINE }}
                  />
                ) : null}
                {streamingAssistant !== '' ? (
                  <ChatMessageBlock
                    label={CHAT_AGENT_LABEL}
                    variant="assistant"
                    assistantTrailing={
                      agentBusy ? <AgentStreamActivityFooter activity={agentActivity} /> : null
                    }
                  >
                    {streamingAssistant}
                  </ChatMessageBlock>
                ) : null}
                {followUpsPreference &&
                followUpPrompts.length > 0 &&
                conversationActive &&
                !historyLoading &&
                !agentBusy &&
                !streamingAssistant.trim() ? (
                  <section
                    aria-label="Follow-up suggestions"
                    className="mt-3 mb-4 w-full px-0 py-0 sm:px-0"
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
                        <path d="M4 6h16M4 12h16M4 18h10" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                      Follow-up
                    </div>
                    <ul className="m-0 list-none divide-y divide-neutral-100 p-0">
                      {followUpPrompts.map((q, qi) => (
                        <li key={qi}>
                          <button
                            type="button"
                            className="flex w-full min-w-0 items-start gap-2 rounded-md px-0 py-2 text-left text-xs leading-snug text-neutral-800 transition hover:bg-neutral-50/60 sm:text-[13px]"
                            onClick={() => {
                              setDraft(q);
                              composerInputRef.current?.focus();
                              void autoSizeComposer();
                            }}
                          >
                            <span className="shrink-0 translate-y-px text-neutral-300" aria-hidden>
                              ↳
                            </span>
                            <span className="min-w-0">{q}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <div ref={messagesEndRef} className="h-px w-full shrink-0" aria-hidden />
              </div>
            ) : null}
          </div>

          {!conversationActive ? (
            <motion.h1
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{
                opacity: {
                  duration: tdur(ASK_T_HEADLINE),
                  delay: td(ASK_T_HEADLINE_DELAY),
                },
              }}
              className={`${mktSerifTitle} mx-auto max-w-2xl overflow-hidden text-balance text-2xl sm:text-4xl sm:leading-[1.12] md:text-[2.5rem]`}
            >
              {titleText}
            </motion.h1>
          ) : null}

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{
              opacity: 1,
              y: 0,
              marginTop: conversationActive ? 0 : 32,
            }}
            transition={{
              opacity: { delay: conversationActive ? 0 : 0.06, duration: 0.26, ease },
              y: { delay: conversationActive ? 0 : 0.06, duration: 0.26, ease },
              marginTop: {
                duration: tdur(ASK_T_COMPOSER),
                delay: conversationActive ? td(ASK_T_COMPOSER_DELAY) : 0,
                ease,
              },
            }}
            className={`mx-auto w-full max-w-2xl shrink-0 ${conversationActive ? 'bg-white pt-5 sm:pt-6' : 'pt-1'}`}
          >
            <div className="flex flex-col gap-1 overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-none">
              {attachments.length > 0 || pendingRecording ? (
                <div className="flex flex-wrap gap-1.5 px-2 pb-2 pt-2 sm:gap-2">
                  {pendingRecording ? (
                    <RecordingPendingChip
                      title={pendingRecording.title}
                      onRemove={() => setPendingRecording(null)}
                    />
                  ) : null}
                  {attachments.map((a) => (
                    <AttachmentChip
                      key={a.id}
                      item={a}
                      onOpen={() => setPreviewId(a.id)}
                      onRemove={() => removeAttachment(a.id)}
                    />
                  ))}
                </div>
              ) : null}

              <div>
                <span id={composerLimitDescId} className="sr-only">
                  Message limited to {MAX_MESSAGE_CHARS.toLocaleString()} characters.
                </span>
                <label htmlFor={composerId} className="sr-only">
                  Message to Paper
                </label>
                <div className="bg-white px-2 py-1">
                  <textarea
                    id={composerId}
                    ref={composerInputRef}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                    }}
                    onKeyDown={handleComposerKeyDown}
                    rows={1}
                    maxLength={MAX_MESSAGE_CHARS}
                    aria-describedby={composerLimitDescId}
                    inputMode="text"
                    autoComplete="off"
                    autoCorrect="on"
                    placeholder={PLACEHOLDER}
                    className="paper-composer-textarea paper-scrollbar-hidden m-0 block w-full min-h-0 resize-none overflow-y-auto break-words border-0 px-0 py-0 text-left font-sans text-xs leading-relaxed text-neutral-900 shadow-none ring-0 [scrollbar-gutter:stable] placeholder:text-neutral-400"
                  />
                </div>
              </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  multiple
                  accept={FILE_ACCEPT}
                  tabIndex={-1}
                  onChange={onFileInputChange}
                />

                <div className="flex w-full min-w-0 flex-row items-center justify-between gap-2 px-2 pb-1 pt-1">
                  <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
                  <motion.button
                    type="button"
                    disabled={attachments.length >= MAX_ATTACHMENTS}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-neutral-600 outline-none transition-colors active:bg-neutral-100 hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-neutral-300 [touch-action:manipulation] [-webkit-tap-highlight-color:transparent] enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:min-h-0 sm:min-w-0 sm:w-8"
                    title={
                      attachments.length >= MAX_ATTACHMENTS
                        ? `Up to ${MAX_ATTACHMENTS} files`
                        : 'Attach images, videos, PDF, Word, or Excel'
                    }
                    aria-label={
                      attachments.length >= MAX_ATTACHMENTS
                        ? `Maximum ${MAX_ATTACHMENTS} files reached`
                        : attachments.length > 0
                          ? `Attach files (${attachments.length} attached)`
                          : 'Attach files'
                    }
                    onClick={openFilePicker}
                    onMouseEnter={attachA.onEnter}
                    onMouseLeave={attachA.onLeave}
                    onTouchStart={(e) => {
                      if (e.touches.length) {
                        attachA.onEnter();
                      }
                    }}
                    onTouchEnd={attachA.onLeave}
                    onTouchCancel={attachA.onLeave}
                    whileTap={{ scale: 0.94 }}
                  >
                    <motion.span className="inline-flex text-neutral-600" initial="rest" animate={attachA.c} variants={toolbarIconMotion}>
                      <PaperclipGlyph />
                    </motion.span>
                  </motion.button>
                  {/*
                  <motion.button
                    type="button"
                    disabled
                    className="inline-flex h-10 w-10 shrink-0 cursor-not-allowed items-center justify-center rounded-md text-neutral-600 opacity-40 outline-none transition-colors sm:h-8 sm:min-h-0 sm:min-w-0 sm:w-8"
                    title="Coming soon"
                    aria-label="Add people — coming soon"
                  >
                    <span className="inline-flex text-neutral-600">
                      <UserPlusGlyph />
                    </span>
                  </motion.button>
                  */}
                  <motion.button
                    type="button"
                    aria-pressed={deepResearch}
                    className={`inline-flex max-w-[9.5rem] shrink-0 items-center truncate rounded-full border px-2 py-1 text-[11px] font-semibold leading-tight outline-none transition focus-visible:ring-2 focus-visible:ring-neutral-400 ${
                      deepResearch
                        ? 'border-neutral-900 bg-neutral-900 text-white shadow-none'
                        : 'border-neutral-200 bg-white text-neutral-700 shadow-sm hover:bg-neutral-50'
                    }`}
                    title={
                      deepResearch
                        ? 'Deep research on — planner + multiple web searches + summary'
                        : 'Turn on deep research (more thorough web lookups)'
                    }
                    aria-label={
                      deepResearch ? 'Deep research enabled — press to disable' : 'Deep research disabled — press to enable'
                    }
                    onClick={() => setDeepResearch((v) => !v)}
                    whileTap={{ scale: 0.97 }}
                  >
                    Deep research
                  </motion.button>
                </div>

                <motion.button
                  type="button"
                  disabled={agentBusy || outboundSending || historyLoading || threadRunning || (!draft.trim() && attachments.length === 0 && !pendingRecording)}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center self-auto rounded-md border-0 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 [touch-action:manipulation] [-webkit-tap-highlight-color:transparent] sm:h-9 sm:min-h-0 sm:min-w-0 sm:w-9 ${
                    agentBusy || outboundSending
                      ? 'cursor-not-allowed opacity-100'
                      : 'enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-40'
                  }`}
                  aria-busy={agentBusy || outboundSending}
                  aria-label={agentBusy || outboundSending ? 'Sending' : 'Send'}
                  title={agentBusy || outboundSending ? 'Sending…' : 'Send'}
                  onClick={() => {
                    void submitToAgent();
                  }}
                  onMouseEnter={() => {
                    if (!agentBusy && !outboundSending) void sendA.start('hover');
                  }}
                  onMouseLeave={() => {
                    void sendA.start('rest');
                  }}
                  onTouchStart={() => {
                    if (!agentBusy && !outboundSending) void sendA.start('hover');
                  }}
                  onTouchEnd={() => {
                    void sendA.start('rest');
                  }}
                  onTouchCancel={() => {
                    void sendA.start('rest');
                  }}
                  whileTap={{ scale: agentBusy || outboundSending ? 1 : 0.94 }}
                >
                  {agentBusy || outboundSending ? (
                    <span
                      className="inline-block size-[18px] shrink-0 rounded-full border-2 border-neutral-200 border-t-neutral-700 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : (
                    <motion.span className="inline-flex" initial="rest" animate={sendA} variants={sendIconMotion}>
                      <SendPaperPlaneIcon />
                    </motion.span>
                  )}
                </motion.button>
              </div>
              {agentError ? (
                <p className="px-1 pb-1 pt-2 text-xs text-red-700" role="alert">
                  {agentError}
                </p>
              ) : null}
            </div>
          </motion.div>

          {!conversationActive ? (
            <motion.ul
              initial="hidden"
              animate="show"
              variants={{
                hidden: { opacity: 0 },
                show: {
                  opacity: 1,
                  transition: { staggerChildren: 0.06, delayChildren: 0.12 },
                },
              }}
              transition={{ duration: tdur(ASK_T_SUGGEST), ease }}
              className="mx-auto mt-6 grid w-full max-w-2xl list-none grid-cols-1 gap-2 overflow-hidden text-left sm:grid-cols-2"
            >
              {SUGGESTIONS.map((s) => (
                <SuggestionRowItem key={s.id} s={s} onPick={onPickSuggestion} />
              ))}
            </motion.ul>
          ) : null}
        </div>
      </motion.section>
      {portalReady
        ? createPortal(
            <AttachmentPreviewModal
              item={previewId ? resolvePreviewAttachment(previewId) : null}
              onClose={() => setPreviewId(null)}
            />,
            document.body
          )
        : null}
    </div>
  );
}
