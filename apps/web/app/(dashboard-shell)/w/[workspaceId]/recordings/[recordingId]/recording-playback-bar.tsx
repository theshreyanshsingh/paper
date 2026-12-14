'use client';

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const SPEED_STEPS = [1, 1.25, 1.5, 2] as const;

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * MediaRecorder WebM often reports `duration === Infinity` until `seekable` is populated; the header
 * scrubber used to stay at "—" because we only trusted `duration`.
 */
function readMediaDurationSeconds(el: HTMLMediaElement): number | null {
  const d = el.duration;
  if (Number.isFinite(d) && d > 0 && d !== Infinity) {
    return d;
  }
  try {
    if (el.seekable && el.seekable.length > 0) {
      const end = el.seekable.end(el.seekable.length - 1);
      if (Number.isFinite(end) && end > 0) {
        return end;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

function partIndexFromVideoSrc(el: HTMLVideoElement): number | null {
  const u = el.currentSrc || el.src || '';
  const m = u.match(/\/part\/(\d+)(?:\?|#|$)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function partPath(workspaceId: string, recordingId: string, i: number): string {
  return `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/part/${i}`;
}

/**
 * Length of one extension part (`CHUNK_MS` in apps/extension/src/offscreen/index.ts). MediaRecorder
 * WebM reports `duration === Infinity` until a part has played to the end, so parts that have not
 * been decoded yet are placed on the timeline with this length; that is what lets the scrubber seek
 * into parts that have not loaded.
 */
const NOMINAL_PART_SECONDS = 20;

/** EBML magic: the first four bytes of every WebM file. */
const WEBM_EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3] as const;

/**
 * Whether a part begins with its own WebM header. Since the extension started a new MediaRecorder
 * per part (commit 52c8b41, 2026-05-14), every part is a standalone WebM. Older recordings uploaded
 * continuation fragments of one stream: only part 0 has a header, so later parts cannot play alone.
 * Reads only the first bytes, then cancels. Returns null when the part could not be read.
 */
async function partStartsWithWebmHeader(url: string, signal: AbortSignal): Promise<boolean | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const head: number[] = [];
    try {
      while (head.length < WEBM_EBML_MAGIC.length) {
        const { done, value } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length && head.length < WEBM_EBML_MAGIC.length; i++) {
          head.push(value[i]);
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    if (head.length < WEBM_EBML_MAGIC.length) return null;
    return WEBM_EBML_MAGIC.every((b, i) => head[i] === b);
  } catch {
    return null;
  }
}

export type RecordingPlaybackBarHandle = {
  openVideoOverlay: () => void;
};

type Props = {
  workspaceId: string;
  recordingId: string;
  partCount: number;
  /**
   * `/media` once the recording is finalized: the worker concatenates every part byte-for-byte.
   * Only a fallback. Parts are standalone WebM files now, and a browser stops playing a byte-concat
   * of those after the first file, so playback goes part by part. The merged stream is used only
   * when the parts cannot play alone (legacy continuation fragments, see `partStartsWithWebmHeader`)
   * or when there are no parts to list.
   */
  mergedMediaUrl: string | null;
  captureMode: string;
  /**
   * Same seconds as the page header duration (`resolveRecordingDurationSeconds` on the client).
   * Fills the scrubber total when decoded WebM metadata is missing or under-reports (chunked parts).
   */
  resolvedRecordingTotalSec: number | null;
  /** Current playback position in seconds across all parts (for anchoring comments). */
  onPlaybackPosition?: (globalSeconds: number) => void;
  /** Fired when best-known total length changes (from decoded media). */
  onPlaybackDurationResolved?: (totalSeconds: number, allPartsKnown: boolean) => void;
  /** When the current part reports a non-zero video size (tab/screen capture), not only audio-in-WebM. */
  onHasVideoTrackChange?: (hasVideo: boolean) => void;
};

const RecordingPlaybackBarInner = forwardRef<RecordingPlaybackBarHandle, Props>(function RecordingPlaybackBar(
  props,
  ref
) {
  const {
    workspaceId,
    recordingId,
    partCount: uploadedChunks,
    mergedMediaUrl,
    captureMode,
    resolvedRecordingTotalSec,
    onPlaybackPosition,
    onPlaybackDurationResolved,
    onHasVideoTrackChange,
  } = props;
  const sourceKey = `${workspaceId}\0${recordingId}`;
  /** `sourceKey` of a recording whose part 1 was read and starts with its own WebM header. */
  const [standalonePartsKey, setStandalonePartsKey] = useState<string | null>(null);
  /** `sourceKey` of a recording that plays the merged stream because its parts cannot play alone. */
  const [mergedFallbackKey, setMergedFallbackKey] = useState<string | null>(null);
  /**
   * Per-part playback by default (standalone WebM parts on one shared timeline). The merged stream
   * plays as a single segment only for legacy continuation-fragment recordings, or when no parts
   * are listed.
   */
  const playMerged =
    mergedMediaUrl != null && (uploadedChunks <= 0 || mergedFallbackKey === sourceKey);
  const nParts = playMerged ? 1 : uploadedChunks;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const getMedia = useCallback((): HTMLVideoElement | null => videoRef.current, []);
  const pendingSeekInPartRef = useRef<number | null>(null);
  /** Last position across all parts seen in `timeupdate` (carried over when switching to merged). */
  const lastGlobalPositionRef = useRef(0);
  const [partIndex, setPartIndex] = useState(0);
  /** Decoded length per part; a missing or NaN entry means not known yet. */
  const [durations, setDurations] = useState<number[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [paused, setPaused] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [videoOverlayOpen, setVideoOverlayOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  /** First paint uses inline `<video>`; after hydration we portal — fresh element must re-apply `src`. */
  const hydratedAttachOnceRef = useRef(false);
  const everHadVideoTrackRef = useRef(false);
  const lastDurationReport = useRef<{ seconds: number; complete: boolean } | null>(null);
  const mediaSrcKeyRef = useRef('');
  /** Part index last assigned in the `src` effect (more reliable than parsing `currentSrc` for advance logic). */
  const mediaPartIndexRef = useRef(0);
  /** One-shot guard so `timeupdate` and `ended` do not both advance the same part. */
  const partAdvanceFromTimeupdateRef = useRef(false);
  /** Latest decoded length from the media element (single-part: stable total for slider + right clock). */
  const [liveDecodedDuration, setLiveDecodedDuration] = useState<number | null>(null);

  const partUrl = useCallback(
    (i: number) => {
      if (playMerged && mergedMediaUrl) {
        return mergedMediaUrl;
      }
      return partPath(workspaceId, recordingId, i);
    },
    [workspaceId, recordingId, playMerged, mergedMediaUrl]
  );

  /**
   * Not keyed on `mergedMediaUrl`: it appearing at finalize does not change what plays, and the
   * switch to the merged stream (`fallBackToMerged`) carries the position over itself.
   */
  useEffect(() => {
    setPartIndex(0);
    setDurations([]);
    setCurrentTime(0);
    setPaused(true);
    pendingSeekInPartRef.current = null;
    lastGlobalPositionRef.current = 0;
    lastDurationReport.current = null;
    mediaSrcKeyRef.current = '';
    mediaPartIndexRef.current = 0;
    partAdvanceFromTimeupdateRef.current = false;
    everHadVideoTrackRef.current = false;
    setHasVideoTrack(false);
    setVideoOverlayOpen(false);
    setLiveDecodedDuration(null);
  }, [workspaceId, recordingId, uploadedChunks]);

  /** Switch to the merged stream and resume at `atSec` (the merged timeline equals the parts' timeline). */
  const fallBackToMerged = useCallback(
    (atSec: number, resume: boolean) => {
      if (mergedMediaUrl == null || mergedFallbackKey === sourceKey) return;
      pendingSeekInPartRef.current = atSec > 0.25 ? atSec : null;
      partAdvanceFromTimeupdateRef.current = false;
      lastDurationReport.current = null;
      setMergedFallbackKey(sourceKey);
      setPartIndex(0);
      setDurations([]);
      setCurrentTime(0);
      setLiveDecodedDuration(null);
      setPaused(!resume);
    },
    [mergedMediaUrl, mergedFallbackKey, sourceKey]
  );
  const fallBackToMergedRef = useRef(fallBackToMerged);
  useEffect(() => {
    fallBackToMergedRef.current = fallBackToMerged;
  }, [fallBackToMerged]);

  /**
   * Finalized multi-part recording: read the start of part 1 to tell standalone parts (play per
   * part) from legacy continuation fragments (only the merged stream plays). Part 0 is a complete
   * WebM in both formats and is the start of the merged stream, so playback can begin on part 0
   * while this runs. If the probe cannot read part 1, `onMediaError` falls back instead.
   */
  useEffect(() => {
    if (mergedMediaUrl == null || uploadedChunks <= 1) return;
    const key = `${workspaceId}\0${recordingId}`;
    const ac = new AbortController();
    void partStartsWithWebmHeader(partPath(workspaceId, recordingId, 1), ac.signal).then((hasHeader) => {
      if (ac.signal.aborted || hasHeader == null) return;
      if (hasHeader) {
        setStandalonePartsKey(key);
        return;
      }
      const el = videoRef.current;
      fallBackToMergedRef.current(lastGlobalPositionRef.current, el != null && !el.paused);
    });
    return () => ac.abort();
  }, [workspaceId, recordingId, mergedMediaUrl, uploadedChunks]);

  useEffect(() => {
    if (hydrated && !hydratedAttachOnceRef.current) {
      hydratedAttachOnceRef.current = true;
      mediaSrcKeyRef.current = '';
    }
  }, [hydrated]);

  useEffect(() => {
    const el = getMedia();
    if (!el || nParts <= 0) return;
    const path = partUrl(partIndex);
    const key = `${workspaceId}\0${recordingId}\0${partIndex}\0${path}`;
    if (mediaSrcKeyRef.current === key) {
      return;
    }
    mediaSrcKeyRef.current = key;
    partAdvanceFromTimeupdateRef.current = false;
    mediaPartIndexRef.current = partIndex;
    el.src = path;
    el.load();
  }, [hydrated, nParts, partIndex, partUrl, getMedia, workspaceId, recordingId]);

  useEffect(() => {
    setCurrentTime(0);
  }, [partIndex]);

  useEffect(() => {
    const el = getMedia();
    if (!el || nParts <= 0) return;
    if (pendingSeekInPartRef.current == null) return;

    /**
     * Seek as soon as metadata is in. Do not wait for a finite `duration`: MediaRecorder parts report
     * `Infinity` until played through, which used to drop the in-part offset of a cross-part seek.
     * The ref is cleared only once applied, so a re-run of this effect (e.g. `paused` changing while
     * the part loads) does not lose the seek.
     */
    const tryApply = () => {
      const pending = pendingSeekInPartRef.current;
      if (pending == null) return true;
      if (el.readyState < HTMLMediaElement.HAVE_METADATA) return false;
      pendingSeekInPartRef.current = null;
      el.currentTime = pending;
      if (!paused) {
        void el.play().catch(() => setPaused(true));
      }
      return true;
    };

    if (tryApply()) {
      return;
    }

    const onMeta = () => {
      if (tryApply()) {
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('progress', onMeta);
      }
    };
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('progress', onMeta);
    return () => {
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('progress', onMeta);
    };
  }, [partIndex, nParts, paused, getMedia]);

  const totalHintSec =
    resolvedRecordingTotalSec != null &&
    Number.isFinite(resolvedRecordingTotalSec) &&
    resolvedRecordingTotalSec > 0
      ? resolvedRecordingTotalSec
      : null;

  /**
   * Per-part lengths on the shared timeline: decoded length when known, else an estimate. Estimate:
   * a full part each, the last one taking what is left of the header total. When the header total
   * is too short for full parts (legacy recordings used 4 s fragments), the unknown parts share what
   * is left of it evenly. Single-segment playback (merged stream or one part) has nothing to
   * estimate and keeps NaN for unknown.
   */
  const timelineDurations = useMemo(() => {
    const known = (i: number): number | null => {
      const d = durations[i];
      return Number.isFinite(d) && d > 0 ? d : null;
    };
    if (nParts <= 1) {
      return Array.from({ length: Math.max(0, nParts) }, (_, i) => known(i) ?? Number.NaN);
    }
    const out = Array.from({ length: nParts }, (_, i) => known(i) ?? NOMINAL_PART_SECONDS);
    let knownSum = 0;
    let unknownCount = 0;
    for (let i = 0; i < nParts; i++) {
      const d = known(i);
      if (d != null) knownSum += d;
      else unknownCount += 1;
    }
    if (totalHintSec == null || unknownCount === 0) return out;
    const last = nParts - 1;
    let beforeLast = 0;
    for (let i = 0; i < last; i++) beforeLast += out[i];
    if (known(last) == null && totalHintSec - beforeLast > 0) {
      out[last] = Math.min(NOMINAL_PART_SECONDS, Math.max(0.5, totalHintSec - beforeLast));
    } else if (totalHintSec > knownSum) {
      const each = Math.min(NOMINAL_PART_SECONDS, Math.max(0.5, (totalHintSec - knownSum) / unknownCount));
      for (let i = 0; i < nParts; i++) {
        if (known(i) == null) out[i] = each;
      }
    }
    return out;
  }, [durations, nParts, totalHintSec]);

  const timelineTotal = useMemo(() => {
    let t = 0;
    for (const d of timelineDurations) {
      if (!Number.isFinite(d)) return Number.NaN;
      t += d;
    }
    return t;
  }, [timelineDurations]);

  const sumBefore = useMemo(() => {
    let t = 0;
    for (let i = 0; i < partIndex; i++) {
      const d = timelineDurations[i];
      if (Number.isFinite(d)) t += d;
    }
    return t;
  }, [timelineDurations, partIndex]);

  const totalDuration = useMemo(() => {
    if (nParts <= 0) return Number.NaN;
    let t = 0;
    for (let i = 0; i < nParts; i++) {
      const d = durations[i];
      if (!Number.isFinite(d)) return Number.NaN;
      t += d;
    }
    return t;
  }, [durations, nParts]);

  const knownDurationSum = useMemo(() => {
    let t = 0;
    for (const d of durations) {
      if (Number.isFinite(d)) t += d;
    }
    return t;
  }, [durations]);

  const allPartsHaveDuration = useMemo(() => {
    if (nParts <= 0) return false;
    for (let i = 0; i < nParts; i++) {
      if (!Number.isFinite(durations[i])) return false;
    }
    return true;
  }, [durations, nParts]);

  /**
   * Slider / seek use estimated part lengths (multi-part) or partial sums so controls work before
   * every part has reported duration.
   */
  const sliderTotalDuration = useMemo(() => {
    if (nParts <= 0) return Number.NaN;
    if (allPartsHaveDuration && Number.isFinite(totalDuration) && totalDuration > 0) return totalDuration;
    if (nParts > 1 && Number.isFinite(timelineTotal) && timelineTotal > 0) return timelineTotal;
    if (knownDurationSum > 0) return knownDurationSum;
    return Number.NaN;
  }, [nParts, allPartsHaveDuration, totalDuration, timelineTotal, knownDurationSum]);

  /**
   * Prefer decoded media when it matches resolved length; when metadata under-reports (typical for
   * MediaRecorder chunks), use the same resolved total as the header so the right clock is not "—".
   */
  const playbackTotalSeconds = useMemo(() => {
    if (nParts <= 0) return Number.NaN;

    let fromMedia = Number.NaN;
    if (nParts === 1 && liveDecodedDuration != null && liveDecodedDuration > 0) {
      fromMedia = liveDecodedDuration;
    }
    if (!Number.isFinite(fromMedia) && Number.isFinite(sliderTotalDuration) && sliderTotalDuration > 0) {
      fromMedia = sliderTotalDuration;
    }
    if (!Number.isFinite(fromMedia) && liveDecodedDuration != null && liveDecodedDuration > 0) {
      fromMedia = liveDecodedDuration;
    }

    const hint = totalHintSec;

    if (!Number.isFinite(fromMedia) || fromMedia <= 0) {
      return hint ?? Number.NaN;
    }

    if (hint != null && fromMedia < hint * 0.88) {
      return hint;
    }

    return fromMedia;
  }, [nParts, liveDecodedDuration, sliderTotalDuration, totalHintSec]);

  const durationRightLabel = useMemo(() => {
    if (nParts <= 0) return '—';
    if (Number.isFinite(playbackTotalSeconds) && playbackTotalSeconds > 0) {
      return formatClock(playbackTotalSeconds);
    }
    if (allPartsHaveDuration) return formatClock(totalDuration);
    if (knownDurationSum > 0) return `~${formatClock(knownDurationSum)}`;
    return '—';
  }, [nParts, playbackTotalSeconds, allPartsHaveDuration, totalDuration, knownDurationSum]);

  const elapsed = sumBefore + currentTime;

  const syncPartDurationAndVideoFlags = useCallback(() => {
    const el = getMedia();
    if (!el) return;
    const secs = readMediaDurationSeconds(el);
    if (secs != null) {
      if (nParts === 1) {
        setLiveDecodedDuration(secs);
      }
      setDurations((prev) => {
        if (prev[partIndex] === secs) return prev;
        const next = [...prev];
        next[partIndex] = secs;
        return next;
      });
    }
    const vw = el instanceof HTMLVideoElement ? el.videoWidth : 0;
    const vh = el instanceof HTMLVideoElement ? el.videoHeight : 0;
    setHasVideoTrack(vw > 0 && vh > 0);
  }, [partIndex, nParts, getMedia]);

  const onLoadedMetadata = useCallback(() => {
    syncPartDurationAndVideoFlags();
  }, [syncPartDurationAndVideoFlags]);

  const tryAdvanceToNextPart = useCallback(() => {
    setPartIndex((i) => {
      if (i + 1 < nParts) {
        return i + 1;
      }
      queueMicrotask(() => {
        setPaused(true);
        const el = videoRef.current;
        const d = el ? readMediaDurationSeconds(el) : null;
        if (el && d != null && d > 0.2) {
          el.currentTime = Math.max(0, d - 0.08);
        }
      });
      return i;
    });
  }, [nParts]);

  const onTimeUpdate = useCallback(() => {
    const el = getMedia();
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (nParts === 1 && !Number.isFinite(durations[0])) {
      syncPartDurationAndVideoFlags();
    }
    lastGlobalPositionRef.current = sumBefore + el.currentTime;
    onPlaybackPosition?.(sumBefore + el.currentTime);

    /**
     * Multi-part playback: advance only when **finite `duration`** says we are near EOF.
     * Do not use `buffered.end` here — for progressive WebM chunks it stays ~one MediaRecorder segment
     * ahead (~3–4s) and fires false “end of part” while the rest of the file is still loading.
     * When `duration` stays `Infinity`, rely on `ended` / `onEnded` instead.
     */
    if (
      nParts > 1 &&
      partIndex + 1 < nParts &&
      !paused &&
      !partAdvanceFromTimeupdateRef.current &&
      mediaPartIndexRef.current === partIndex
    ) {
      const d = el.duration;
      if (Number.isFinite(d) && d > 0.25 && d !== Infinity && el.currentTime >= d - 0.18) {
        partAdvanceFromTimeupdateRef.current = true;
        tryAdvanceToNextPart();
      }
    }
  }, [
    getMedia,
    onPlaybackPosition,
    partIndex,
    sumBefore,
    durations,
    nParts,
    syncPartDurationAndVideoFlags,
    paused,
    tryAdvanceToNextPart,
  ]);

  const onEnded = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (mediaPartIndexRef.current !== partIndex) {
      return;
    }
    const srcPart = partIndexFromVideoSrc(el);
    if (srcPart != null && srcPart !== partIndex) {
      return;
    }
    if (partAdvanceFromTimeupdateRef.current) {
      return;
    }
    tryAdvanceToNextPart();
  }, [partIndex, tryAdvanceToNextPart]);

  /**
   * A part after the first that the browser cannot open or decode is what a legacy
   * continuation fragment (no WebM header) looks like. Unless part 1 was already confirmed to be a
   * standalone WebM, switch this recording to the merged stream at the same position.
   */
  const onMediaError = useCallback(() => {
    const el = videoRef.current;
    const pendingLocal = pendingSeekInPartRef.current;
    pendingSeekInPartRef.current = null;
    const code = el?.error?.code;
    const unplayable =
      code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE;
    if (
      el &&
      unplayable &&
      !playMerged &&
      mergedMediaUrl != null &&
      standalonePartsKey !== sourceKey &&
      partIndex > 0 &&
      mediaPartIndexRef.current === partIndex &&
      partIndexFromVideoSrc(el) === partIndex
    ) {
      fallBackToMerged(sumBefore + (pendingLocal ?? 0), !paused);
      return;
    }
    setPaused(true);
  }, [
    playMerged,
    mergedMediaUrl,
    standalonePartsKey,
    sourceKey,
    partIndex,
    sumBefore,
    paused,
    fallBackToMerged,
  ]);

  useEffect(() => {
    if (onPlaybackDurationResolved == null) return;
    if (nParts <= 0) return;
    if (knownDurationSum <= 0) return;
    const prev = lastDurationReport.current;
    if (
      prev &&
      prev.seconds === knownDurationSum &&
      prev.complete === allPartsHaveDuration
    ) {
      return;
    }
    lastDurationReport.current = { seconds: knownDurationSum, complete: allPartsHaveDuration };
    onPlaybackDurationResolved(knownDurationSum, allPartsHaveDuration);
  }, [onPlaybackDurationResolved, knownDurationSum, allPartsHaveDuration, nParts]);

  useEffect(() => {
    if (hasVideoTrack) {
      everHadVideoTrackRef.current = true;
    }
    onHasVideoTrackChange?.(everHadVideoTrackRef.current || hasVideoTrack);
  }, [hasVideoTrack, onHasVideoTrackChange]);

  const closeVideoOverlay = useCallback(() => {
    setVideoOverlayOpen(false);
    const el = videoRef.current;
    if (el) {
      el.pause();
    }
    setPaused(true);
  }, []);

  const videoOverlayActive = videoOverlayOpen && (hasVideoTrack || everHadVideoTrackRef.current);

  useImperativeHandle(
    ref,
    () => ({
      openVideoOverlay: () => {
        const el = videoRef.current;
        if (!el) return;
        if (el.videoWidth > 0 && el.videoHeight > 0) {
          setVideoOverlayOpen(true);
          return;
        }
        if (everHadVideoTrackRef.current) {
          setVideoOverlayOpen(true);
        }
      },
    }),
    []
  );

  useEffect(() => {
    if (!videoOverlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeVideoOverlay();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [videoOverlayOpen, closeVideoOverlay]);

  const tryPlay = useCallback(() => {
    const el = getMedia();
    if (!el) return;
    const run = () => void el.play().catch(() => setPaused(true));
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      run();
    } else {
      el.addEventListener('canplay', run, { once: true });
    }
  }, [getMedia]);

  /** Fullscreen view should actually play; paused + first frame looks like a broken “image”. */
  useEffect(() => {
    if (!videoOverlayOpen) return;
    if (!hasVideoTrack && !everHadVideoTrackRef.current) return;
    setPaused(false);
    tryPlay();
    const id = requestAnimationFrame(() => {
      tryPlay();
    });
    return () => cancelAnimationFrame(id);
  }, [videoOverlayOpen, hasVideoTrack, tryPlay]);

  /** Also on `nParts`: switching to the merged stream while on part 0 changes the source, not the index. */
  useEffect(() => {
    if (paused) return;
    tryPlay();
  }, [partIndex, nParts, paused, tryPlay]);

  useEffect(() => {
    const el = getMedia();
    if (el) {
      el.playbackRate = SPEED_STEPS[speedIdx] ?? 1;
    }
  }, [speedIdx, getMedia]);

  const togglePlay = useCallback(() => {
    const el = getMedia();
    if (!el) return;
    if (el.paused) {
      setPaused(false);
      tryPlay();
    } else {
      el.pause();
      setPaused(true);
    }
  }, [tryPlay, getMedia]);

  const cycleSpeed = useCallback(() => {
    setSpeedIdx((i) => (i + 1) % SPEED_STEPS.length);
  }, []);

  const seekGlobalSeconds = useCallback(
    (targetGlobal: number) => {
      const el = getMedia();
      if (!el || nParts <= 0) return;

      const dFor = (i: number) => {
        const stored = durations[i];
        if (Number.isFinite(stored) && stored > 0) return stored;
        if (i === partIndex) {
          const live = readMediaDurationSeconds(el);
          if (live != null && live > 0) return live;
        }
        /** Multi-part: estimated length, so seeks can land in parts that have not loaded yet. */
        if (nParts > 1) {
          const est = timelineDurations[i];
          if (Number.isFinite(est) && est > 0) return est;
        }
        return Number.NaN;
      };

      let capGlobal = Number.NaN;
      let accCap = 0;
      let capKnown = true;
      for (let j = 0; j < nParts; j++) {
        const dj = dFor(j);
        if (!Number.isFinite(dj) || dj <= 0) {
          capKnown = false;
          break;
        }
        accCap += dj;
      }
      if (capKnown && accCap > 0) {
        capGlobal = accCap;
      } else if (nParts === 1) {
        const d0 = dFor(0);
        if (Number.isFinite(d0) && d0 > 0) {
          capGlobal = d0;
        }
      } else if (Number.isFinite(knownDurationSum) && knownDurationSum > 0) {
        capGlobal = knownDurationSum;
      }

      let t = Math.max(0, targetGlobal);
      if (Number.isFinite(capGlobal) && capGlobal > 0) {
        t = Math.min(t, Math.max(0.05, capGlobal - 0.05));
      }

      if (nParts === 1) {
        const d0 = dFor(0);
        if (!Number.isFinite(d0) || d0 <= 0) return;
        const local = Math.min(Math.max(0, t), Math.max(0.01, d0 - 0.05));
        el.currentTime = local;
        if (!paused) tryPlay();
        return;
      }

      let acc = 0;
      for (let i = 0; i < nParts; i++) {
        const d = dFor(i);
        if (!Number.isFinite(d) || d <= 0) {
          if (i === partIndex) {
            const live = readMediaDurationSeconds(el);
            const cap = live != null && live > 0 ? live : el.duration > 0 && Number.isFinite(el.duration) ? el.duration : null;
            const tLocal = Math.max(0, t - acc);
            const maxLocal = cap != null ? Math.max(0.01, cap - 0.05) : tLocal;
            el.currentTime = Math.min(tLocal, maxLocal);
            if (!paused) tryPlay();
          }
          return;
        }
        const segmentEnd = acc + d;
        if (t < segmentEnd || i === nParts - 1) {
          const local = Math.min(Math.max(0, t - acc), Math.max(0.01, d - 0.01));
          if (i !== partIndex) {
            pendingSeekInPartRef.current = local;
            setPartIndex(i);
          } else {
            el.currentTime = local;
            if (!paused) tryPlay();
          }
          return;
        }
        acc = segmentEnd;
      }
    },
    [durations, timelineDurations, nParts, partIndex, paused, tryPlay, getMedia, knownDurationSum]
  );

  const skipSeconds = useCallback(
    (delta: number) => {
      const el = getMedia();
      if (!el) return;
      if (nParts === 1) {
        const dStored = durations[0];
        const live = readMediaDurationSeconds(el);
        const cap = Number.isFinite(dStored) && dStored > 0 ? dStored : live != null && live > 0 ? live : null;
        const next = el.currentTime + delta;
        if (cap != null) {
          el.currentTime = Math.max(0, Math.min(next, Math.max(0.05, cap - 0.05)));
        } else {
          el.currentTime = Math.max(0, next);
        }
        if (!paused) tryPlay();
        return;
      }
      seekGlobalSeconds(sumBefore + el.currentTime + delta);
    },
    [getMedia, nParts, durations, sumBefore, paused, seekGlobalSeconds, tryPlay]
  );

  const progressPct = useMemo(() => {
    if (!Number.isFinite(playbackTotalSeconds) || playbackTotalSeconds <= 0) return 0;
    return Math.min(100, Math.max(0, (elapsed / playbackTotalSeconds) * 100));
  }, [elapsed, playbackTotalSeconds]);

  const onScrub = useCallback(
    (pct: number) => {
      if (!Number.isFinite(playbackTotalSeconds) || playbackTotalSeconds <= 0) return;
      seekGlobalSeconds((pct / 100) * playbackTotalSeconds);
    },
    [seekGlobalSeconds, playbackTotalSeconds]
  );

  const rangeTrackStyle = useMemo(
    () => ({
      background: `linear-gradient(to right, rgb(23 23 23) 0%, rgb(23 23 23) ${progressPct}%, rgb(245 245 245) ${progressPct}%, rgb(245 245 245) 100%)`,
    }),
    [progressPct]
  );

  if (nParts <= 0) {
    return null;
  }

  /** Off-screen but decodable size; 2×2px video often paints only one frame when expanded. */
  const mediaHidden =
    'pointer-events-none fixed -left-[9999px] top-0 h-[180px] w-[320px] opacity-0 overflow-hidden';

  return (
    <div
      className="sticky bottom-0 z-10 shrink-0 border-t border-neutral-200 bg-white"
      aria-label={captureMode === 'video' ? 'Recording playback (video)' : 'Recording playback'}
    >
      <div className="px-4 py-3 sm:px-6">
        <div className="mx-auto w-full max-w-7xl space-y-3">
          <div className="flex items-center gap-3 text-xs tabular-nums text-neutral-500">
            <span className="w-10 shrink-0 font-mono">{formatClock(elapsed)}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={0.1}
              value={progressPct}
              style={rangeTrackStyle}
              disabled={!Number.isFinite(playbackTotalSeconds) || playbackTotalSeconds <= 0}
              onChange={(e) => onScrub(Number(e.target.value))}
              className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:mt-[-3px] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:bg-neutral-900 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-neutral-900 [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-neutral-100 [&::-moz-range-progress]:h-1.5 [&::-moz-range-progress]:rounded-l-full [&::-moz-range-progress]:bg-neutral-900"
              aria-label="Playback position"
            />
            <span className="min-w-[2.5rem] shrink-0 text-right font-mono">{durationRightLabel}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => skipSeconds(-5)}
                className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium tabular-nums text-neutral-600 transition hover:bg-neutral-100"
                aria-label="Back 5 seconds"
              >
                −5s
              </button>
              <button
                type="button"
                onClick={togglePlay}
                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md px-2 py-1 text-neutral-800 transition hover:bg-neutral-100"
                aria-label={paused ? 'Play recording' : 'Pause recording'}
              >
                {paused ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M8 5v14l11-7z" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                onClick={() => skipSeconds(5)}
                className="rounded-md px-2 py-1 text-xs font-medium tabular-nums text-neutral-600 transition hover:bg-neutral-100"
                aria-label="Forward 5 seconds"
              >
                +5s
              </button>
              <button
                type="button"
                onClick={cycleSpeed}
                className="ml-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium tabular-nums text-neutral-600 transition hover:bg-neutral-100"
                aria-label="Playback speed"
              >
                {SPEED_STEPS[speedIdx]}x
              </button>
            </div>

          </div>
        </div>
      </div>

      {!hydrated ? (
        <div
          className={
            videoOverlayActive
              ? 'fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4 sm:p-8'
              : 'contents'
          }
          onClick={videoOverlayActive ? () => closeVideoOverlay() : undefined}
          role={videoOverlayActive ? 'presentation' : undefined}
        >
          <video
            ref={videoRef}
            className={
              videoOverlayActive
                ? 'max-h-[min(90vh,100dvh)] w-auto max-w-[min(100vw,80rem)] object-contain pointer-events-auto bg-black'
                : mediaHidden
            }
            playsInline
            controls={videoOverlayActive}
            preload="auto"
            onLoadedMetadata={onLoadedMetadata}
            onDurationChange={syncPartDurationAndVideoFlags}
            onProgress={syncPartDurationAndVideoFlags}
            onTimeUpdate={onTimeUpdate}
            onEnded={onEnded}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            onError={onMediaError}
            onClick={(e) => {
              if (videoOverlayActive) e.stopPropagation();
            }}
          />
        </div>
      ) : null}

      {hydrated && typeof document !== 'undefined'
        ? createPortal(
            <>
              {videoOverlayActive ? (
                <div
                  className="fixed inset-0 z-[100000] bg-black/90"
                  onClick={() => closeVideoOverlay()}
                  role="presentation"
                  aria-hidden
                />
              ) : null}
              <div
                className={
                  videoOverlayActive
                    ? 'pointer-events-none fixed inset-0 z-[100001] flex items-center justify-center p-4 sm:p-8'
                    : ''
                }
              >
                <video
                  ref={videoRef}
                  className={
                    videoOverlayActive
                      ? 'pointer-events-auto max-h-[min(90vh,100dvh)] w-auto max-w-[min(100vw,80rem)] object-contain bg-black'
                      : mediaHidden
                  }
                  playsInline
                  controls={videoOverlayActive}
                  preload="auto"
                  onLoadedMetadata={onLoadedMetadata}
                  onDurationChange={syncPartDurationAndVideoFlags}
                  onProgress={syncPartDurationAndVideoFlags}
                  onTimeUpdate={onTimeUpdate}
                  onEnded={onEnded}
                  onPlay={() => setPaused(false)}
                  onPause={() => setPaused(true)}
                  onError={onMediaError}
                  onClick={(e) => {
                    if (videoOverlayActive) e.stopPropagation();
                  }}
                />
              </div>
              {videoOverlayActive ? (
                <div className="pointer-events-none fixed inset-0 z-[100002] flex items-start justify-end p-4 sm:p-6">
                  <button
                    type="button"
                    onClick={() => closeVideoOverlay()}
                    className="pointer-events-auto cursor-pointer rounded-md border border-white/30 bg-black/50 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-black/70"
                  >
                    Close
                  </button>
                </div>
              ) : null}
            </>,
            document.body
          )
        : null}
    </div>
  );
});

RecordingPlaybackBarInner.displayName = 'RecordingPlaybackBar';

export const RecordingPlaybackBar = memo(RecordingPlaybackBarInner);
