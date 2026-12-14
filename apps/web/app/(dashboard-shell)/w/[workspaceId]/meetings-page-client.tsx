'use client';

import { formatRecordingDurationLabel, resolveRecordingDurationSeconds } from '@/lib/recording-duration-label';
import type { RecordingListCursor, RecordingListItem } from '@/lib/recordings';
import { FilterIcon, type FilterIconHandle } from '@/components/dashboard/icons/filter-icon';
import { DeleteMeetingConfirmModal } from './delete-meeting-confirm-modal';
import { ShareRecordingModal } from './share-recording-modal';
import Link from 'next/link';
import { useMeetingsRecordingSearch } from '@/components/dashboard/meetings-recording-search-context';
import { useRecordingTipsPreference } from '@/hooks/use-recording-tips-preference';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

type DatePreset = 'any' | 'today' | '7d' | '14d' | '30d' | 'custom';
type DurationPreset = 'any' | 'lt60' | '60-300' | '300-900' | 'gt900';
type TranscriptFilterPreset = 'any' | 'with_transcript' | 'no_transcript';
type FilterCategory = 'hosted' | 'participants' | 'date' | 'duration';

const PARTICIPANT_AVATAR_TONES = ['bg-emerald-700', 'bg-sky-700', 'bg-violet-700', 'bg-amber-700'] as const;

function participantInitials(label: string): string {
  const p = label.trim();
  if (!p) return '?';
  if (p.includes('@')) return p.slice(0, 2).toUpperCase();
  const parts = p.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
  return p.slice(0, 2).toUpperCase();
}

function participantAvatarToneClass(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h + key.charCodeAt(i) * (i + 1)) % 997;
  return PARTICIPANT_AVATAR_TONES[h % PARTICIPANT_AVATAR_TONES.length]!;
}

const MEETINGS_PAGE_SIZE = 50;

function mergeRecordingsById(prev: RecordingListItem[], more: RecordingListItem[]): RecordingListItem[] {
  if (more.length === 0) return prev;
  const seen = new Set(prev.map((r) => r.id));
  const out = [...prev];
  for (const r of more) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

/** Refresh pass: replace items we already have with fresh copies; prepend new ones (first page). */
function refreshRecordingsWithFirstPage(
  prev: RecordingListItem[],
  firstPage: RecordingListItem[]
): RecordingListItem[] {
  if (firstPage.length === 0) return prev;
  const fresh = new Map(firstPage.map((r) => [r.id, r]));
  const prevIds = new Set(prev.map((r) => r.id));
  const added = firstPage.filter((r) => !prevIds.has(r.id));
  const updated = prev.map((r) => fresh.get(r.id) ?? r);
  return added.length > 0 ? [...added, ...updated] : updated;
}

function isInFlightRecording(r: RecordingListItem): boolean {
  return r.status === 'processing' || r.status === 'uploading';
}

/** While anything listed is processing/uploading, refetch the first page at this interval. */
const IN_FLIGHT_LIST_REFRESH_MS = 15_000;

type RecordingsPageResponse = {
  recordings: RecordingListItem[];
  nextCursor: RecordingListCursor | null;
  totalCount?: number;
};

function isRecordingsPageResponse(v: unknown): v is RecordingsPageResponse {
  return v != null && typeof v === 'object' && Array.isArray((v as { recordings?: unknown }).recordings);
}

/** Fetch the first page of both scopes; returns null on any failure. */
async function fetchFirstRecordingPages(
  workspaceId: string,
  q: string
): Promise<{ mine: RecordingsPageResponse; shared: RecordingsPageResponse } | null> {
  const base = `/api/recordings/${encodeURIComponent(workspaceId)}`;
  const mineParams = new URLSearchParams({ scope: 'mine', limit: String(MEETINGS_PAGE_SIZE) });
  const sharedParams = new URLSearchParams({ scope: 'shared', limit: String(MEETINGS_PAGE_SIZE) });
  if (q) {
    mineParams.set('q', q);
    sharedParams.set('q', q);
  }
  const [rm, rs] = await Promise.all([
    fetch(`${base}?${mineParams}`, { credentials: 'same-origin' }),
    fetch(`${base}?${sharedParams}`, { credentials: 'same-origin' }),
  ]);
  if (!rm.ok || !rs.ok) return null;
  const [jm, js] = await Promise.all([rm.json() as Promise<unknown>, rs.json() as Promise<unknown>]);
  if (!isRecordingsPageResponse(jm) || !isRecordingsPageResponse(js)) return null;
  return { mine: jm, shared: js };
}

type Props = {
  workspaceId: string;
  initialMineRecordings: RecordingListItem[];
  initialMineNextCursor: RecordingListCursor | null;
  initialMineTotalCount: number;
  initialSharedRecordings: RecordingListItem[];
  initialSharedNextCursor: RecordingListCursor | null;
  initialSharedTotalCount: number;
  hostDisplayName: string;
  hostEmail: string;
};

function titleForRecording(recording: RecordingListItem): string {
  return recording.title?.trim() || recording.sourceTabTitle?.trim() || 'Untitled meeting';
}

function recordingWorkspaceId(recording: RecordingListItem, pageWorkspaceId: string): string {
  return recording.workspaceId ?? pageWorkspaceId;
}

function recordedByLabel(recording: RecordingListItem): string | null {
  const name = recording.recordedByName?.trim();
  const email = recording.recordedByEmail?.trim();
  if (name) return name;
  if (email) return email;
  return null;
}

const subscribeNoop = () => () => {};

/**
 * Time zone for list dates: UTC during SSR and hydration (the server's zone is not the viewer's),
 * then the viewer's own zone once hydrated, so the markup matches and no mismatch is thrown.
 */
function useListTimeZone(): string | undefined {
  const hydrated = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
  return hydrated ? undefined : 'UTC';
}

function formatDate(ts: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(new Date(ts * 1000));
}

function formatTime(ts: number | null, timeZone?: string): string {
  if (!ts) return 'Time unavailable';
  return new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(ts * 1000));
}

