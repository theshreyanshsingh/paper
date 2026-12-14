'use client';

import { AiSummaryMarkdown } from '@/components/dashboard/ai-summary-markdown';
import { CopyIcon, type CopyIconHandle } from '@/components/dashboard/icons/copy-icon';
import { PencilIcon, type PencilIconHandle } from '@/components/dashboard/icons/pencil-icon';
import { RegenerateIcon, type RegenerateIconHandle } from '@/components/dashboard/icons/regenerate-icon';
import { SparklesIcon } from '@/components/dashboard/icons/sparkles-icon';
import type { RecordingCalendarEvent } from '@paper/shared';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { buildRecordingAttendeeLists } from '@/lib/recording-attendees';
import { formatRecordingDurationLabel, resolveRecordingDurationSeconds } from '@/lib/recording-duration-label';
import {
  normalizeSavedSummaryMarkdown,
  summaryHtmlToMarkdown,
  summaryMarkdownToHtml,
} from '@/lib/meeting-summary-editor';
import { omitEmptyStructuredSummarySections } from '@/lib/omit-empty-summary-sections';
import {
  isAiSummaryPending,
  isInFlightRecordingStatus,
  isTerminalRecordingStatus,
  recordingPollMode,
  type RecordingPollMode,
} from '@/lib/recording-poll';
import {
  DEFAULT_MEETING_LANGUAGE_ID,
  MEETING_LANGUAGE_OPTIONS,
  MEETING_LANGUAGE_STORAGE_KEY,
} from '@/lib/meeting-language-options';
import {
  coercePopupSttModelId,
  DEFAULT_STT_MODEL_ID,
  STT_MODEL_STORAGE_KEY,
} from '@/lib/stt-model-options';
import { RecordingAttendeesModal } from './recording-attendees-modal';
import { RecordingCalendarEventInfo } from './recording-calendar-event';
import { RecordingPlaybackBar, type RecordingPlaybackBarHandle } from './recording-playback-bar';
import { RecordingMomentsList } from './recording-moments-list';
import { momentsBySegment } from '@/lib/recording-moments';
import { RecordingReprocessModal } from './recording-reprocess-modal';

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
  /** When false, viewer may read media/transcript but must not edit or re-run STT. */
  canMutateRecording?: boolean;
  recordedByName?: string | null;
  recordedByEmail?: string | null;
  /** R2 key for `…/full.webm` when worker merge has finished. */
  mergedR2Key: string | null;
  mergedAt: number | null;
  mergeError: string | null;
  /** Optional: last pipeline error (STT/summary) when the backend exposes it. */
  lastError?: string | null;
  /** Optional: unix seconds of the last row update when the backend exposes it. */
  updatedAt?: number | null;
  summaryMarkdown?: string | null;
  /** Jobs: full transcript as raw markdown. */
  transcriptMarkdown?: string | null;
  /** Jobs: Fireflies-style AI meeting notes (raw markdown). */
  aiSummaryMarkdown?: string | null;
  participantEmails?: string[];
  /** Google Calendar event matched when the recording started (title and invitees; display only). */
  calendarEvent?: RecordingCalendarEvent | null;
  /** Server-persisted display locale (`recordings.ui_language_id`). */
  uiLanguageId?: string;
  /** Locales with a saved translation (`recording_language_variants`). */
  availableTranslationLocales?: string[];
  /** Moments marked while recording (extension 1.2.0+). */
  moments?: Array<{ id: string; offsetMs: number; label: string | null }>;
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

/** Otter-style metadata line: "Apr 26 at 7:35 pm" */
function formatShortSessionTime(seconds: number | null): string {
  if (!seconds) return '';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(seconds * 1000));
}

/** Transcript time span: for a single segment, STT often sets endMs to container length while speech is shorter. */
function transcriptDurationSeconds(row: Row): number | null {
  const segs = row.transcriptSegments;
  if (segs.length === 0) return null;
  const last = segs[segs.length - 1]!;
  if (!Number.isFinite(last.endMs)) return null;
  const endSec = Math.max(0, last.endMs / 1000);
  if (segs.length === 1) {
    const first = segs[0]!;
    const startMs = Number.isFinite(first.startMs) ? first.startMs : 0;
    const spanSec = Math.max(0, (last.endMs - startMs) / 1000);
    if (spanSec > 0.35 && spanSec < endSec * 0.82) {
      return spanSec;
    }
  }
  return endSec;
}

function wallClockDurationSeconds(startedAt: number | null, endedAt: number | null): number | null {
  if (startedAt == null || endedAt == null || endedAt <= startedAt) return null;
  return endedAt - startedAt;
}

/** Most specific backend error message for a recording, if any. */
function recordingErrorDetail(row: Row): string | null {
  const last = typeof row.lastError === 'string' ? row.lastError.trim() : '';
  if (last) return last;
  const merge = typeof row.mergeError === 'string' ? row.mergeError.trim() : '';
  return merge || null;
}

/** Plain-text status message when there are no transcript segments yet. */
function emptyTranscriptStatusText(row: Row): string {
  if (row.status === 'processing') {
    return 'Paper is re-running transcription. This page refreshes automatically.';
  }
  if (row.status === 'ready') {
    return 'No transcript text was produced for this recording.';
  }
  if (row.status === 'failed') {
    const detail = recordingErrorDetail(row);
    return `Transcription failed. Use Regenerate to try again.${detail ? ` (${detail})` : ''}`;
  }
  if (row.status === 'aborted') {
    return 'This recording was cancelled before it finished uploading.';
  }
  return 'Paper is still preparing the transcript. This page refreshes automatically while processing continues.';
}

function transcriptBullets(row: Row): string {
  if (row.transcriptSegments.length === 0) {
    return `*${emptyTranscriptStatusText(row)}*`;
  }
  return row.transcriptSegments.map((s) => `- ${s.text.replace(/\n+/g, ' ').trim()}`).join('\n');
}

/** Default summary markdown from transcript only; the "AI Summary" label is the tab, not an in-body heading. */
function buildSummaryMarkdown(row: Row): string {
  const bullets = transcriptBullets(row);
  if (row.transcriptSegments.length === 0) return bullets;
  return `${bullets}\n`;
}

