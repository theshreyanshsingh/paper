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

/**
 * Chunked MediaRecorder WebM often has no finite `duration` until EOF; `TimeRanges` still advances during playback.
 */
function readApproxPlaybackEndSeconds(el: HTMLMediaElement): number | null {
  const fromMeta = readMediaDurationSeconds(el);
  if (fromMeta != null && fromMeta > 0) {
    return fromMeta;
  }
  try {
    if (el.buffered.length > 0) {
      const end = el.buffered.end(el.buffered.length - 1);
      if (Number.isFinite(end) && end > 0.05) {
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

export type RecordingPlaybackBarHandle = {
  openVideoOverlay: () => void;
};

type Props = {
  workspaceId: string;
  recordingId: string;
  partCount: number;
  /**
   * When the worker has finished merging parts into a single R2 `full.webm`, play this URL
   * (one continuous WebM) instead of chaining per-part URLs.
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
  /** Merged file plays as a single segment; per-part WebM is unreliable without concat. */
  const nParts = mergedMediaUrl ? 1 : uploadedChunks;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const getMedia = useCallback((): HTMLVideoElement | null => videoRef.current, []);
  const pendingSeekInPartRef = useRef<number | null>(null);
  const [partIndex, setPartIndex] = useState(0);
  const [durations, setDurations] = useState<number[]>(() =>
    Array.from({ length: mergedMediaUrl ? 1 : uploadedChunks }, () => Number.NaN)
  );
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
      if (mergedMediaUrl) {
        return mergedMediaUrl;
      }
      return `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recordingId)}/part/${i}`;
    },
    [workspaceId, recordingId, mergedMediaUrl]
  );

  useEffect(() => {
    setPartIndex(0);
    setDurations(Array.from({ length: nParts }, () => Number.NaN));
    setCurrentTime(0);
    setPaused(true);
    pendingSeekInPartRef.current = null;
    lastDurationReport.current = null;
    mediaSrcKeyRef.current = '';
    mediaPartIndexRef.current = 0;
    partAdvanceFromTimeupdateRef.current = false;
    everHadVideoTrackRef.current = false;
    setHasVideoTrack(false);
    setVideoOverlayOpen(false);
    setLiveDecodedDuration(null);
  }, [workspaceId, recordingId, nParts, mergedMediaUrl, uploadedChunks]);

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
    const pending = pendingSeekInPartRef.current;
    if (pending == null) return;
    pendingSeekInPartRef.current = null;

    const apply = () => {
      el.currentTime = pending;
      if (!paused) {
        void el.play().catch(() => setPaused(true));
      }
    };

    const canSeek =
      el.readyState >= HTMLMediaElement.HAVE_METADATA &&
      (readMediaDurationSeconds(el) != null ||
        (Number.isFinite(el.duration) && el.duration > 0 && el.duration !== Infinity));

    if (canSeek) {
      apply();
      return;
    }

    const tryApply = () => {
      if (
        el.readyState >= HTMLMediaElement.HAVE_METADATA &&
        (readMediaDurationSeconds(el) != null ||
          (Number.isFinite(el.duration) && el.duration > 0 && el.duration !== Infinity))
      ) {
        apply();
        return true;
      }
      return false;
    };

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

  const sumBefore = useMemo(() => {
    let t = 0;
    for (let i = 0; i < partIndex; i++) {
      const d = durations[i];
      if (Number.isFinite(d)) t += d;
    }
    return t;
  }, [durations, partIndex]);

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

  /** Slider / seek use partial sums so controls work before every part has reported duration. */
  const sliderTotalDuration = useMemo(() => {
    if (nParts <= 0) return Number.NaN;
    if (allPartsHaveDuration && Number.isFinite(totalDuration) && totalDuration > 0) return totalDuration;
    if (knownDurationSum > 0) return knownDurationSum;
    return Number.NaN;
  }, [nParts, allPartsHaveDuration, totalDuration, knownDurationSum]);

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

    const hint =
      resolvedRecordingTotalSec != null &&
      Number.isFinite(resolvedRecordingTotalSec) &&
      resolvedRecordingTotalSec > 0
        ? resolvedRecordingTotalSec
        : null;

    if (!Number.isFinite(fromMedia) || fromMedia <= 0) {
      return hint ?? Number.NaN;
    }

    if (hint != null && fromMedia < hint * 0.88) {
      return hint;
    }

    return fromMedia;
  }, [nParts, liveDecodedDuration, sliderTotalDuration, resolvedRecordingTotalSec]);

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
    let sum = 0;
    for (let i = 0; i < partIndex; i++) {
      const d = durations[i];
      if (Number.isFinite(d)) sum += d;
    }
    onPlaybackPosition?.(sum + el.currentTime);

    /**
     * MediaRecorder chunk WebMs sometimes omit a reliable `ended` event; advance when we sit at the
     * decoded end of the current part so part 1..N still play (STT already merged all parts server-side).
     */
    if (
      nParts > 1 &&
      partIndex + 1 < nParts &&
      !paused &&
      !partAdvanceFromTimeupdateRef.current &&
      mediaPartIndexRef.current === partIndex
    ) {
      const d = readApproxPlaybackEndSeconds(el);
      if (d != null && d > 0.25 && el.currentTime >= d - 0.18) {
        partAdvanceFromTimeupdateRef.current = true;
        tryAdvanceToNextPart();
      }
    }
  }, [
    getMedia,
    onPlaybackPosition,
    partIndex,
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

  useEffect(() => {
    if (paused) return;
    tryPlay();
  }, [partIndex, paused, tryPlay]);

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
    [durations, nParts, partIndex, paused, tryPlay, getMedia, knownDurationSum]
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
            onError={() => setPaused(true)}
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
                  onError={() => setPaused(true)}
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