function formatDuration(recording: RecordingListItem): string {
  const transcriptEndSec =
    recording.transcriptSegmentCount > 0 &&
    recording.transcriptEndMs != null &&
    recording.transcriptEndMs > 0
      ? recording.transcriptEndMs / 1000
      : null;
  const startedAt = recording.startedAt;
  const endedAt = recording.endedAt;
  const wallClockSec =
    startedAt != null && endedAt != null && endedAt > startedAt ? endedAt - startedAt : null;
  const resolved = resolveRecordingDurationSeconds({
    transcriptEndSec,
    wallClockSec,
    mediaSec: null,
  });
  if (resolved != null && resolved > 0) {
    return formatRecordingDurationLabel(resolved);
  }
  if (!startedAt || !endedAt || endedAt <= startedAt) return 'In progress';
  return formatRecordingDurationLabel(endedAt - startedAt);
}

function recordingDurationSec(r: RecordingListItem): number | null {
  const transcriptEndSec =
    r.transcriptSegmentCount > 0 && r.transcriptEndMs != null && r.transcriptEndMs > 0
      ? r.transcriptEndMs / 1000
      : null;
  const wallClockSec =
    r.startedAt != null && r.endedAt != null && r.endedAt > r.startedAt ? r.endedAt - r.startedAt : null;
  return resolveRecordingDurationSeconds({
    transcriptEndSec,
    wallClockSec,
    mediaSec: null,
  });
}

function ymdLocal(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts * 1000));
}

function applyMeetingFilters(
  items: RecordingListItem[],
  opts: {
    datePreset: DatePreset;
    customFrom: string;
    customTo: string;
    durationPreset: DurationPreset;
    transcriptFilter: TranscriptFilterPreset;
    selectedParticipantKeys: string[];
  }
): RecordingListItem[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return items.filter((r) => {
    const t = r.startedAt ?? r.createdAt;
    const segCount = Number(r.transcriptSegmentCount);

    if (opts.transcriptFilter === 'with_transcript' && !(Number.isFinite(segCount) && segCount > 0)) return false;
    if (opts.transcriptFilter === 'no_transcript' && Number.isFinite(segCount) && segCount > 0) return false;

    if (opts.selectedParticipantKeys.length > 0) {
      const labels = r.speakerLabels ?? [];
      const recLc = new Set(labels.map((l) => l.trim().toLowerCase()).filter((x) => x.length > 0));
      const any = opts.selectedParticipantKeys.some((k) => recLc.has(k));
      if (!any) return false;
    }

    if (opts.datePreset === 'today') {
      if (ymdLocal(t) !== ymdLocal(nowSec)) return false;
    } else if (opts.datePreset === '7d') {
      if (t < nowSec - 7 * 86400) return false;
    } else if (opts.datePreset === '14d') {
      if (t < nowSec - 14 * 86400) return false;
    } else if (opts.datePreset === '30d') {
      if (t < nowSec - 30 * 86400) return false;
    } else if (opts.datePreset === 'custom' && opts.customFrom && opts.customTo) {
      let fromT = Math.floor(new Date(`${opts.customFrom}T00:00:00`).getTime() / 1000);
      let toT = Math.floor(new Date(`${opts.customTo}T23:59:59`).getTime() / 1000);
      if (Number.isFinite(fromT) && Number.isFinite(toT) && fromT > toT) {
        const s = fromT;
        fromT = toT;
        toT = s;
      }
      if (Number.isFinite(fromT) && Number.isFinite(toT) && (t < fromT || t > toT)) return false;
    }

    const d = recordingDurationSec(r);
    if (opts.durationPreset !== 'any') {
      if (d == null || d <= 0) return false;
      if (opts.durationPreset === 'lt60' && d >= 60) return false;
      if (opts.durationPreset === '60-300' && (d < 60 || d >= 300)) return false;
      if (opts.durationPreset === '300-900' && (d < 300 || d >= 900)) return false;
      if (opts.durationPreset === 'gt900' && d < 900) return false;
    }

    return true;
  });
}

function groupByDay(
  recordings: RecordingListItem[],
  timeZone?: string
): Array<[string, RecordingListItem[]]> {
  const groups = new Map<string, RecordingListItem[]>();
  for (const recording of recordings) {
    const day = formatDate(recording.startedAt ?? recording.createdAt, timeZone);
    groups.set(day, [...(groups.get(day) ?? []), recording]);
  }
  return Array.from(groups.entries());
}

const MENU_WIDTH = 176;

