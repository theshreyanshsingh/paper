/**
 * Cuts one capture into standalone WebM parts of `partMs` each, without losing audio between them.
 *
 * Each part comes from its own MediaRecorder, so every part starts with a WebM header and plays (and
 * is transcribed) on its own. At a part boundary the next recorder is started *before* the previous
 * one is stopped, in the same task. Before, the next recorder was only started from the previous
 * one's `stop` event, after its encoder had flushed: every boundary dropped that flush time (tens
 * of ms, more for video) of audio.
 *
 * Even a same-task handover loses a little: when a recorder stops, Chrome's Opus encoder drops the
 * last partial frame (up to 60 ms), so each standalone part decodes ~40 ms short. With `overlapMs`
 * set, the previous recorder keeps running that long after the next one started, so every moment
 * is in at least one part; the price is up to `overlapMs` of audio heard twice at each boundary
 * (once every `partMs`). With `overlapMs` 0 the previous recorder stops in the same task. If the
 * next recorder cannot start, the current one keeps recording and the cut is retried.
 *
 * Parts are handed to `onPart` strictly in capture order, even when an older recorder's `stop`
 * event fires after a newer one's.
 */

/** The parts of MediaRecorder the segmenter uses (a real MediaRecorder satisfies it). */
export type RecorderLike = {
  readonly state: RecordingState;
  start(): void;
  stop(): void;
  ondataavailable: ((event: BlobEvent) => void) | null;
  onstop: ((event: Event) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

type TimerId = ReturnType<typeof setTimeout>;

export type SegmenterOptions = {
  /** Length of one part. */
  partMs: number;
  /** A new, not yet started recorder on the capture stream. May throw. */
  createRecorder: () => RecorderLike;
  /** Each finished part, in capture order. Never called with an empty blob. */
  onPart: (blob: Blob) => void;
  /**
   * Recording cannot go on: after an unexpected recorder stop, no new recorder could be started
   * (e.g. the capture stream ended). Called at most once.
   */
  onFatal: (error: unknown) => void;
  /** Mime type for a part whose chunks carry none. */
  mimeType?: string;
  /**
   * How long the previous recorder keeps running after the next one started, so the audio its
   * encoder drops when it stops is still in the next part. 0 (default) stops it in the same task.
   */
  overlapMs?: number;
  /** A stopped recorder that never fires `stop` hands over the data it delivered after this long. */
  stopTimeoutMs?: number;
  /** Wait before retrying a cut whose next recorder failed to start. */
  retryMs?: number;
  log?: (message: string, extra?: unknown) => void;
  /** Injectable timers (tests). */
  timers?: {
    setTimeout: (fn: () => void, ms: number) => TimerId;
    clearTimeout: (id: TimerId) => void;
  };
};

export type Segmenter = {
  /** Start the first part. Throws if its recorder cannot start (nothing is running then). */
  start: () => void;
  /**
   * Stop recording. Synchronously stops the live recorder (so the capture can be released right
   * after); resolves once every part, the last one included, was handed to `onPart`.
   */
  stop: () => Promise<void>;
  readonly stopped: boolean;
  /** Number of recorders started so far (tests / logs). */
  readonly recordersStarted: number;
};

type Segment = {
  rec: RecorderLike;
  chunks: Blob[];
  stopRequested: boolean;
  settled: boolean;
  startedAt: number;
  settle: () => void;
  done: Promise<Blob | null>;
};

/** Unexpected stops allowed within `RESTART_WINDOW_MS` before giving up (a dead stream would loop). */
const MAX_QUICK_RESTARTS = 3;
const RESTART_WINDOW_MS = 10_000;

export function createSegmenter(opts: SegmenterOptions): Segmenter {
  const setT = opts.timers?.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearT = opts.timers?.clearTimeout ?? ((id: TimerId) => clearTimeout(id));
  const log = opts.log ?? ((message: string, extra?: unknown) => console.warn(`paper segmenter: ${message}`, extra ?? ''));
  const stopTimeoutMs = opts.stopTimeoutMs ?? 10_000;
  const retryMs = opts.retryMs ?? 1_000;
  const overlapMs = Math.max(0, opts.overlapMs ?? 0);

  let current: Segment | null = null;
  let stopping = false;
  let fatal = false;
  let started = 0;
  let cutTimer: TimerId | null = null;
  /** Hands parts to `onPart` in the order their recorders were started. Never rejects. */
  let chain: Promise<void> = Promise.resolve();
  const restarts: number[] = [];
  /** The previous part's recorder while it still overlaps the current one. */
  let overlapping: { seg: Segment; timer: TimerId } | null = null;

  const clearCut = (): void => {
    if (cutTimer != null) {
      clearT(cutTimer);
      cutTimer = null;
    }
  };

  const scheduleCut = (ms: number): void => {
    clearCut();
    cutTimer = setT(cut, ms);
  };

  /** Create and start a recorder; queue its part in order. Throws if it cannot start. */
  const open = (): Segment => {
    const rec = opts.createRecorder();
    const chunks: Blob[] = [];
    let resolveDone: (b: Blob | null) => void = () => undefined;
    const seg: Segment = {
      rec,
      chunks,
      stopRequested: false,
      settled: false,
      startedAt: Date.now(),
      settle: () => undefined,
      done: new Promise<Blob | null>((resolve) => {
        resolveDone = resolve;
      }),
    };
    seg.settle = () => {
      if (seg.settled) return;
      seg.settled = true;
      const type = chunks[0]?.type || opts.mimeType || 'video/webm';
      resolveDone(chunks.length > 0 ? new Blob(chunks, { type }) : null);
    };
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };
    rec.onerror = (e) => {
      log('MediaRecorder error', e.message ?? e);
    };
    rec.onstop = () => {
      seg.settle();
      if (seg === current && !seg.stopRequested && !stopping) {
        onUnexpectedStop();
      }
    };
    rec.start();
    started++;
    chain = chain
      .then(() => seg.done)
      .then((blob) => {
        if (blob && blob.size > 0) {
          try {
            opts.onPart(blob);
          } catch (e) {
            log('onPart failed', e);
          }
        }
      });
    return seg;
  };

  /** Stop a recorder; if its `stop` event never comes, settle with what it delivered. */
  const requestStop = (seg: Segment): void => {
    if (seg.stopRequested) return;
    seg.stopRequested = true;
    try {
      if (seg.rec.state !== 'inactive') {
        seg.rec.stop();
      }
    } catch (e) {
      log('MediaRecorder.stop failed', e);
    }
    if (!seg.settled) {
      setT(() => {
        if (!seg.settled) {
          log('recorder never fired stop; keeping the data it delivered');
          seg.settle();
        }
      }, stopTimeoutMs);
    }
  };

  /** End the overlap now: stop the previous part's recorder if it is still running. */
  function finishOverlap(): void {
    if (!overlapping) return;
    const { seg, timer } = overlapping;
    overlapping = null;
    clearT(timer);
    requestStop(seg);
  }

  /** Part boundary: next recorder first, then stop the previous one after `overlapMs` (no gap). */
  function cut(): void {
    cutTimer = null;
    if (stopping || fatal || !current) return;
    // Only possible when overlapMs >= partMs: never keep more than two recorders running.
    finishOverlap();
    const prev = current;
    let next: Segment;
    try {
      next = open();
    } catch (e) {
      log('could not start the next part; the current part keeps recording', e);
      scheduleCut(retryMs);
      return;
    }
    current = next;
    if (overlapMs > 0) {
      overlapping = { seg: prev, timer: setT(finishOverlap, overlapMs) };
    } else {
      requestStop(prev);
    }
    scheduleCut(opts.partMs);
  }

  /** The live recorder stopped on its own (encoder error, track change): continue in a new part. */
  function onUnexpectedStop(): void {
    current = null;
    clearCut();
    const now = Date.now();
    restarts.push(now);
    while (restarts.length > 0 && now - restarts[0]! > RESTART_WINDOW_MS) restarts.shift();
    if (restarts.length > MAX_QUICK_RESTARTS) {
      giveUp(new Error('MediaRecorder keeps stopping on its own'));
      return;
    }
    log('recorder stopped on its own; continuing in a new part');
    try {
      current = open();
      scheduleCut(opts.partMs);
    } catch (e) {
      giveUp(e);
    }
  }

  function giveUp(error: unknown): void {
    if (fatal) return;
    fatal = true;
    stopping = true;
    clearCut();
    finishOverlap();
    opts.onFatal(error);
  }

  return {
    start: () => {
      if (current || stopping) {
        throw new Error('Segmenter already started');
      }
      current = open();
      scheduleCut(opts.partMs);
    },
    stop: () => {
      // A previous part still overlapping stops now too, so the capture can be released right after.
      finishOverlap();
      if (!stopping || current) {
        stopping = true;
        clearCut();
        if (current) {
          requestStop(current);
          current = null;
        }
      }
      return chain;
    },
    get stopped() {
      return stopping;
    },
    get recordersStarted() {
      return started;
    },
  };
}