function buildSummaryFromRow(row: Row): string {
  const saved = row.summaryMarkdown?.trim();
  const fromAi = row.aiSummaryMarkdown?.trim();
  const raw = saved
    ? saved
    : fromAi
      ? fromAi
      : buildSummaryMarkdown(row);
  /** Same normalization as Save so read/sync never shows duplicate summary heading blocks. */
  return normalizeSavedSummaryMarkdown(raw);
}

function formatTranscriptClock(ms: number): string {
  const s = Math.max(0, ms / 1000);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

function formatTranscriptRange(startMs: number, endMs: number): string {
  return `${formatTranscriptClock(startMs)} - ${formatTranscriptClock(endMs)}`;
}

function transcriptPlaceholderText(row: Row): string {
  if (row.transcriptSegments.length > 0) return '';
  return emptyTranscriptStatusText(row);
}

/** In-flight longer than this (no row activity) → "taking longer than expected" + allow Regenerate. */
const STUCK_RECORDING_AFTER_SEC = 15 * 60;
/** After this much continuous polling, slow the in-flight poll interval. */
const SLOW_POLL_AFTER_MS = 10 * 60 * 1000;
const FAST_POLL_MS = 2_000;
const SLOW_IN_FLIGHT_POLL_MS = 20_000;
const IDLE_POLL_MS = 8_000;
const MAX_ERROR_BACKOFF_MS = 60_000;

/**
 * Best available "last activity" timestamp (unix seconds) for stuck detection.
 * The lookup API has no `updatedAt` today, so fall back to merge/end/start/create times.
 */
function recordingLastActivitySec(row: Row): number {
  const candidates = [row.updatedAt, row.mergedAt, row.endedAt, row.startedAt, row.createdAt];
  let best = 0;
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c > best) best = c;
  }
  return best;
}