function RecordingCardMenu(props: {
  allowMutate: boolean;
  onRequestShare: () => void;
  onRequestDelete: () => void;
  onRequestTitleEdit: () => void;
}) {
  const { allowMutate, onRequestShare, onRequestDelete, onRequestTitleEdit } = props;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ top: number; left: number } | null>(null);

  const measure = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.min(window.innerWidth - MENU_WIDTH - 8, Math.max(8, r.right - MENU_WIDTH));
    setPlacement({ top: r.bottom + 6, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    measure();
    const onScroll = () => measure();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, measure]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const n = e.target as Node;
      if (btnRef.current?.contains(n) || menuRef.current?.contains(n)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (!allowMutate) return null;

  const menu = open && placement ? (
    <div
      ref={menuRef}
      role="menu"
      style={{ position: 'fixed', top: placement.top, left: placement.left, width: MENU_WIDTH, zIndex: 10000 }}
      className="rounded-lg border border-neutral-200 bg-white py-1 shadow-lg"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        className="flex w-full cursor-pointer px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
        onClick={() => {
          setOpen(false);
          onRequestShare();
        }}
      >
        Share meeting
      </button>
      <button
        type="button"
        role="menuitem"
        className="flex w-full cursor-pointer px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
        onClick={() => {
          setOpen(false);
          onRequestTitleEdit();
        }}
      >
        Update title
      </button>
      <button
        type="button"
        role="menuitem"
        className="flex w-full cursor-pointer px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
        onClick={() => {
          setOpen(false);
          onRequestDelete();
        }}
      >
        Delete meeting
      </button>
    </div>
  ) : null;

  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        aria-label="Meeting actions"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="cursor-pointer rounded-md border-0 bg-transparent p-1 text-neutral-500 transition hover:bg-white hover:text-neutral-900"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>
      {typeof document !== 'undefined' && menu ? createPortal(menu, document.body) : null}
    </div>
  );
}

type MeetingsTab = 'shared' | 'mine';

export function MeetingsPageClient(props: Props) {
  const {
    workspaceId,
    initialMineRecordings,
    initialMineNextCursor,
    initialMineTotalCount,
    initialSharedRecordings,
    initialSharedNextCursor,
    initialSharedTotalCount,
    hostDisplayName,
    hostEmail,
  } = props;
  const [meetingsTab, setMeetingsTab] = useState<MeetingsTab>('mine');
  const [mineRecordings, setMineRecordings] = useState<RecordingListItem[]>(initialMineRecordings);
  const [mineNextCursor, setMineNextCursor] = useState<RecordingListCursor | null>(initialMineNextCursor);
  const [mineTotalCount, setMineTotalCount] = useState<number>(initialMineTotalCount);
  const [sharedRecordings, setSharedRecordings] = useState<RecordingListItem[]>(initialSharedRecordings);
  const [sharedNextCursor, setSharedNextCursor] = useState<RecordingListCursor | null>(initialSharedNextCursor);
  const [sharedTotalCount, setSharedTotalCount] = useState<number>(initialSharedTotalCount);
  const [loadingMore, setLoadingMore] = useState(false);
  const { debouncedRecordingSearch, setFiltersAnchorEl } = useMeetingsRecordingSearch();
  const recordings = meetingsTab === 'mine' ? mineRecordings : sharedRecordings;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterCategory, setFilterCategory] = useState<FilterCategory>('date');
  const [datePreset, setDatePreset] = useState<DatePreset>('any');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [durationPreset, setDurationPreset] = useState<DurationPreset>('any');
  const [transcriptFilter, setTranscriptFilter] = useState<TranscriptFilterPreset>('any');
  const [participantSearch, setParticipantSearch] = useState('');
  const [selectedParticipantKeys, setSelectedParticipantKeys] = useState<string[]>([]);
  const filtersWrapRef = useRef<HTMLDivElement>(null);
  const filterIconRef = useRef<FilterIconHandle | null>(null);
  const meetingsScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const skipSearchSyncRef = useRef(true);
  const [titleEditRecording, setTitleEditRecording] = useState<RecordingListItem | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [shareRecording, setShareRecording] = useState<RecordingListItem | null>(null);
  const [deleteConfirmRecording, setDeleteConfirmRecording] = useState<RecordingListItem | null>(null);
  const [deleteMeetingBusy, setDeleteMeetingBusy] = useState(false);
  const [deleteMeetingError, setDeleteMeetingError] = useState<string | null>(null);
  const [titleSaveBusy, setTitleSaveBusy] = useState(false);
  const [titleSaveError, setTitleSaveError] = useState<string | null>(null);
  const recordingTipsEnabled = useRecordingTipsPreference();

  const wireFiltersRef = useCallback(
    (el: HTMLDivElement | null) => {
      filtersWrapRef.current = el;
      setFiltersAnchorEl(el);
    },
    [setFiltersAnchorEl]
  );

  useEffect(() => {
    return () => setFiltersAnchorEl(null);
  }, [setFiltersAnchorEl]);

  const filterNavIds = useMemo(() => {
    const all: FilterCategory[] = ['hosted', 'participants', 'date', 'duration'];
    return meetingsTab === 'shared' ? all.filter((id) => id !== 'hosted') : all;
  }, [meetingsTab]);

  useEffect(() => {
    if (meetingsTab === 'shared' && filterCategory === 'hosted') {
      setFilterCategory('date');
    }
  }, [meetingsTab, filterCategory]);

  const participantOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of recordings) {
      for (const l of r.speakerLabels ?? []) {
        const t = l.trim();
        if (!t) continue;
        const k = t.toLowerCase();
        if (!m.has(k)) m.set(k, t);
      }
    }
    return [...m.entries()]
      .map(([key, display]) => ({ key, display }))
      .sort((a, b) => a.display.localeCompare(b.display));
  }, [recordings]);

  const participantOptionsFiltered = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    if (!q) return participantOptions;
    return participantOptions.filter((o) => o.display.toLowerCase().includes(q));
  }, [participantOptions, participantSearch]);

  const filteredRecordings = useMemo(
    () =>
      applyMeetingFilters(recordings, {
        datePreset,
        customFrom,
        customTo,
        durationPreset,
        transcriptFilter,
        selectedParticipantKeys,
      }),
    [recordings, datePreset, customFrom, customTo, durationPreset, transcriptFilter, selectedParticipantKeys]
  );

  const listTimeZone = useListTimeZone();
  const grouped = useMemo(
    () => groupByDay(filteredRecordings, listTimeZone),
    [filteredRecordings, listTimeZone]
  );

  const hasActiveFilters =
    datePreset !== 'any' ||
    durationPreset !== 'any' ||
    transcriptFilter !== 'any' ||
    selectedParticipantKeys.length > 0;

  const confirmDeleteMeeting = useCallback(async () => {
    const rec = deleteConfirmRecording;
    if (!rec) return;
    setDeleteMeetingBusy(true);
    setDeleteMeetingError(null);
    try {
      const rw = recordingWorkspaceId(rec, workspaceId);
      const res = await fetch(
        `/api/recordings/${encodeURIComponent(rw)}/${encodeURIComponent(rec.id)}`,
        { method: 'DELETE', credentials: 'same-origin' }
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
        setDeleteMeetingError(
          res.status === 403
            ? 'You do not have permission to delete this meeting.'
            : typeof j?.error === 'string' && j.error
              ? j.error
              : 'Could not delete the meeting. Try again.'
        );
        return;
      }
      if (meetingsTab === 'mine') {
        setMineRecordings((prev) => prev.filter((r) => r.id !== rec.id));
        setMineTotalCount((n) => Math.max(0, n - 1));
      } else {
        setSharedRecordings((prev) => prev.filter((r) => r.id !== rec.id));
        setSharedTotalCount((n) => Math.max(0, n - 1));
      }
      setDeleteConfirmRecording(null);
    } catch {
      setDeleteMeetingError('Network error. Try again.');
    } finally {
      setDeleteMeetingBusy(false);
    }
  }, [deleteConfirmRecording, workspaceId, meetingsTab]);

  const clearAllFilters = useCallback(() => {
    setDatePreset('any');
    setCustomFrom('');
    setCustomTo('');
    setDurationPreset('any');
    setTranscriptFilter('any');
    setSelectedParticipantKeys([]);
    setParticipantSearch('');
  }, []);

  useEffect(() => {
    if (titleEditRecording) {
      setTitleDraft(titleForRecording(titleEditRecording));
      setTitleSaveError(null);
    }
  }, [titleEditRecording]);

  useEffect(() => {
    if (!filtersOpen) return;
    const fn = (e: MouseEvent) => {
      if (!filtersWrapRef.current?.contains(e.target as Node)) setFiltersOpen(false);
    };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, [filtersOpen]);

  useEffect(() => {
    setMineRecordings(initialMineRecordings);
    setMineNextCursor(initialMineNextCursor);
    setMineTotalCount(initialMineTotalCount);
    setSharedRecordings(initialSharedRecordings);
    setSharedNextCursor(initialSharedNextCursor);
    setSharedTotalCount(initialSharedTotalCount);
  }, [
    initialMineRecordings,
    initialMineNextCursor,
    initialMineTotalCount,
    initialSharedRecordings,
    initialSharedNextCursor,
    initialSharedTotalCount,
  ]);

  /** Key of the list query currently on screen; async results for another key are dropped. */
  const listQueryKeyRef = useRef('');
  useEffect(() => {
    listQueryKeyRef.current = `${workspaceId}\n${debouncedRecordingSearch.trim()}`;
  }, [workspaceId, debouncedRecordingSearch]);

  useEffect(() => {
    if (skipSearchSyncRef.current) {
      skipSearchSyncRef.current = false;
      return;
    }
    let cancelled = false;
    void (async () => {
      const q = debouncedRecordingSearch;
      try {
        const pages = await fetchFirstRecordingPages(workspaceId, q);
        if (cancelled || !pages) return;
        const { mine: jm, shared: js } = pages;
        setMineRecordings(jm.recordings);
        setMineNextCursor(jm.nextCursor);
        if (typeof jm.totalCount === 'number') setMineTotalCount(jm.totalCount);
        setSharedRecordings(js.recordings);
        setSharedNextCursor(js.nextCursor);
        if (typeof js.totalCount === 'number') setSharedTotalCount(js.totalCount);
      } catch (e) {
        if (!cancelled) console.warn('[meetings] search refresh failed', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedRecordingSearch, workspaceId]);

  /** After sharing, refresh the rows on screen for the current search (keeps loaded pages). */
  const refreshListAfterShare = useCallback(async () => {
    const q = debouncedRecordingSearch;
    const key = `${workspaceId}\n${q.trim()}`;
    try {
      const pages = await fetchFirstRecordingPages(workspaceId, q);
      if (!pages || listQueryKeyRef.current !== key) return;
      setMineRecordings((prev) => refreshRecordingsWithFirstPage(prev, pages.mine.recordings));
      if (typeof pages.mine.totalCount === 'number') setMineTotalCount(pages.mine.totalCount);
      setSharedRecordings((prev) => refreshRecordingsWithFirstPage(prev, pages.shared.recordings));
      if (typeof pages.shared.totalCount === 'number') setSharedTotalCount(pages.shared.totalCount);
    } catch (e) {
      console.warn('[meetings] refresh after share failed', e);
    }
  }, [debouncedRecordingSearch, workspaceId]);

  const hasInFlightRecording = useMemo(
    () => mineRecordings.some(isInFlightRecording) || sharedRecordings.some(isInFlightRecording),
    [mineRecordings, sharedRecordings]
  );

  /** Keep processing/uploading rows fresh without a manual reload. */
  useEffect(() => {
    if (!hasInFlightRecording) return;
    let cancelled = false;
    let inFlight = false;
    const q = debouncedRecordingSearch;
    const key = `${workspaceId}\n${q.trim()}`;
    const id = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const pages = await fetchFirstRecordingPages(workspaceId, q);
          if (cancelled || !pages || listQueryKeyRef.current !== key) return;
          setMineRecordings((prev) => refreshRecordingsWithFirstPage(prev, pages.mine.recordings));
          if (typeof pages.mine.totalCount === 'number') setMineTotalCount(pages.mine.totalCount);
          setSharedRecordings((prev) => refreshRecordingsWithFirstPage(prev, pages.shared.recordings));
          if (typeof pages.shared.totalCount === 'number') setSharedTotalCount(pages.shared.totalCount);
        } catch {
          /* transient; next tick retries */
        } finally {
          inFlight = false;
        }
      })();
    }, IN_FLIGHT_LIST_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [hasInFlightRecording, workspaceId, debouncedRecordingSearch]);

  const loadMoreActiveScope = useCallback(async () => {
    const scope = meetingsTab === 'mine' ? 'mine' : 'shared';
    const cursor = scope === 'mine' ? mineNextCursor : sharedNextCursor;
    if (!cursor || loadingMore) return;
    const q = debouncedRecordingSearch.trim();
    const key = `${workspaceId}\n${q}`;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        scope,
        limit: String(MEETINGS_PAGE_SIZE),
        cursorTs: String(cursor.sortTs),
        cursorId: cursor.id,
      });
      if (q) params.set('q', q);
      const res = await fetch(`/api/recordings/${encodeURIComponent(workspaceId)}?${params}`, {
        credentials: 'same-origin',
      });
      if (!res.ok || listQueryKeyRef.current !== key) return;
      const data: unknown = await res.json();
      // Query changed while this page was loading: these rows belong to a different list.
      if (listQueryKeyRef.current !== key || !isRecordingsPageResponse(data)) return;
      if (scope === 'mine') {
        setMineRecordings((prev) => mergeRecordingsById(prev, data.recordings));
        setMineNextCursor(data.nextCursor);
        if (typeof data.totalCount === 'number') setMineTotalCount(data.totalCount);
      } else {
        setSharedRecordings((prev) => mergeRecordingsById(prev, data.recordings));
        setSharedNextCursor(data.nextCursor);
        if (typeof data.totalCount === 'number') setSharedTotalCount(data.totalCount);
      }
    } catch (e) {
      console.warn('[meetings] load more failed', e);
    } finally {
      setLoadingMore(false);
    }
  }, [meetingsTab, mineNextCursor, sharedNextCursor, workspaceId, debouncedRecordingSearch, loadingMore]);

  useEffect(() => {
    const root = meetingsScrollRef.current;
    const sentinel = loadMoreSentinelRef.current;
    const hasMore = meetingsTab === 'mine' ? mineNextCursor != null : sharedNextCursor != null;
    if (!root || !sentinel || !hasMore || loadingMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMoreActiveScope();
      },
      { root, rootMargin: '160px', threshold: 0 }
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [meetingsTab, mineNextCursor, sharedNextCursor, loadingMore, loadMoreActiveScope]);

  /**
   * Recording count label is intentionally hidden in the header (see render below).
   * The state + server `totalCount` plumbing is kept so we can resurrect the label with a
   * single line change once we settle on the right wording for the filtered case.
   */
  // const activeTotalCount = meetingsTab === 'mine' ? mineTotalCount : sharedTotalCount;
  // const displayedCount = hasActiveFilters ? filteredRecordings.length : activeTotalCount;
  // const recordingCountLabel = `${displayedCount} Recording${displayedCount === 1 ? '' : 's'}`;
  void mineTotalCount;
  void sharedTotalCount;

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="shrink-0 px-4 pt-5 sm:px-6 sm:pt-6 lg:px-8">
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setMeetingsTab('mine')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                meetingsTab === 'mine' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Recorded by me
            </button>
            <button
              type="button"
              onClick={() => setMeetingsTab('shared')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                meetingsTab === 'shared' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Shared with me
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* Recording count hidden by request — keep filters control as the only header chrome. */}
            {/* <span className="text-xs tabular-nums text-neutral-600">{recordingCountLabel}</span> */}
            <div ref={wireFiltersRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              onMouseEnter={() => filterIconRef.current?.startAnimation()}
              onMouseLeave={() => filterIconRef.current?.stopAnimation()}
              onFocus={() => filterIconRef.current?.startAnimation()}
              onBlur={() => filterIconRef.current?.stopAnimation()}
              className={`inline-flex items-center gap-1.5 rounded-md border-0 px-2 py-1 text-xs font-medium transition ${
                filtersOpen || hasActiveFilters
                  ? 'bg-neutral-100 text-neutral-900'
                  : 'bg-transparent text-neutral-700 hover:bg-neutral-100'
              }`}
              aria-expanded={filtersOpen}
            >
              <FilterIcon ref={filterIconRef} size={14} className="text-current" />
              Filters
            </button>
              {filtersOpen ? (
              <div className="absolute right-0 top-full z-50 mt-2 w-[min(100vw-2rem,28rem)] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl">
              <div className="flex max-h-[min(70vh,420px)]">
                <nav className="w-[42%] shrink-0 border-r border-neutral-100 bg-neutral-50/80 py-2 text-xs" aria-label="Filter categories">
                  {filterNavIds.map((id) => {
                    const label =
                      id === 'hosted'
                        ? 'Hosted by'
                        : id === 'participants'
                          ? 'Participants'
                          : id === 'date'
                            ? 'Date range'
                            : 'Duration';
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setFilterCategory(id)}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left transition ${
                          filterCategory === id ? 'bg-neutral-200/80 font-medium text-neutral-900' : 'text-neutral-700 hover:bg-white'
                        }`}
                      >
                        <span className="shrink-0 text-neutral-500" aria-hidden>
                          {id === 'hosted' ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="8" r="4" />
                              <path d="M4 20v-1a6 6 0 0116 0v1" strokeLinecap="round" />
                            </svg>
                          ) : id === 'participants' ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" strokeLinecap="round" />
                              <circle cx="9" cy="7" r="4" />
                              <path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" strokeLinecap="round" />
                            </svg>
                          ) : id === 'date' ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <rect x="3" y="4" width="18" height="18" rx="2" />
                              <path d="M16 2v4M8 2v4M3 10h18" strokeLinecap="round" />
                            </svg>
                          ) : (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="9" />
                              <path d="M12 7v5l3 3" strokeLinecap="round" />
                            </svg>
                          )}
                        </span>
                        {label}
                      </button>
                    );
                  })}
                </nav>
                <div className="min-w-0 flex-1 overflow-y-auto p-3 text-xs">
                  {filterCategory === 'hosted' ? (
                    <div className="space-y-2">
                      <p className="text-[11px] text-neutral-500">Meetings in this workspace are tied to your account.</p>
                      <label className="flex cursor-default items-center gap-2 rounded-md border border-neutral-100 bg-neutral-50 px-2 py-2">
                        <input type="checkbox" checked readOnly className="rounded border-neutral-300 accent-neutral-900" />
                        <span className="min-w-0">
                          <span className="font-medium text-neutral-900">{hostDisplayName}</span>
                          <span className="mt-0.5 block truncate text-[11px] text-neutral-500">{hostEmail}</span>
                        </span>
                      </label>
                    </div>
                  ) : null}
                  {filterCategory === 'participants' ? (
                    <div className="flex min-h-0 flex-col gap-2">
                      <div className="flex shrink-0 items-center gap-2 border-b border-neutral-100 pb-2">
                        <div className="relative min-w-0 flex-1">
                          <svg
                            className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            aria-hidden
                          >
                            <circle cx="11" cy="11" r="7" />
                            <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
                          </svg>
                          <input
                            type="search"
                            value={participantSearch}
                            onChange={(e) => setParticipantSearch(e.target.value)}
                            placeholder="Search participant"
                            className="w-full rounded-md border border-neutral-200 bg-white py-1.5 pl-8 pr-2 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none"
                            autoComplete="off"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={selectedParticipantKeys.length === 0}
                          onClick={() => setSelectedParticipantKeys([])}
                          className={`shrink-0 text-[11px] font-medium ${
                            selectedParticipantKeys.length > 0
                              ? 'cursor-pointer text-neutral-700 hover:underline'
                              : 'cursor-not-allowed text-neutral-300'
                          }`}
                        >
                          Clear all
                        </button>
                      </div>
                      <div className="max-h-[min(40vh,220px)] min-h-[100px] space-y-0.5 overflow-y-auto pr-0.5">
                        {participantOptionsFiltered.map((opt) => {
                          const checked = selectedParticipantKeys.includes(opt.key);
                          return (
                            <label
                              key={opt.key}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 hover:bg-neutral-50"
                            >
                              <span
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-white ${participantAvatarToneClass(opt.key)}`}
                              >
                                {participantInitials(opt.display)}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-900">{opt.display}</span>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedParticipantKeys((prev) =>
                                    prev.includes(opt.key) ? prev.filter((k) => k !== opt.key) : [...prev, opt.key]
                                  )
                                }
                                className="rounded border-neutral-300 accent-neutral-900"
                              />
                            </label>
                          );
                        })}
                      </div>
                      {participantOptions.length === 0 ? (
                        <p className="text-[11px] leading-snug text-neutral-500">
                          No speaker labels in transcripts yet. After transcription tags speakers, names appear here for filtering.
                        </p>
                      ) : null}
                      <fieldset className="mt-1 border-t border-neutral-100 pt-2">
                        <legend className="mb-1.5 text-[11px] font-medium text-neutral-600">Transcript</legend>
                        <div className="space-y-1">
                          {(
                            [
                              ['any', 'Any meeting'],
                              ['with_transcript', 'Has transcript'],
                              ['no_transcript', 'No transcript yet'],
                            ] as const
                          ).map(([val, lab]) => (
                            <label
                              key={val}
                              className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1 hover:bg-neutral-50"
                            >
                              <span className="text-neutral-800">{lab}</span>
                              <input
                                type="radio"
                                name="transcriptFilter"
                                checked={transcriptFilter === val}
                                onChange={() => setTranscriptFilter(val)}
                                className="accent-neutral-900"
                              />
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    </div>
                  ) : null}
                  {filterCategory === 'date' ? (
                    <fieldset className="space-y-1">
                      <legend className="sr-only">Date range</legend>
                      {(
                        [
                          ['any', 'Any time'],
                          ['today', 'Today'],
                          ['7d', 'Last 7 days'],
                          ['14d', 'Last 14 days'],
                          ['30d', 'Last 30 days'],
                        ] as const
                      ).map(([val, lab]) => (
                        <label key={val} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1.5 hover:bg-neutral-50">
                          <span className="text-neutral-800">{lab}</span>
                          <input
                            type="radio"
                            name="datePreset"
                            checked={datePreset === val}
                            onChange={() => {
                              setDatePreset(val);
                              setCustomFrom('');
                              setCustomTo('');
                            }}
                            className="accent-neutral-900"
                          />
                        </label>
                      ))}
                      <div className="my-2 border-t border-neutral-100 pt-2">
                        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1.5 hover:bg-neutral-50">
                          <span className="text-neutral-800">Custom range</span>
                          <input
                            type="radio"
                            name="datePreset"
                            checked={datePreset === 'custom'}
                            onChange={() => setDatePreset('custom')}
                            className="accent-neutral-900"
                          />
                        </label>
                        {datePreset === 'custom' ? (
                          <div className="mt-2 flex flex-col gap-2 pl-1">
                            <label className="flex flex-col gap-0.5 text-[11px] text-neutral-600">
                              From
                              <input
                                type="date"
                                value={customFrom}
                                onChange={(e) => setCustomFrom(e.target.value)}
                                className="rounded-md border border-neutral-200 px-2 py-1 text-xs text-neutral-900"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 text-[11px] text-neutral-600">
                              To
                              <input
                                type="date"
                                value={customTo}
                                onChange={(e) => setCustomTo(e.target.value)}
                                className="rounded-md border border-neutral-200 px-2 py-1 text-xs text-neutral-900"
                              />
                            </label>
                          </div>
                        ) : null}
                      </div>
                    </fieldset>
                  ) : null}
                  {filterCategory === 'duration' ? (
                    <fieldset className="space-y-1">
                      <legend className="sr-only">Duration</legend>
                      {(
                        [
                          ['any', 'Any length'],
                          ['lt60', 'Under 1 minute'],
                          ['60-300', '1–5 minutes'],
                          ['300-900', '5–15 minutes'],
                          ['gt900', 'Over 15 minutes'],
                        ] as const
                      ).map(([val, lab]) => (
                        <label key={val} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-1.5 hover:bg-neutral-50">
                          <span className="text-neutral-800">{lab}</span>
                          <input
                            type="radio"
                            name="duration"
                            checked={durationPreset === val}
                            onChange={() => setDurationPreset(val)}
                            className="accent-neutral-900"
                          />
                        </label>
                      ))}
                    </fieldset>
                  ) : null}
                </div>
              </div>
              <div className="border-t border-neutral-100 px-3 py-2">
                <button
                  type="button"
                  disabled={!hasActiveFilters}
                  onClick={clearAllFilters}
                  className={`text-xs font-medium ${hasActiveFilters ? 'cursor-pointer text-neutral-800 hover:underline' : 'cursor-not-allowed text-neutral-300'}`}
                >
                  Clear all filters
                </button>
              </div>
              </div>
            ) : null}
            </div>
          </div>
        </div>
      </div>

      <div
        ref={meetingsScrollRef}
        className="paper-scrollbar-hidden flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto px-4 pb-8 sm:px-6 lg:px-8"
      >
        {recordings.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-16">
            <p className="max-w-md text-center text-sm leading-relaxed text-neutral-600">
              {meetingsTab === 'shared'
                ? 'Nothing shared with you yet. When a teammate shares a meeting from Recorded by me, it will show up here.'
                : recordingTipsEnabled
                  ? 'No meetings have been recorded yet. Once the extension finishes a capture, it will appear here.'
                  : 'No meetings yet.'}
            </p>
          </div>
        ) : filteredRecordings.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-16">
            <p className="max-w-md text-center text-sm leading-relaxed text-neutral-600">
              No meetings match these filters.{' '}
              <button type="button" onClick={clearAllFilters} className="font-medium text-neutral-900 underline">
                Clear filters
              </button>
            </p>
          </div>
        ) : (
          <div className="space-y-9 pb-8 pt-8">
            {grouped.map(([day, items]) => (
              <section key={day}>
                <div className="mb-3 text-xs font-medium leading-snug text-neutral-500">
                  <h2 className="text-xs font-medium text-neutral-500">{day}</h2>
                </div>
                <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {items.map((recording) => {
                    const rw = recordingWorkspaceId(recording, workspaceId);
                    const meta = `${formatDate(recording.startedAt ?? recording.createdAt, listTimeZone)} · ${formatTime(recording.startedAt, listTimeZone)} · ${formatDuration(recording)}`;
                    const fromLabel = recordedByLabel(recording);
                    const detailHref = `/w/${encodeURIComponent(rw)}/recordings/${encodeURIComponent(recording.id)}`;
                    const showVideoPreview =
                      recording.captureMode === 'video' &&
                      recording.uploadedParts > 0 &&
                      (recording.status === 'ready' || recording.status === 'processing');
                    /**
                     * First frame only: part 0 is a complete WebM in every recording (standalone parts and
                     * legacy continuation streams alike), so it never needs the merged `/media` stream.
                     */
                    const partSrc = showVideoPreview
                      ? `/api/recordings/${encodeURIComponent(rw)}/${encodeURIComponent(recording.id)}/part/0`
                      : null;
                    const showStatusBadge = recording.status !== 'ready';
                    return (
                      <div
                        key={recording.id}
                        className="group grid aspect-square w-full min-w-0 grid-rows-[1fr_auto] overflow-hidden rounded-md border border-neutral-200 bg-white text-left transition hover:border-neutral-300"
                      >
                        <div className="relative min-h-0 w-full bg-neutral-100">
                          <Link
                            href={detailHref}
                            className="absolute inset-0 z-10"
                            aria-label={`Open ${titleForRecording(recording)}`}
                          />
                          {partSrc ? (
                            <video
                              src={partSrc}
                              muted
                              playsInline
                              preload="metadata"
                              className="pointer-events-none relative z-0 h-full w-full object-cover"
                              onError={(e) => {
                                (e.target as HTMLVideoElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <div className="pointer-events-none absolute inset-0 z-0 flex flex-col items-center justify-center gap-1 px-3 text-center text-neutral-400">
                              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden className="shrink-0 opacity-70">
                                <rect x="2" y="6" width="20" height="12" rx="2" />
                                <path d="M10 10l4 2-4 2v-4z" fill="currentColor" stroke="none" />
                              </svg>
                              <span className="shrink-0 text-[11px] font-medium text-neutral-500">Audio only</span>
                            </div>
                          )}
                          {showStatusBadge ? (
                            <div className="pointer-events-none absolute right-2 top-2 z-20">
                              <span className="rounded-md border border-neutral-200/90 bg-white/95 px-2 py-1 text-xs font-medium capitalize text-neutral-600 shadow-sm">
                                {recording.status}
                              </span>
                            </div>
                          ) : null}
                        </div>
                        <div className="flex min-w-0 flex-col gap-1.5 px-2 pb-2 pt-1.5">
                          <div className="flex min-w-0 items-center justify-between gap-2">
                            <Link
                              href={detailHref}
                              className="relative z-20 block min-w-0 max-w-full flex-1 overflow-hidden"
                            >
                              <span
                                className="block min-w-0 truncate text-sm font-semibold text-neutral-900"
                                title={titleForRecording(recording)}
                              >
                                {titleForRecording(recording)}
                              </span>
                              <span className="mt-1 block min-w-0 truncate text-xs leading-snug text-neutral-500" title={meta}>
                                {meta}
                              </span>
                              {fromLabel ? (
                                <span className="mt-1 block min-w-0 truncate text-[11px] text-neutral-500" title={`Recorded by ${fromLabel}`}>
                                  From {fromLabel}
                                </span>
                              ) : null}
                            </Link>
                            <RecordingCardMenu
                              allowMutate={meetingsTab === 'mine'}
                              onRequestShare={() => setShareRecording(recording)}
                              onRequestDelete={() => {
                                setDeleteMeetingError(null);
                                setDeleteConfirmRecording(recording);
                              }}
                              onRequestTitleEdit={() => setTitleEditRecording(recording)}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        {(meetingsTab === 'mine' ? mineNextCursor != null : sharedNextCursor != null) && recordings.length > 0 ? (
          <div
            ref={loadMoreSentinelRef}
            className="flex min-h-10 w-full shrink-0 flex-col items-center justify-center gap-1 py-6 text-[11px] text-neutral-500"
          >
            {loadingMore ? <span aria-live="polite">Loading more…</span> : null}
          </div>
        ) : null}
      </div>

      <DeleteMeetingConfirmModal
        open={deleteConfirmRecording != null}
        meetingTitle={deleteConfirmRecording ? titleForRecording(deleteConfirmRecording) : ''}
        busy={deleteMeetingBusy}
        error={deleteMeetingError}
        onClose={() => {
          if (!deleteMeetingBusy) setDeleteConfirmRecording(null);
        }}
        onConfirm={confirmDeleteMeeting}
      />

      {shareRecording != null && typeof document !== 'undefined' ? (
        <ShareRecordingModal
          workspaceId={recordingWorkspaceId(shareRecording, workspaceId)}
          recording={shareRecording}
          onClose={() => setShareRecording(null)}
          onShared={() => void refreshListAfterShare()}
        />
      ) : null}

      {titleEditRecording != null && typeof document !== 'undefined'
        ? createPortal(
            <div className="fixed inset-0 z-[10050] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="meeting-title-edit-heading">
              <button
                type="button"
                className="absolute inset-0 bg-black/40"
                aria-label="Close"
                onClick={() => setTitleEditRecording(null)}
              />
              <div className="relative w-full max-w-md rounded-xl border border-neutral-200 bg-white p-5 shadow-xl">
                <h2 id="meeting-title-edit-heading" className="text-sm font-semibold text-neutral-900">
                  Update title
                </h2>
                <label className="mt-3 block text-[11px] font-medium text-neutral-600" htmlFor="meeting-title-edit-input">
                  Meeting title
                </label>
                <input
                  id="meeting-title-edit-input"
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="mt-1 w-full rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-400 focus:outline-none"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setTitleEditRecording(null);
                  }}
                />
                {titleSaveError ? (
                  <p className="mt-2 text-xs text-red-600" role="alert">
                    {titleSaveError}
                  </p>
                ) : null}
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setTitleEditRecording(null)}
                    className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={titleSaveBusy}
                    onClick={() => {
                      const t = titleDraft.trim();
                      const rec = titleEditRecording;
                      if (!t || !rec || titleSaveBusy) return;
                      setTitleSaveBusy(true);
                      setTitleSaveError(null);
                      void (async () => {
                        try {
                          const rw = recordingWorkspaceId(rec, workspaceId);
                          const res = await fetch(
                            `/api/recordings/${encodeURIComponent(rw)}/${encodeURIComponent(rec.id)}/title`,
                            {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ title: t }),
                              credentials: 'same-origin',
                            }
                          );
                          if (!res.ok) {
                            setTitleSaveError(
                              res.status === 403
                                ? 'You do not have permission to rename this meeting.'
                                : 'Could not save the title. Try again.'
                            );
                            return;
                          }
                          const rename = (prev: RecordingListItem[]) =>
                            prev.map((r) => (r.id === rec.id ? { ...r, title: t } : r));
                          setMineRecordings(rename);
                          setSharedRecordings(rename);
                          setTitleEditRecording(null);
                        } catch {
                          setTitleSaveError('Network error. Try again.');
                        } finally {
                          setTitleSaveBusy(false);
                        }
                      })();
                    }}
                    className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {titleSaveBusy ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