/** FNV-1a-ish hash so snapshot changes when any segment text changes (not only ids). */
function transcriptContentHash(segments: Row['transcriptSegments']): string {
  let h = 2166136261;
  for (let i = 0; i < segments.length; i++) {
    const t = segments[i]!.text;
    for (let j = 0; j < t.length; j++) {
      h ^= t.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
    h ^= 0x7f; // separator between segments
  }
  return (h >>> 0).toString(16);
}

/** Stable snapshot for polling: skip setRow + rerenders when nothing material changed. */
function recordingPollSnapshot(r: Row): string {
  const seg = r.transcriptSegments;
  let segIds = '';
  for (let i = 0; i < seg.length; i++) {
    const s = seg[i]!;
    segIds += `${s.id}\x1f${s.endMs}\x1e`;
  }
  return [
    r.status,
    String(r.uploadedParts),
    String(r.expectedParts ?? ''),
    String(r.startedAt ?? ''),
    String(r.endedAt ?? ''),
    String(r.mergedR2Key ?? ''),
    String(r.mergedAt ?? ''),
    String(seg.length),
    segIds,
    transcriptContentHash(seg),
    r.summaryMarkdown ?? '',
    r.transcriptMarkdown ?? '',
    r.aiSummaryMarkdown ?? '',
    String(r.canMutateRecording !== false),
    r.recordedByName ?? '',
    r.recordedByEmail ?? '',
    (r.participantEmails ?? []).join('\x1e'),
    r.calendarEvent ? JSON.stringify(r.calendarEvent) : '',
    r.uiLanguageId ?? '',
    (r.availableTranslationLocales ?? []).slice().sort().join('\x1e'),
    r.title ?? '',
    r.mergeError ?? '',
    r.lastError ?? '',
    String(r.updatedAt ?? ''),
  ].join('\x00');
}

type RecordingRowState = Row | null | false | 'accessDenied';

export function RecordingStatusClient(props: { workspaceId: string; recordingId: string }) {
  const { workspaceId, recordingId } = props;
  const { data: session } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [row, setRow] = useState<RecordingRowState>(null);
  const [attendeesOpen, setAttendeesOpen] = useState(false);
  const [reprocessOpen, setReprocessOpen] = useState(false);
  const [translateBusy, setTranslateBusy] = useState(false);
  const [regenerateSttBusy, setRegenerateSttBusy] = useState(false);
  const [recordingActionError, setRecordingActionError] = useState<string | null>(null);
  const [headerLangOverride, setHeaderLangOverride] = useState<string | null>(null);
  const [preferredSttModel, setPreferredSttModel] = useState<string>(DEFAULT_STT_MODEL_ID);
  const [preferredMeetingLanguage, setPreferredMeetingLanguage] = useState(DEFAULT_MEETING_LANGUAGE_ID);
  const [summaryEditing, setSummaryEditing] = useState(false);
  const [editorMountKey, setEditorMountKey] = useState(0);
  const [readSelection, setReadSelection] = useState<{ text: string; left: number; top: number } | null>(null);
  const [pollKick, setPollKick] = useState(0);
  /** Set when a poll fails (network / non-2xx other than auth); last good `row` is kept. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Unix seconds; ticks while in flight so the stuck banner can appear without a new poll result. */
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  /** Unix seconds when this client last queued a reprocess (row has no `updatedAt` yet). */
  const [regenerateRequestedAtSec, setRegenerateRequestedAtSec] = useState<number | null>(null);
  /**
   * The transcript is `ready` but the AI summary is still being written (see `isAiSummaryPending`),
   * as of the last poll. Editing or regenerating now would save or wipe the transcript fallback.
   */
  const [aiSummaryPending, setAiSummaryPending] = useState(false);
  const [recordingContentTab, setRecordingContentTab] = useState<'summary' | 'transcript'>('summary');
  const [editedSummary, setEditedSummary] = useState('');
  const summaryReadRef = useRef<HTMLDivElement>(null);
  const selectionPopoverRef = useRef<HTMLDivElement>(null);
  const summaryEditorRef = useRef<HTMLDivElement>(null);
  const openEditMarkdownRef = useRef('');
  /** Markdown shown before the current edit session; restored on Cancel. */
  const editSessionBaselineRef = useRef('');
  /**
   * After Cancel, block `row → setEditedSummary(buildSummaryFromRow)` while `row` is unchanged.
   * Root cause: the sync effect re-runs when `summaryEditing` flips to false; in React 18 Strict
   * Development that can run twice, and a second `setEditedSummary(buildSummaryFromRow(row)))`
   * can overwrite the baseline restored in the same tick — or re-merge markdown differently
   * than a single `normalize` pass, which looked like a duplicated summary. A time-based
   * suppress was brittle; gating on `recordingPollSnapshot` is correct: only re-sync from `row`
   * when the server snapshot actually changes.
   */
  const blockRowToEditedSummaryUntilSnapshotChangesRef = useRef(false);
  const rowSnapshotAtEditCloseRef = useRef('');
  const pencilIconRef = useRef<PencilIconHandle | null>(null);
  const regenerateIconRef = useRef<RegenerateIconHandle | null>(null);
  const copyIconRef = useRef<CopyIconHandle | null>(null);
  const playbackBarRef = useRef<RecordingPlaybackBarHandle>(null);
  const [playbackDurationSec, setPlaybackDurationSec] = useState<number | null>(null);
  const [hasRecordingVideo, setHasRecordingVideo] = useState(false);
  const summaryDirty = useRef(false);

  useEffect(() => {
    try {
      const s = localStorage.getItem(STT_MODEL_STORAGE_KEY);
      if (s?.trim()) {
        setPreferredSttModel(coercePopupSttModelId(s));
      }
      const lang = localStorage.getItem(MEETING_LANGUAGE_STORAGE_KEY);
      if (lang && MEETING_LANGUAGE_OPTIONS.some((m) => m.id === lang)) {
        setPreferredMeetingLanguage(lang);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const persistMeetingLanguage = useCallback((id: string) => {
    setPreferredMeetingLanguage(id);
    try {
      localStorage.setItem(MEETING_LANGUAGE_STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  const runRegenerateStt = useCallback(async (): Promise<boolean> => {
    setRecordingActionError(null);
    setRegenerateSttBusy(true);
    try {
      const res = await fetch(
        `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/reprocess`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ openRouterSttModel: preferredSttModel }),
          credentials: 'same-origin',
        }
      );
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        const msg =
          (typeof data.error === 'string' && data.error.trim()) ||
          (res.status === 502
            ? 'Could not queue transcription (502). Start apps/jobs (e.g. root `bun dev` or `bun run --cwd apps/jobs dev`) with PAPER_ENQUEUE_HTTP_PORT=8790 in .env so POST /enqueue is listening.'
            : `Could not regenerate transcript (${res.status}).`);
        setRecordingActionError(msg);
        console.warn('[regenerate-stt]', msg);
        setPollKick((k) => k + 1);
        return false;
      }
      setRegenerateRequestedAtSec(Math.floor(Date.now() / 1000));
      summaryDirty.current = false;
      setSummaryEditing(false);
      setHeaderLangOverride(null);
      setRow((r) => {
        if (r == null || r === false || r === 'accessDenied') return r;
        return {
          ...r,
          status: 'processing',
          transcriptSegments: [],
          summaryMarkdown: null,
          transcriptMarkdown: null,
          aiSummaryMarkdown: null,
          uiLanguageId: 'en-global',
          availableTranslationLocales: [],
        };
      });
      setPollKick((k) => k + 1);
      return true;
    } catch (e) {
      setRecordingActionError(
        e instanceof Error && e.message ? `Could not regenerate transcript: ${e.message}` : 'Could not regenerate transcript.'
      );
      setPollKick((k) => k + 1);
      return false;
    } finally {
      setRegenerateSttBusy(false);
    }
  }, [workspaceId, recordingId, preferredSttModel]);

  const setUiLanguageRemote = useCallback(
    async (languageId: string): Promise<boolean> => {
      setRecordingActionError(null);
      try {
        const res = await fetch(
          `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/ui-language`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ languageId }),
            credentials: 'same-origin',
          }
        );
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          const msg =
            (typeof data.error === 'string' && data.error.trim()) || `Could not update language (${res.status}).`;
          setRecordingActionError(msg);
          return false;
        }
        setPollKick((k) => k + 1);
        return true;
      } catch (e) {
        setRecordingActionError(e instanceof Error ? e.message : 'Request failed');
        return false;
      }
    },
    [workspaceId, recordingId]
  );

  const runTranslateLocale = useCallback(
    async (languageId: string): Promise<boolean> => {
      setRecordingActionError(null);
      setTranslateBusy(true);
      try {
        const res = await fetch(
          `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/translate`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ languageId }),
            credentials: 'same-origin',
          }
        );
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          const msg =
            (typeof data.error === 'string' && data.error.trim()) ||
            `Could not translate (${res.status}). Ensure the Worker has OPENROUTER_API_KEY.`;
          setRecordingActionError(msg);
          console.warn('[translate-locale]', msg);
          return false;
        }
        persistMeetingLanguage(languageId);
        summaryDirty.current = false;
        setSummaryEditing(false);
        setHeaderLangOverride(null);
        setPollKick((k) => k + 1);
        return true;
      } catch (e) {
        setRecordingActionError(
          e instanceof Error && e.message ? `Could not translate: ${e.message}` : 'Could not translate.'
        );
        return false;
      } finally {
        setTranslateBusy(false);
      }
    },
    [workspaceId, recordingId, persistMeetingLanguage]
  );

  /** `null` until a row is loaded; then the row's saved UI locale (or the default). */
  const rowUiLanguageId =
    row != null && row !== false && row !== 'accessDenied'
      ? (row.uiLanguageId ?? DEFAULT_MEETING_LANGUAGE_ID)
      : null;

  useEffect(() => {
    if (rowUiLanguageId == null) return;
    if (headerLangOverride) return;
    if (reprocessOpen) return;
    persistMeetingLanguage(rowUiLanguageId);
  }, [rowUiLanguageId, headerLangOverride, reprocessOpen, persistMeetingLanguage]);

  const resolvedMeetingLanguageId = useMemo(() => {
    const raw =
      headerLangOverride ??
      (row != null && row !== false && row !== 'accessDenied'
        ? (row.uiLanguageId ?? DEFAULT_MEETING_LANGUAGE_ID)
        : preferredMeetingLanguage);
    return MEETING_LANGUAGE_OPTIONS.some((m) => m.id === raw) ? raw : DEFAULT_MEETING_LANGUAGE_ID;
  }, [headerLangOverride, row, preferredMeetingLanguage]);

  const meetingLanguageLabel = useMemo(
    () =>
      MEETING_LANGUAGE_OPTIONS.find((m) => m.id === resolvedMeetingLanguageId)?.label ??
      resolvedMeetingLanguageId,
    [resolvedMeetingLanguageId]
  );

  const onHeaderLanguageChange = useCallback(
    async (e: ChangeEvent<HTMLSelectElement>) => {
      const L = e.target.value;
      if (row == null || row === false || row === 'accessDenied') return;
      persistMeetingLanguage(L);
      const available = row.availableTranslationLocales ?? [];
      if (available.includes(L)) {
        setHeaderLangOverride(null);
        await setUiLanguageRemote(L);
      } else {
        setHeaderLangOverride(L);
        setRecordingActionError(null);
        setReprocessOpen(true);
      }
    },
    [row, persistMeetingLanguage, setUiLanguageRemote]
  );

  const focusSummaryEditor = useCallback(() => {
    summaryEditorRef.current?.focus();
  }, []);

  const execInEditor = useCallback(
    (command: string, value?: string) => {
      focusSummaryEditor();
      try {
        document.execCommand(command, false, value);
      } catch {
        /* ignore */
      }
    },
    [focusSummaryEditor]
  );

  const insertSnippetInEditor = useCallback(
    (text: string) => {
      focusSummaryEditor();
      try {
        document.execCommand('insertText', false, text);
      } catch {
        /* ignore */
      }
    },
    [focusSummaryEditor]
  );

  useLayoutEffect(() => {
    if (!summaryEditing) return;
    const el = summaryEditorRef.current;
    if (!el) return;
    el.innerHTML = summaryMarkdownToHtml(openEditMarkdownRef.current);
  }, [summaryEditing, editorMountKey]);

  const onReadMouseUp = useCallback(() => {
    if (summaryEditing) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!text || !summaryReadRef.current?.contains(sel?.anchorNode ?? null)) {
      setReadSelection(null);
      return;
    }
    try {
      const r = sel!.getRangeAt(0).getBoundingClientRect();
      setReadSelection({ text, left: r.left + r.width / 2, top: r.top });
    } catch {
      setReadSelection(null);
    }
  }, [summaryEditing]);

  useEffect(() => {
    const clear = (e: MouseEvent) => {
      const t = e.target as Node;
      if (summaryReadRef.current?.contains(t) || selectionPopoverRef.current?.contains(t)) return;
      setReadSelection(null);
    };
    document.addEventListener('mousedown', clear);
    return () => document.removeEventListener('mousedown', clear);
  }, []);

  const transcriptFingerprint = useMemo(() => {
    if (row == null || row === false || row === 'accessDenied') return '';
    return row.transcriptSegments.map((s) => s.id).join('|');
  }, [row]);

  const prevTranscriptFingerprintRef = useRef('');

  useEffect(() => {
    summaryDirty.current = false;
    setAttendeesOpen(false);
    prevTranscriptFingerprintRef.current = '';
    blockRowToEditedSummaryUntilSnapshotChangesRef.current = false;
    rowSnapshotAtEditCloseRef.current = '';
    setRecordingActionError(null);
    setLoadError(null);
    setRegenerateRequestedAtSec(null);
    setAiSummaryPending(false);
  }, [workspaceId, recordingId]);

  useEffect(() => {
    if (row == null || row === false || row === 'accessDenied') return;
    if (summaryEditing) return;
    const snap = recordingPollSnapshot(row);
    if (blockRowToEditedSummaryUntilSnapshotChangesRef.current) {
      if (snap === rowSnapshotAtEditCloseRef.current) {
        if (!summaryDirty.current) {
          return;
        }
        blockRowToEditedSummaryUntilSnapshotChangesRef.current = false;
      } else {
        blockRowToEditedSummaryUntilSnapshotChangesRef.current = false;
      }
    }
    if (transcriptFingerprint !== prevTranscriptFingerprintRef.current) {
      prevTranscriptFingerprintRef.current = transcriptFingerprint;
      summaryDirty.current = false;
    }
    if (summaryDirty.current) return;
    setEditedSummary(buildSummaryFromRow(row));
  }, [row, transcriptFingerprint, summaryEditing]);

  const onHasVideoTrack = useCallback((v: boolean) => {
    setHasRecordingVideo((prev) => prev || v);
  }, []);

  const rowStatusForPoll =
    row != null && row !== false && row !== 'accessDenied' ? row.status : null;
  const rowInFlight = rowStatusForPoll != null && isInFlightRecordingStatus(rowStatusForPoll);

  /** Tick `nowSec` while in flight so the stuck banner appears even if polls return no changes. */
  useEffect(() => {
    if (!rowInFlight) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(id);
  }, [rowInFlight]);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let lastSnap = '';
    /** From the latest server row; drives the next poll delay. */
    let lastMode: RecordingPollMode | null = null;
    let consecutiveErrors = 0;
    const pollStartedAt = Date.now();

    const stopPolling = () => {
      if (timeoutId != null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const nextDelayMs = (): number => {
      if (consecutiveErrors > 0) {
        return Math.min(MAX_ERROR_BACKOFF_MS, 2_000 * 2 ** Math.min(consecutiveErrors, 5));
      }
      if (lastMode === 'inFlight') {
        return Date.now() - pollStartedAt > SLOW_POLL_AFTER_MS ? SLOW_IN_FLIGHT_POLL_MS : FAST_POLL_MS;
      }
      return IDLE_POLL_MS;
    };

    const scheduleNext = () => {
      if (cancelled) return;
      stopPolling();
      timeoutId = setTimeout(() => {
        timeoutId = null;
        void fetchOnce();
      }, nextDelayMs());
    };

    const url = `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}`;

    async function fetchOnce() {
      let data: Row;
      try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (cancelled) return;

        if (res.status === 401) {
          const cb =
            pathname && pathname.length > 0 ? pathname : `/w/${workspaceId}/recordings/${recordingId}`;
          router.replace(`/login?callbackUrl=${encodeURIComponent(cb)}`);
          setRow(false);
          stopPolling();
          return;
        }
        if (res.status === 403 || res.status === 404) {
          setRow('accessDenied');
          stopPolling();
          return;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        data = (await res.json()) as Row;
        if (cancelled) return;
        if (!data || typeof data !== 'object' || typeof data.status !== 'string') {
          throw new Error('Malformed response');
        }
      } catch (e) {
        if (cancelled) return;
        consecutiveErrors += 1;
        // Keep the last good row; surface a retryable error and back off.
        setLoadError(e instanceof Error && e.message ? e.message : 'Request failed');
        scheduleNext();
        return;
      }

      consecutiveErrors = 0;
      setLoadError(null);
      const polledAtSec = Math.floor(Date.now() / 1000);
      lastMode = recordingPollMode(data, polledAtSec);
      setAiSummaryPending(isAiSummaryPending(data, polledAtSec));

      const snap = recordingPollSnapshot(data);
      if (snap !== lastSnap) {
        lastSnap = snap;
        setRow(data);
      }

      // `ready` is not the end yet while the AI summary is still being written (phase 2 of the merge).
      if (lastMode === 'stop') {
        stopPolling();
        return;
      }
      scheduleNext();
    }

    void fetchOnce();

    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [workspaceId, recordingId, pollKick, pathname, router]);

  const retryLoad = useCallback(() => {
    setLoadError(null);
    setPollKick((k) => k + 1);
  }, []);

  useEffect(() => {
    setPlaybackDurationSec(null);
    setHasRecordingVideo(false);
    setRecordingContentTab('summary');
  }, [workspaceId, recordingId]);

  /**
   * Only a total covering every part: while parts play one at a time, the decoded sum is just the
   * parts played so far (e.g. 20 s of a 10 min meeting) and would override the wall-clock length in
   * the header and the playback bar's total.
   */
  const onPlaybackDurationResolved = useCallback((total: number, complete: boolean) => {
    if (!complete) return;
    setPlaybackDurationSec((prev) => (Object.is(prev, total) ? prev : total));
  }, []);

  const resolvedDurationSeconds = useMemo(() => {
    if (row == null || row === false || row === 'accessDenied') return null;
    const transcriptEndSec =
      row.transcriptSegments.length > 0 ? transcriptDurationSeconds(row) : null;
    const wallClockSec = wallClockDurationSeconds(row.startedAt, row.endedAt);
    const mediaSec = playbackDurationSec;
    return resolveRecordingDurationSeconds({
      transcriptEndSec,
      wallClockSec,
      mediaSec,
    });
  }, [row, playbackDurationSec]);

  const durationLabel = useMemo(() => {
    if (row == null || row === false || row === 'accessDenied') return null;
    if (resolvedDurationSeconds != null && resolvedDurationSeconds > 0) {
      return formatRecordingDurationLabel(resolvedDurationSeconds);
    }
    if (!isTerminalRecordingStatus(row.status)) return 'In progress';
    return null;
  }, [row, resolvedDurationSeconds]);

  const attendeeModel = useMemo(() => {
    if (row == null || row === false || row === 'accessDenied') return null;
    const canMutate = row.canMutateRecording !== false;
    const hostName = canMutate
      ? (session?.user?.name ?? session?.user?.email ?? 'You')
      : (row.recordedByName?.trim() || row.recordedByEmail || 'Teammate');
    return buildRecordingAttendeeLists({
      hostName,
      recordedByEmailLower: row.recordedByEmail?.trim().toLowerCase() ?? null,
      segments: row.transcriptSegments,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      participantEmails: row.participantEmails,
    });
  }, [row, session?.user?.name, session?.user?.email]);

  if (row === false) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 text-xs text-neutral-600 sm:px-6 lg:px-8">
        <p>Redirecting to sign in…</p>
      </div>
    );
  }
  if (row === 'accessDenied') {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 text-xs text-neutral-600 sm:px-6 lg:px-8">
        <p className="text-neutral-800">This recording isn’t available or you don’t have access to it.</p>
        <p className="mt-3">
          <Link href="/dashboard" className="font-medium text-neutral-900 underline underline-offset-2 hover:text-neutral-700">
            Go to dashboard
          </Link>
        </p>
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
        {loadError ? (
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-neutral-600" role="alert">
            <span>Couldn’t load this recording, retrying…</span>
            <button
              type="button"
              onClick={retryLoad}
              className="cursor-pointer rounded-md border border-neutral-200 px-2 py-0.5 font-medium text-neutral-800 hover:bg-neutral-100"
            >
              Retry
            </button>
          </div>
        ) : null}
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

  const canMutateRecording = row.canMutateRecording !== false;
  const ownerName = canMutateRecording
    ? (session?.user?.name ?? session?.user?.email ?? 'You')
    : (row.recordedByName?.trim() || row.recordedByEmail || 'Teammate');
  const shortWhen = formatShortSessionTime(row.startedAt ?? row.createdAt);
  const metaLine = [formatDetailTime(row.startedAt ?? row.createdAt), durationLabel].filter(Boolean).join(' · ');
  const recordingInFlight = isInFlightRecordingStatus(row.status);
  const recordingLooksStuck =
    recordingInFlight &&
    nowSec - Math.max(recordingLastActivitySec(row), regenerateRequestedAtSec ?? 0) > STUCK_RECORDING_AFTER_SEC;
  const summaryPendingTitle = 'Summary is still being written';

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-7xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      <header className="shrink-0 border-b border-neutral-200 pb-5">
        <div className="min-w-0 space-y-2">
          <h1
            className="truncate font-sans text-2xl font-semibold tracking-tight text-neutral-900 sm:text-[1.75rem] sm:leading-snug"
            title={`${titleForRow(row)} · ${metaLine}`}
          >
            {titleForRow(row)}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs leading-snug text-neutral-500">
              <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                {attendeeModel != null ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setAttendeesOpen(true)}
                      className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-2 py-1 text-left text-xs text-neutral-600 shadow-none outline-none ring-0 transition hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none active:shadow-none"
                      aria-label="View participants"
                      aria-expanded={attendeesOpen}
                    >
                      <span
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-emerald-800 text-[9px] font-semibold text-white"
                        aria-hidden
                      >
                        {ownerName.charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0 truncate font-medium">{ownerName}</span>
                      <svg
                        className="h-3 w-3 shrink-0 text-neutral-400"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                        aria-hidden
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    {attendeeModel.additionalCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setAttendeesOpen(true)}
                        className="cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-neutral-500 underline decoration-neutral-300 underline-offset-2 hover:text-neutral-800"
                      >
                        +{attendeeModel.additionalCount}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-emerald-800 text-[9px] font-semibold text-white"
                      aria-hidden
                    >
                      {ownerName.charAt(0).toUpperCase()}
                    </span>
                    <span className="text-xs font-medium text-neutral-600">{ownerName}</span>
                  </span>
                )}
              </span>
              {canMutateRecording ? (
                <label className="inline-flex max-w-[min(100%,16rem)] min-w-0 items-center gap-1">
                  <span className="sr-only">Meeting language</span>
                  <select
                    value={resolvedMeetingLanguageId}
                    onChange={onHeaderLanguageChange}
                    disabled={
                      translateBusy ||
                      regenerateSttBusy ||
                      aiSummaryPending ||
                      row.status === 'processing' ||
                      row.status === 'uploading'
                    }
                    className="max-w-full min-w-0 cursor-pointer truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-xs text-neutral-600 outline-none hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
                    aria-label="Meeting language"
                    title={aiSummaryPending ? summaryPendingTitle : 'Switch saved language or add a translation'}
                  >
                    {MEETING_LANGUAGE_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="inline-flex max-w-[min(100%,14rem)] items-center gap-0.5 px-2 py-1 text-xs text-neutral-500">
                  <span className="truncate">{meetingLanguageLabel}</span>
                </span>
              )}
              {shortWhen ? (
                <span className="inline-flex items-center gap-1.5 text-xs tabular-nums text-neutral-500">
                  <svg className="h-3 w-3 shrink-0 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  {shortWhen}
                </span>
              ) : null}
              {durationLabel ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-neutral-500">
                  <svg className="h-3 w-3 shrink-0 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {durationLabel}
                </span>
              ) : null}
            </div>
            {row.calendarEvent ? (
              <RecordingCalendarEventInfo
                event={row.calendarEvent}
                label={canMutateRecording ? 'From your calendar' : `From ${ownerName}’s calendar`}
              />
            ) : null}
        </div>

        <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-1.5" role="tablist" aria-label="Recording content">
            <button
              type="button"
              role="tab"
              id="recording-tab-summary"
              aria-selected={recordingContentTab === 'summary'}
              onClick={() => setRecordingContentTab('summary')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                recordingContentTab === 'summary'
                  ? 'bg-neutral-100 text-neutral-900'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              AI Summary
            </button>
            <button
              type="button"
              role="tab"
              id="recording-tab-transcript"
              aria-selected={recordingContentTab === 'transcript'}
              disabled={summaryEditing}
              onClick={() => setRecordingContentTab('transcript')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
                recordingContentTab === 'transcript'
                  ? 'bg-neutral-100 text-neutral-900'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Transcript
            </button>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {canMutateRecording ? (
              <>
                <motion.button
                  type="button"
                  onClick={() => {
                    const openEditor = () => {
                      if (summaryEditing) {
                        rowSnapshotAtEditCloseRef.current = recordingPollSnapshot(row);
                        blockRowToEditedSummaryUntilSnapshotChangesRef.current = true;
                        setEditedSummary(editSessionBaselineRef.current);
                        setSummaryEditing(false);
                        return;
                      }
                      const sessionMd = normalizeSavedSummaryMarkdown(editedSummary);
                      editSessionBaselineRef.current = sessionMd;
                      openEditMarkdownRef.current = sessionMd;
                      setEditorMountKey((k) => k + 1);
                      setSummaryEditing(true);
                    };
                    if (recordingContentTab === 'transcript') {
                      setRecordingContentTab('summary');
                      queueMicrotask(openEditor);
                      return;
                    }
                    openEditor();
                  }}
                  disabled={!summaryEditing && aiSummaryPending}
                  title={!summaryEditing && aiSummaryPending ? summaryPendingTitle : undefined}
                  className={`inline-flex cursor-pointer items-center rounded-md px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45 ${summaryEditing ? '' : 'gap-1'}`}
                  whileTap={{ scale: 0.98 }}
                  onMouseEnter={() => {
                    if (!summaryEditing && !aiSummaryPending) pencilIconRef.current?.startAnimation();
                  }}
                  onMouseLeave={() => pencilIconRef.current?.stopAnimation()}
                >
                  {summaryEditing ? null : <PencilIcon ref={pencilIconRef} size={14} className="text-neutral-600" />}
                  {summaryEditing ? 'Cancel' : 'Edit'}
                </motion.button>
                <motion.button
                  type="button"
                  title={
                    aiSummaryPending
                      ? summaryPendingTitle
                      : 'Re-run speech-to-text and regenerate the summary from the recording'
                  }
                  aria-label="Regenerate transcript and summary from recording"
                  aria-busy={regenerateSttBusy}
                  disabled={
                    regenerateSttBusy ||
                    translateBusy ||
                    summaryEditing ||
                    aiSummaryPending ||
                    (recordingInFlight && !recordingLooksStuck)
                  }
                  onClick={() => {
                    void runRegenerateStt();
                  }}
                  className="inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md px-2 py-1 text-neutral-700 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
                  whileTap={{ scale: 0.98 }}
                  onMouseEnter={() => {
                    if (!regenerateSttBusy && !translateBusy && !summaryEditing && !aiSummaryPending)
                      regenerateIconRef.current?.startAnimation();
                  }}
                  onMouseLeave={() => regenerateIconRef.current?.stopAnimation()}
                >
                  {regenerateSttBusy ? (
                    <span
                      className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-neutral-500 border-t-transparent"
                      aria-hidden
                    />
                  ) : (
                    <RegenerateIcon ref={regenerateIconRef} size={14} className="text-neutral-600" />
                  )}
                </motion.button>
              </>
            ) : null}
            <motion.button
              type="button"
              title={recordingContentTab === 'transcript' ? 'Copy transcript' : 'Copy summary'}
              aria-label={recordingContentTab === 'transcript' ? 'Copy transcript' : 'Copy summary'}
              onClick={() => {
                if (recordingContentTab === 'transcript') {
                  if (row.transcriptMarkdown?.trim()) {
                    void navigator.clipboard.writeText(row.transcriptMarkdown.trim());
                    return;
                  }
                  const lines = row.transcriptSegments.map(
                    (s) =>
                      `[${formatTranscriptRange(s.startMs, s.endMs)}] ${s.text.replace(/\n+/g, ' ').trim()}`
                  );
                  void navigator.clipboard.writeText(lines.join('\n').trimEnd());
                  return;
                }
                const plain =
                  summaryEditing && summaryEditorRef.current
                    ? summaryEditorRef.current.innerText
                    : (summaryReadRef.current?.innerText ?? '');
                void navigator.clipboard.writeText(plain.trimEnd());
              }}
              className="inline-flex cursor-pointer items-center justify-center rounded-md px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100"
              whileTap={{ scale: 0.98 }}
              onMouseEnter={() => copyIconRef.current?.startAnimation()}
              onMouseLeave={() => copyIconRef.current?.stopAnimation()}
            >
              <CopyIcon ref={copyIconRef} size={14} className="text-neutral-600" />
            </motion.button>
            {hasRecordingVideo ? (
              <button
                type="button"
                onClick={() => playbackBarRef.current?.openVideoOverlay()}
                className="inline-flex cursor-pointer items-center justify-center rounded-md px-2 py-1 text-neutral-700 transition hover:bg-neutral-100"
                aria-label="Show tab video"
                title="Show video"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <rect x="2" y="4" width="20" height="14" rx="2" />
                  <path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none" />
                </svg>
              </button>
            ) : null}
            <motion.button
              type="button"
              onClick={() => {
                router.push(
                  `/dashboard?attachRecording=${encodeURIComponent(recordingId)}&attachWorkspace=${encodeURIComponent(workspaceId)}`
                );
              }}
              className="inline-flex cursor-pointer items-center justify-center rounded-md px-2 py-1 text-neutral-800 transition hover:bg-neutral-100"
              title="Ask Paper about this meeting"
              aria-label="Ask Paper about this meeting"
              whileTap={{ scale: 0.98 }}
            >
              <SparklesIcon size={18} className="text-neutral-700" />
            </motion.button>
          </div>
        </div>
        {recordingActionError ? (
          <p className="mt-3 text-xs leading-relaxed text-red-600" role="alert">
            {recordingActionError}
          </p>
        ) : null}
        {loadError ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral-600" role="status">
            <span>Couldn’t refresh, retrying…</span>
            <button
              type="button"
              onClick={retryLoad}
              className="cursor-pointer rounded-md border border-neutral-200 px-2 py-0.5 font-medium text-neutral-800 hover:bg-neutral-100"
            >
              Retry
            </button>
          </div>
        ) : null}
        {recordingLooksStuck ? (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900" role="status">
            {row.status === 'uploading'
              ? 'Taking longer than expected — this recording hasn’t finished uploading.'
              : 'Taking longer than expected — transcription may be stuck.'}
            {canMutateRecording ? ' You can use Regenerate to try again.' : ''}
          </p>
        ) : null}
        {row.status === 'ready' && row.mergeError?.trim() ? (
          // Ready, but the AI summary was skipped (e.g. the workspace's OpenRouter key was refused).
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900" role="status">
            The AI summary wasn’t generated. {row.mergeError.trim()}
          </p>
        ) : null}
      </header>

      <div className="paper-scrollbar-hidden relative min-h-0 flex-1 overflow-y-auto pt-3">
        <section
          className="w-full min-w-0 max-w-none"
          role="tabpanel"
          aria-labelledby={
            summaryEditing || recordingContentTab === 'summary'
              ? 'recording-tab-summary'
              : 'recording-tab-transcript'
          }
        >
          {!summaryEditing ? <RecordingMomentsList moments={row.moments} segments={row.transcriptSegments} /> : null}
          {summaryEditing ? (
            <>
              <div
                ref={summaryEditorRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck
                className="paper-scrollbar-hidden min-h-[min(320px,45vh)] w-full max-w-none cursor-text rounded-md border-0 bg-transparent px-0 py-0 text-xs font-sans leading-relaxed text-neutral-800 outline-none selection:bg-amber-200/50 [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-neutral-200 [&_blockquote]:pl-3 [&_blockquote]:italic [&_h2]:mt-4 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-neutral-900 [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_pre]:my-2 [&_pre]:rounded-md [&_pre]:bg-neutral-100 [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-[11px] [&_strong]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
                aria-label="Edit AI summary"
              />
              <div className="fixed bottom-[calc(10.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-1 rounded-xl border border-neutral-200 bg-white px-2 py-2 shadow-lg">
                <button
                  type="button"
                  onClick={() => execInEditor('bold')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs font-bold text-neutral-800 hover:bg-neutral-100"
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('italic')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs italic text-neutral-800 hover:bg-neutral-100"
                >
                  I
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('strikeThrough')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs text-neutral-800 line-through hover:bg-neutral-100"
                >
                  S
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('formatBlock', 'h2')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs font-semibold text-neutral-800 hover:bg-neutral-100"
                >
                  H
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('insertUnorderedList')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs text-neutral-800 hover:bg-neutral-100"
                >
                  •
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('insertOrderedList')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs text-neutral-800 hover:bg-neutral-100"
                >
                  1.
                </button>
                <button
                  type="button"
                  onClick={() => execInEditor('formatBlock', 'blockquote')}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs text-neutral-800 hover:bg-neutral-100"
                >
                  &gt;
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippetInEditor('```\n')}
                  className="cursor-pointer rounded-md px-2 py-1 font-mono text-[10px] text-neutral-800 hover:bg-neutral-100"
                >
                  {'<>'}
                </button>
                <span className="mx-1 h-4 w-px bg-neutral-200" aria-hidden />
                <button
                  type="button"
                  onClick={() => {
                    rowSnapshotAtEditCloseRef.current = recordingPollSnapshot(row);
                    blockRowToEditedSummaryUntilSnapshotChangesRef.current = true;
                    setEditedSummary(editSessionBaselineRef.current);
                    setSummaryEditing(false);
                  }}
                  className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const el = summaryEditorRef.current;
                      if (!el) return;
                      const md = normalizeSavedSummaryMarkdown(summaryHtmlToMarkdown(el.innerHTML));
                      try {
                        const res = await fetch(
                          `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/summary`,
                          {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ summaryMarkdown: md }),
                            credentials: 'same-origin',
                          }
                        );
                        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
                        if (!res.ok || !data.ok) {
                          console.warn('[summary-save]', res.status);
                          setRecordingActionError(
                            (typeof data.error === 'string' && data.error.trim()) ||
                              `Could not save summary (${res.status}).`
                          );
                          return;
                        }
                      } catch (e) {
                        setRecordingActionError(
                          e instanceof Error && e.message
                            ? `Could not save summary: ${e.message}`
                            : 'Could not save summary.'
                        );
                        return;
                      }
                      setRecordingActionError(null);
                      summaryDirty.current = true;
                      setRow((r) =>
                        r != null && r !== false && r !== 'accessDenied' ? { ...r, summaryMarkdown: md } : r
                      );
                      setEditedSummary(md);
                      setSummaryEditing(false);
                    })();
                  }}
                  className="cursor-pointer rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-neutral-800"
                >
                  Save
                </button>
              </div>
            </>
            ) : recordingContentTab === 'transcript' ? (
            row.transcriptSegments.length === 0 && !row.transcriptMarkdown?.trim() ? (
              <p className="min-h-[min(120px,28vh)] text-xs italic leading-relaxed text-neutral-600">
                {transcriptPlaceholderText(row)}
              </p>
            ) : row.transcriptMarkdown?.trim() ? (
              <div className="min-h-[min(120px,28vh)] w-full max-w-none">
                <AiSummaryMarkdown
                markdown={omitEmptyStructuredSummarySections(
                  normalizeSavedSummaryMarkdown(row.transcriptMarkdown!)
                )}
              />
              </div>
            ) : (
              <ul className="m-0 min-h-[min(120px,28vh)] list-none space-y-3.5 p-0">
                {(() => {
                  const marked = momentsBySegment(row.moments, row.transcriptSegments);
                  return row.transcriptSegments.map((s) => (
                    <li
                      key={s.id}
                      className={`text-xs leading-relaxed text-neutral-800${
                        marked.has(s.id) ? ' -mx-1.5 rounded-md bg-amber-50 px-1.5 py-1' : ''
                      }`}
                    >
                      <span className="mr-2 inline-block min-w-[8.5rem] align-top font-mono text-[11px] tabular-nums text-neutral-500">
                        [{formatTranscriptRange(s.startMs, s.endMs)}]
                      </span>
                      {marked.has(s.id) ? (
                        <span className="mr-1.5 align-top text-[11px] font-semibold text-amber-800">Marked</span>
                      ) : null}
                      <span className="align-top">{s.text.replace(/\n+/g, ' ').trim()}</span>
                    </li>
                  ));
                })()}
              </ul>
            )
          ) : (
            <div
              ref={summaryReadRef}
              role="presentation"
              onMouseUp={onReadMouseUp}
              className="min-h-[min(120px,28vh)] w-full max-w-none selection:bg-amber-200/50"
            >
              <AiSummaryMarkdown
                markdown={omitEmptyStructuredSummarySections(
                  editedSummary.trim()
                    ? normalizeSavedSummaryMarkdown(editedSummary)
                    : '*Nothing here yet.*'
                )}
              />
            </div>
          )}
        </section>

        {readSelection && !summaryEditing && recordingContentTab === 'summary' ? (
          <div
            ref={selectionPopoverRef}
            className="fixed z-50 -translate-x-1/2 -translate-y-full"
            style={{ left: readSelection.left, top: readSelection.top - 6 }}
          >
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(readSelection.text);
                setReadSelection(null);
                window.getSelection()?.removeAllRanges();
              }}
              className="cursor-pointer rounded-md bg-white px-2 py-1 text-[11px] font-medium text-neutral-800 shadow-md hover:bg-neutral-100"
            >
              Copy
            </button>
          </div>
        ) : null}
      </div>

      <RecordingReprocessModal
        open={reprocessOpen}
        languageOptions={MEETING_LANGUAGE_OPTIONS}
        selectedLanguageId={preferredMeetingLanguage}
        onSelectLanguageId={persistMeetingLanguage}
        onClose={() => {
          setReprocessOpen(false);
          setHeaderLangOverride(null);
        }}
        busy={translateBusy}
        onTranslate={runTranslateLocale}
      />

      {attendeeModel != null ? (
        <RecordingAttendeesModal
          open={attendeesOpen}
          title={titleForRow(row)}
          subtitle={`${ownerName} · ${formatDetailTime(row.startedAt ?? row.createdAt)} · ${meetingLanguageLabel}`}
          invited={attendeeModel.invited}
          attended={attendeeModel.attended}
          onClose={() => setAttendeesOpen(false)}
        />
      ) : null}

      <RecordingPlaybackBar
        ref={playbackBarRef}
        workspaceId={workspaceId}
        recordingId={recordingId}
        partCount={Math.max(0, row.uploadedParts)}
        /** Fallback only (legacy continuation-fragment recordings); playback is per part. */
        mergedMediaUrl={
          row.mergedR2Key
            ? `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/media`
            : null
        }
        captureMode={row.captureMode}
        resolvedRecordingTotalSec={resolvedDurationSeconds}
        onPlaybackDurationResolved={onPlaybackDurationResolved}
        onHasVideoTrackChange={onHasVideoTrack}
      />

    </div>
  );
}
