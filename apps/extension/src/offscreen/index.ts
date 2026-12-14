import type { RecordingMode } from '@paper/shared';
import {
  deletePart,
  deleteRecording,
  getRecording,
  mutateRecording,
  putPartial,
  putPartReplacingPartials,
  putRecording,
  type QueuedMoment,
} from '../lib/upload-queue';
import { configureUploader, isDraining, kickDrain, pendingPartsFor, resumeAll, uploadBlobDirect, waitForFinalized } from './uploader';
import { createSegmenter, type Segmenter } from './segmenter';

const CHUNK_MS = 20_000;
/**
 * Each part's recorder keeps running this long into the next part: Chrome's Opus encoder drops up
 * to 60 ms when a recorder stops, so this keeps every moment in at least one part (a few words may
 * be heard twice at a boundary, none are lost).
 */
const PART_OVERLAP_MS = 80;

/** Device mic: match `app/mic-grant/embed.ts` (same gUM + primer key). */
const MIC_GUM: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};
/** How long Stop waits for the queue to flush + finalize before handing off to background upload. */
const STOP_WAIT_MS = 45_000;
const KEEPALIVE_MS = 20_000;
/** The part being recorded is saved this often, so a crash or browser quit loses at most this much. */
const PART_TIMESLICE_MS = 5_000;
/** Tells the Worker the recorder is alive (paused or not); it finalizes ~3 min after this stops. */
const HEARTBEAT_MS = 30_000;
/** Same cap as the Worker's. */
const MAX_MOMENTS = 500;
/** Moments sent in the unload finalize (keepalive bodies are limited to 64 KB). */
const MAX_UNLOAD_MOMENTS = 200;
/** How long a stopped recording is watched for its finalize (to skip the unload finalize after it). */
const MAX_FINALIZE_WATCH_MS = 24 * 60 * 60 * 1000;

type StartRecordingMessage = {
  target: 'paper-offscreen';
  type: 'PAPER_OFFSCREEN_START_RECORDING';
  streamId: string;
  sourceKind: 'tab' | 'desktop';
  mode: RecordingMode;
  /** When not false, mix the device mic with tab/system audio (default true). */
  includeMicrophone?: boolean;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  recordingId: string;
};

/** `discarded`: the recording was deleted/aborted on the server, so nothing more is uploaded. */
type StopResult = { finalized: boolean; pendingParts: number; discarded?: boolean };

/** Error with a machine-readable `code` the popup can act on (e.g. `mic_denied`). */
function captureError(message: string, code: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function errorCode(e: unknown): string | undefined {
  const code = e instanceof Error ? (e as Error & { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/** Open the device mic; a permission refusal becomes a typed `mic_denied` error. */
async function getMicrophone(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(MIC_GUM);
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw captureError('Microphone permission denied', 'mic_denied');
    }
    throw e;
  }
}

type RecordingHandle = {
  media: MediaStream;
  releaseCapture: () => void;
  /** Cuts the capture into standalone 20 s WebM parts (see `segmenter.ts`). */
  segmenter: Segmenter | null;
  stopping: boolean;
  /** Set once capture ended; resolves after finalize (or after STOP_WAIT_MS with uploads continuing). */
  finished: Promise<StopResult> | null;
  /** Serializes IndexedDB writes so part order and `partsProduced` stay consistent. */
  writeChain: Promise<void>;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  recordingId: string;
  /** `Date.now()` right after capture starts (ms since epoch) — for accurate server `started_at` on finalize. */
  mediaStartedAtMs: number;
  /** Stop capture now (idempotent); resolves like `finished`. */
  finishRecording?: () => Promise<StopResult>;
  /** Set while paused: when the pause began. */
  pausedAtMs: number | null;
  /** Paused time before the current pause. */
  pausedTotalMs: number;
  moments: QueuedMoment[];
  /** Parts handed over so far (the next part index). */
  partsProduced: () => number;
  /** The Worker confirmed finalize: nothing is owed if the page unloads now. */
  finalizeDone: boolean;
  /** When Stop (or the end of the source) ended the capture; null while recording. */
  mediaEndedAtMs: number | null;
  /** The Worker no longer knows the recording (deleted): stop sending heartbeats for it. */
  heartbeatGone: boolean;
};

/** Position in the recorded audio (pauses excluded): the timeline of the transcript. */
function recordedMs(h: RecordingHandle, now = Date.now()): number {
  const pausedNow = h.pausedAtMs != null ? now - h.pausedAtMs : 0;
  return Math.max(0, now - h.mediaStartedAtMs - h.pausedTotalMs - pausedNow);
}

function recordingApiUrl(h: RecordingHandle, suffix: string): string {
  return `${h.apiBase}/v1/workspaces/${encodeURIComponent(h.workspaceId)}/recordings/${encodeURIComponent(h.recordingId)}${suffix}`;
}

let heartbeatTimer: number | null = null;
/**
 * After Stop the heartbeat goes on while the last parts upload, so the Worker waits for this
 * recorder's own finalize instead of finishing early with what it has. Not forever: if uploading
 * is stuck this long, the Worker's reconciler takes over a few minutes later.
 */
const POST_STOP_HEARTBEAT_MS = 30 * 60_000;

async function sendHeartbeat(h: RecordingHandle): Promise<void> {
  // The uploader keeps the newest token in the queue row (it refreshes it after a 401).
  const row = await getRecording(h.recordingId).catch(() => undefined);
  if (row?.accessToken) h.accessToken = row.accessToken;
  try {
    const res = await fetch(recordingApiUrl(h, '/heartbeat'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${h.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = res.ok ? ((await res.json().catch(() => null)) as { status?: unknown } | null) : null;
    if (res.status === 404 || res.status === 410 || body?.status === 'aborted') {
      h.heartbeatGone = true;
      updateHeartbeat();
    }
  } catch {
    // Offline: the parts queue up locally; the next beat or part tells the Worker we're back.
  }
}

/** The recording the heartbeat speaks for: the live one, else a stopped one still uploading. */
function heartbeatTarget(now = Date.now()): RecordingHandle | null {
  if (current) return current;
  const h = lastEnded;
  if (!h || h.finalizeDone || h.heartbeatGone || h.mediaEndedAtMs == null) return null;
  return now - h.mediaEndedAtMs < POST_STOP_HEARTBEAT_MS ? h : null;
}

function updateHeartbeat(): void {
  if (heartbeatTarget() && heartbeatTimer == null) {
    heartbeatTimer = window.setInterval(() => {
      const h = heartbeatTarget();
      if (h) void sendHeartbeat(h);
      else updateHeartbeat();
    }, HEARTBEAT_MS);
  } else if (!heartbeatTarget() && heartbeatTimer != null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

/**
 * The page is going away (browser quit, extension reload or update) while a recording still owes
 * its finalize: tell the Worker now, so transcription of what already arrived starts right away.
 * Best effort (keepalive). Parts still queued here upload when the extension runs again; the Worker
 * re-runs the merge for them, and the reconciler covers a crash where this never runs.
 */
function sendUnloadFinalize(h: RecordingHandle): void {
  if (h.finalizeDone) return;
  const startSec = Math.floor(h.mediaStartedAtMs / 1000);
  const body = {
    expectedParts: h.partsProduced(),
    interrupted: true,
    captureStartedAtSec: startSec,
    // A stopped recording ended at its Stop, not now (the later finalize can only move it later).
    captureEndedAtSec: Math.max(startSec, Math.floor((h.mediaEndedAtMs ?? Date.now()) / 1000)),
    ...(h.moments.length > 0 ? { moments: h.moments.slice(0, MAX_UNLOAD_MOMENTS) } : {}),
  };
  try {
    void fetch(recordingApiUrl(h, '/finalize'), {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${h.accessToken}` },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  } catch {
    /* page is going away */
  }
}

window.addEventListener('pagehide', () => {
  const seen = new Set<RecordingHandle>();
  for (const h of [current, lastEnded]) {
    if (h && !seen.has(h)) {
      seen.add(h);
      sendUnloadFinalize(h);
    }
  }
});

type PauseResult = { ok: true; paused: boolean; recordedMs: number } | { ok: false; error: string };

function setPaused(pause: boolean): PauseResult {
  const h = current;
  if (!h || h.stopping || !h.segmenter) {
    return { ok: false, error: 'Paper is not recording.' };
  }
  const isPaused = h.pausedAtMs != null;
  if (pause === isPaused) {
    return { ok: true, paused: isPaused, recordedMs: recordedMs(h) };
  }
  if (pause) {
    if (!h.segmenter.pause()) return { ok: false, error: 'Could not pause the recording.' };
    h.pausedAtMs = Date.now();
  } else {
    if (!h.segmenter.resume()) return { ok: false, error: 'Could not resume the recording.' };
    h.pausedTotalMs += Date.now() - (h.pausedAtMs ?? Date.now());
    h.pausedAtMs = null;
  }
  return { ok: true, paused: pause, recordedMs: recordedMs(h) };
}

type MarkResult = { ok: true; offsetMs: number; count: number } | { ok: false; error: string };

async function markMoment(): Promise<MarkResult> {
  const h = current;
  if (!h || h.stopping) {
    return { ok: false, error: 'Paper is not recording.' };
  }
  if (h.moments.length >= MAX_MOMENTS) {
    return { ok: false, error: `You can mark up to ${MAX_MOMENTS} moments in one recording.` };
  }
  const moment: QueuedMoment = { id: crypto.randomUUID(), offsetMs: Math.round(recordedMs(h)) };
  h.moments.push(moment);
  // Durable with the recording: sent with finalize, also after a crash.
  await mutateRecording(h.recordingId, (r) => ({ moments: [...(r.moments ?? []), moment].slice(0, MAX_MOMENTS) })).catch(
    (e) => console.warn('paper: could not save the moment locally', e)
  );
  return { ok: true, offsetMs: moment.offsetMs, count: h.moments.length };
}

let current: RecordingHandle | null = null;
/** Last recording that finished on its own; a Stop arriving afterwards waits for its finalize. */
let lastEnded: RecordingHandle | null = null;
const documentLoadedAt = Date.now();

/** `h` is no longer the live recording (its capture is released separately, see `finishRecording`). */
function detachCurrent(h: RecordingHandle): void {
  if (current === h) {
    current = null;
    lastEnded = h;
    updateHeartbeat();
  }
}

/**
 * Keep the MV3 service worker alive while we record or upload: an idle service worker is killed
 * after ~30 s, which used to wipe the in-memory "capturing" state (UI showed idle, Stop did nothing).
 */
let keepaliveTimer: number | null = null;
function updateKeepalive(): void {
  const needed = current != null || isDraining();
  if (needed && keepaliveTimer == null) {
    keepaliveTimer = window.setInterval(() => {
      void chrome.runtime.sendMessage({ type: 'PAPER_OFFSCREEN_KEEPALIVE', recordingId: current?.recordingId ?? null }).catch(() => undefined);
      updateKeepalive();
    }, KEEPALIVE_MS);
  } else if (!needed && keepaliveTimer != null) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

configureUploader({
  refreshToken: async () => {
    try {
      const r = (await chrome.runtime.sendMessage({ type: 'PAPER_GET_ACCESS_TOKEN' })) as { token?: string } | undefined;
      return typeof r?.token === 'string' && r.token ? r.token : null;
    } catch {
      return null;
    }
  },
  onRecordingGone: (recordingId) => {
    // Deleted/aborted on the server while still capturing: stop the recorder instead of queueing
    // parts that can never be uploaded.
    if (current?.recordingId === recordingId) {
      console.warn('paper: recording was deleted on the server; stopping capture', { recordingId });
      void stopRecorderAndWaitForR2().catch(() => undefined);
    }
  },
});

/**
 * Desktop/window capture is split because a single getUserMedia with video+audio can yield
 * video-only streams in extension/offscreen contexts. Tab capture is handled separately below:
 * its stream id is consumed by one combined video+audio request so tab audio is not lost.
 */
function captureSplitConstraints(
  streamId: string,
  kind: 'video' | 'audio',
  sourceKind: 'tab' | 'desktop'
): MediaStreamConstraints {
  const chromeMediaSource = sourceKind === 'tab' ? 'tab' : 'desktop';
  if (kind === 'video') {
    return {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource,
          chromeMediaSourceId: streamId,
        },
      } as MediaTrackConstraints,
    };
  }
  return {
    audio: {
      mandatory: {
        chromeMediaSource,
        chromeMediaSourceId: streamId,
      },
    } as MediaTrackConstraints,
    video: false,
  };
}

function captureTabVideoConstraints(streamId: string): MediaStreamConstraints {
  return {
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as MediaTrackConstraints,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as MediaTrackConstraints,
  };
}

async function mixSystemAndMic(
  systemAudio: MediaStream,
  micStream: MediaStream
): Promise<{ out: MediaStream; context: AudioContext }> {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  for (const t of systemAudio.getAudioTracks()) {
    const s = new MediaStream([t]);
    ctx.createMediaStreamSource(s).connect(dest);
  }
  for (const t of micStream.getAudioTracks()) {
    const s = new MediaStream([t]);
    ctx.createMediaStreamSource(s).connect(dest);
  }
  try {
    await ctx.resume();
  } catch {
    // ignore
  }
  return { out: dest.stream, context: ctx };
}

async function playCapturedTabAudio(tabAudio: MediaStream): Promise<AudioContext> {
  const ctx = new AudioContext();
  ctx.createMediaStreamSource(tabAudio).connect(ctx.destination);
  try {
    await ctx.resume();
  } catch {
    // ignore
  }
  return ctx;
}

type Acquired = {
  stream: MediaStream;
  release: () => void;
  sourceTracks?: MediaStreamTrack[];
};

/**
 * Capture tab/system media and optionally mix a device **microphone** into the recording
 * (see `PAPER_INCLUDE_MIC` in the popup).
 */
async function acquireCaptureStream(
  streamId: string,
  mode: RecordingMode,
  sourceKind: 'tab' | 'desktop',
  includeMicrophone: boolean
): Promise<Acquired> {
  const toStop: MediaStream[] = [];
  /** Tab / system / window streams (not the mic): when these end, the capture source is gone. */
  const sources: MediaStream[] = [];
  let mixCtx: AudioContext | null = null;
  let tabPlaybackCtx: AudioContext | null = null;
  const release = (): void => {
    if (tabPlaybackCtx) {
      void tabPlaybackCtx.close();
      tabPlaybackCtx = null;
    }
    if (mixCtx) {
      void mixCtx.close();
      mixCtx = null;
    }
    for (const s of toStop) {
      s.getTracks().forEach((t) => t.stop());
    }
    toStop.length = 0;
  };

  try {
    if (mode === 'audio') {
      const aStream = await navigator.mediaDevices.getUserMedia(
        captureSplitConstraints(streamId, 'audio', sourceKind)
      );
      toStop.push(aStream);
    sources.push(aStream);
      const tabAT = aStream.getAudioTracks();
      if (tabAT.length < 1) {
        if (!includeMicrophone) {
          throw new Error(
            'No tab or system audio. Turn the microphone on in the header, or pick a source with sound. For desktop, enable “Share system audio” in the picker.'
          );
        }
        const mic = await getMicrophone();
        toStop.push(mic);
        if (mic.getAudioTracks().length < 1) {
          throw new Error('The microphone is unavailable. Check browser permissions and try again.');
        }
        return {
          stream: new MediaStream(mic.getAudioTracks()),
          release,
          sourceTracks: sources.flatMap((x) => x.getTracks()),
        };
      }
      const tabOnly = new MediaStream(tabAT);
      if (sourceKind === 'tab') {
        tabPlaybackCtx = await playCapturedTabAudio(tabOnly);
      }
      if (!includeMicrophone) {
        return {
          stream: new MediaStream([...tabAT]),
          release,
          sourceTracks: sources.flatMap((x) => x.getTracks()),
        };
      }
      const mic = await getMicrophone();
      toStop.push(mic);
      const { out, context } = await mixSystemAndMic(tabOnly, mic);
      mixCtx = context;
      return {
        stream: out,
        release,
        sourceTracks: sources.flatMap((x) => x.getTracks()),
      };
    }

    if (sourceKind === 'tab') {
      const tabStream = await navigator.mediaDevices.getUserMedia(captureTabVideoConstraints(streamId));
      toStop.push(tabStream);
    sources.push(tabStream);
      const vTracks = tabStream.getVideoTracks();
      if (vTracks.length < 1) {
        throw new Error('No video in the shared source. Try another tab or pick a window that includes the meeting.');
      }
      const tabAT = tabStream.getAudioTracks();
      if (tabAT.length < 1) {
        if (!includeMicrophone) {
          throw new Error('No tab audio. Make sure the tab is playing sound and is not muted, then try again.');
        }
        const mic = await getMicrophone();
        toStop.push(mic);
        if (mic.getAudioTracks().length < 1) {
          throw new Error('The microphone is unavailable. Check permissions and try again.');
        }
        return {
          stream: new MediaStream([...vTracks, ...mic.getAudioTracks()]),
          release,
          sourceTracks: sources.flatMap((x) => x.getTracks()),
        };
      }
      const tabOnly = new MediaStream(tabAT);
      tabPlaybackCtx = await playCapturedTabAudio(tabOnly);
      if (!includeMicrophone) {
        return {
          stream: new MediaStream([...vTracks, ...tabAT]),
          release,
          sourceTracks: sources.flatMap((x) => x.getTracks()),
        };
      }

      const mic = await getMicrophone();
      toStop.push(mic);
      const { out, context } = await mixSystemAndMic(tabOnly, mic);
      mixCtx = context;
      const mixedOut = out.getAudioTracks();
      if (mixedOut.length < 1) {
        throw new Error('Could not mix tab and microphone audio.');
      }
      return {
        stream: new MediaStream([...vTracks, mixedOut[0]!]),
        release,
        sourceTracks: sources.flatMap((x) => x.getTracks()),
      };
    }

    const vStream = await navigator.mediaDevices.getUserMedia(captureSplitConstraints(streamId, 'video', sourceKind));
    toStop.push(vStream);
    sources.push(vStream);
    const vTracks = vStream.getVideoTracks();
    if (vTracks.length < 1) {
      throw new Error('No video in the shared source. Try another tab or pick a window that includes the meeting.');
    }

    let aStream: MediaStream | null = null;
    try {
      aStream = await navigator.mediaDevices.getUserMedia(captureSplitConstraints(streamId, 'audio', sourceKind));
      toStop.push(aStream);
    sources.push(aStream);
    } catch {
      aStream = null;
    }
    const tabAT = aStream ? aStream.getAudioTracks() : [];

    if (tabAT.length < 1) {
      if (!includeMicrophone) {
        throw new Error(
          'No tab or system audio. Turn the microphone on in the header, or for desktop enable “Share system audio” in the picker.'
        );
      }
      const mic = await getMicrophone();
      toStop.push(mic);
      if (mic.getAudioTracks().length < 1) {
        throw new Error('The microphone is unavailable. Check permissions and try again.');
      }
      return {
        stream: new MediaStream([...vTracks, ...mic.getAudioTracks()]),
        release,
        sourceTracks: sources.flatMap((x) => x.getTracks()),
      };
    }

    if (!includeMicrophone) {
      return {
        stream: new MediaStream([...vTracks, ...tabAT]),
        release,
        sourceTracks: sources.flatMap((x) => x.getTracks()),
      };
    }

    const mic = await getMicrophone();
    toStop.push(mic);
    const tabOnly = new MediaStream(tabAT);
    const { out, context } = await mixSystemAndMic(tabOnly, mic);
    mixCtx = context;
    const mixedOut = out.getAudioTracks();
    if (mixedOut.length < 1) {
      throw new Error('Could not mix system and microphone audio.');
    }
    return {
      stream: new MediaStream([...vTracks, mixedOut[0]!]),
      release,
      sourceTracks: sources.flatMap((x) => x.getTracks()),
    };
  } catch (e) {
    release();
    throw e;
  }
}

function streamForRecorder(base: MediaStream, mode: RecordingMode): MediaStream {
  if (mode === 'video') {
    return base;
  }
  const at = base.getAudioTracks();
  if (at.length < 1) {
    throw new Error('No audio in the shared source. Pick a source that includes system or tab audio.');
  }
  return new MediaStream([...at]);
}

function pickMime(mode: RecordingMode): string | undefined {
  if (mode === 'video') {
    const a = 'video/webm;codecs=vp9,opus';
    const b = 'video/webm;codecs=vp8,opus';
    if (MediaRecorder.isTypeSupported(a)) {
      return a;
    }
    if (MediaRecorder.isTypeSupported(b)) {
      return b;
    }
  }
  const au = 'audio/webm;codecs=opus';
  if (MediaRecorder.isTypeSupported(au)) {
    return au;
  }
  return undefined;
}

async function startRecording(m: StartRecordingMessage): Promise<void> {
  if (current) {
    // A previous capture is still attached (e.g. service worker restarted and lost track of it).
    // Stop it so its parts are queued and finalized, but do not wait for its upload: the new stream
    // id expires within seconds, so it has to be consumed right away.
    void stopRecorderAndWaitForR2().catch(() => undefined);
  }
  const includeMicrophone = m.includeMicrophone !== false;
  const {
    stream: raw,
    release: releaseCapture,
    sourceTracks,
  } = await acquireCaptureStream(m.streamId, m.mode, m.sourceKind, includeMicrophone);
  let media: MediaStream;
  try {
    media = streamForRecorder(raw, m.mode);
  } catch (error) {
    releaseCapture();
    throw error;
  }
  const mimeType = pickMime(m.mode);
  const partIndex = { n: 0 };

  const handle: RecordingHandle = {
    media,
    releaseCapture,
    segmenter: null,
    stopping: false,
    finished: null,
    writeChain: Promise.resolve(),
    apiBase: m.apiBase.replace(/\/$/, ''),
    accessToken: m.accessToken,
    workspaceId: m.workspaceId,
    recordingId: m.recordingId,
    mediaStartedAtMs: Date.now(),
    pausedAtMs: null,
    pausedTotalMs: 0,
    moments: [],
    partsProduced: () => partIndex.n,
    finalizeDone: false,
    mediaEndedAtMs: null,
    heartbeatGone: false,
  };

  // Persist the recording before any media flows, so a crash at any point is recoverable.
  try {
    await putRecording({
      recordingId: handle.recordingId,
      apiBase: handle.apiBase,
      accessToken: handle.accessToken,
      workspaceId: handle.workspaceId,
      partsProduced: 0,
      phase: 'recording',
      captureStartSec: Math.floor(handle.mediaStartedAtMs / 1000),
      captureEndSec: null,
      droppedParts: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  } catch (error) {
    releaseCapture();
    throw error;
  }

  /** Save a piece of the part being recorded (crash recovery), in order with the part writes. */
  const partialSeq = new Map<number, number>();
  const savePartial = (ordinal: number, chunk: Blob): void => {
    const seq = partialSeq.get(ordinal) ?? 0;
    partialSeq.set(ordinal, seq + 1);
    handle.writeChain = handle.writeChain.then(() =>
      putPartial({ recordingId: handle.recordingId, ordinal, seq, blob: chunk, at: Date.now() }).catch((e) =>
        console.warn('paper: could not save the part in progress', e)
      )
    );
  };

  /** Write the part to IndexedDB (durable), then let the drain loop upload it. */
  const enqueuePart = (blob: Blob, ordinal: number): void => {
    if (blob.size < 1) {
      return;
    }
    const part = partIndex.n++;
    partialSeq.delete(ordinal);
    handle.writeChain = handle.writeChain.then(async () => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          // Replaces the pieces saved while this part was recorded (one transaction).
          await putPartReplacingPartials({ recordingId: handle.recordingId, part, blob, attempts: 0, createdAt: Date.now() }, ordinal);
          const row = await mutateRecording(handle.recordingId, (r) => ({ partsProduced: Math.max(r.partsProduced, part + 1) }));
          if (!row) {
            // Recording row is gone (deleted/aborted on the server): this part can never upload.
            await deletePart(handle.recordingId, part).catch(() => undefined);
            return;
          }
          kickDrain(handle.recordingId);
          return;
        } catch (e) {
          console.error('paper: could not persist part locally', { part, attempt }, e);
          await new Promise((r) => setTimeout(r, 200 * attempt));
        }
      }
      // IndexedDB unusable (quota / corruption): upload straight from memory so the audio still
      // reaches Paper. Not awaited — must not block later parts.
      void uploadBlobDirect(
        { apiBase: handle.apiBase, accessToken: handle.accessToken, workspaceId: handle.workspaceId, recordingId: handle.recordingId },
        part,
        blob
      );
    });
  };

  /**
   * End the capture (Stop, track ended, recorder failed). Synchronously stops the live recorder;
   * once its last part is handed over, releases the tab / mic, waits for the part to be queued,
   * marks the recording stopped and waits (bounded) for the upload to finalize. Idempotent.
   */
  const finishRecording = (): Promise<StopResult> => {
    if (handle.finished) {
      return handle.finished;
    }
    handle.stopping = true;
    const mediaEndedAtMs = Date.now();
    handle.mediaEndedAtMs = mediaEndedAtMs;
    const flushed = handle.segmenter ? handle.segmenter.stop() : Promise.resolve();
    detachCurrent(handle);
    handle.finished = (async (): Promise<StopResult> => {
      // The recorder is already stopped; release the capture only after its encoder delivered the
      // last part (the segmenter gives up waiting after 10 s), as before.
      await flushed;
      handle.releaseCapture();
      await handle.writeChain;
      const startSec = Math.floor(handle.mediaStartedAtMs / 1000);
      const row = await mutateRecording(handle.recordingId, (r) => ({
        phase: 'stopped',
        partsProduced: Math.max(r.partsProduced, partIndex.n),
        captureEndSec: Math.max(startSec, Math.floor(mediaEndedAtMs / 1000)),
      }));
      // Tell the service worker capture ended (badge, state, recording page) — also when it ended
      // on its own (tab closed / navigated, track ended, recording deleted on the server).
      void chrome.runtime
        .sendMessage({ type: 'PAPER_OFFSCREEN_RECORDING_ENDED', recordingId: handle.recordingId, discarded: !row })
        .catch(() => undefined);
      if (!row) {
        handle.heartbeatGone = true;
        updateHeartbeat();
        updateKeepalive();
        return { finalized: false, pendingParts: 0, discarded: true };
      }
      kickDrain(handle.recordingId);
      void waitForFinalized(handle.recordingId, MAX_FINALIZE_WATCH_MS).then((ok) => {
        if (ok) handle.finalizeDone = true;
        updateHeartbeat();
      });
      const finalized = await waitForFinalized(handle.recordingId, STOP_WAIT_MS);
      const pendingParts = finalized ? 0 : await pendingPartsFor(handle.recordingId);
      if (!finalized) {
        console.warn('paper: upload still in progress after stop; continuing in background', {
          recordingId: handle.recordingId,
          pendingParts,
        });
      }
      updateKeepalive();
      return { finalized, pendingParts };
    })();
    return handle.finished;
  };
  handle.finishRecording = finishRecording;

  const segmenter = createSegmenter({
    partMs: CHUNK_MS,
    overlapMs: PART_OVERLAP_MS,
    mimeType,
    createRecorder: () => new MediaRecorder(media, mimeType ? { mimeType } : undefined),
    onPart: enqueuePart,
    timesliceMs: PART_TIMESLICE_MS,
    onChunk: savePartial,
    onFatal: (error) => {
      console.error('paper: MediaRecorder cannot continue; finishing recording', error);
      void finishRecording();
    },
    log: (message, extra) => console.warn(`paper: ${message}`, extra ?? ''),
  });
  try {
    segmenter.start();
  } catch (error) {
    // Nothing was recorded: drop the local row; the worker aborts the server row on this error.
    releaseCapture();
    await deleteRecording(handle.recordingId).catch(() => undefined);
    throw error instanceof Error ? error : new Error(String(error));
  }
  handle.segmenter = segmenter;
  current = handle;
  lastEnded = null;
  updateKeepalive();
  updateHeartbeat();
  void sendHeartbeat(handle);
  kickDrain(handle.recordingId);

  const onSourceEnded = (track: MediaStreamTrack): void => {
    if (handle.stopping) {
      return;
    }
    console.warn(
      '[paper] capture track ended (finishing recording)',
      JSON.stringify({ kind: track.kind, label: track.label, recordingId: m.recordingId })
    );
    void finishRecording();
  };
  // Watch both the recorded tracks and the raw source tracks: when tab/system audio is mixed with
  // the mic through an AudioContext, the recorded track never ends even if the tab is closed.
  const watched = new Set<MediaStreamTrack>([...media.getTracks(), ...(sourceTracks ?? [])]);
  watched.forEach((track) => {
    track.addEventListener('ended', () => onSourceEnded(track));
  });
}

/**
 * Stops the capture, waits (bounded) for queued parts to upload and `/finalize` to succeed.
 * If the network is slow/down, returns `{ finalized: false }` and uploads continue in the
 * background (and after browser restarts) from the IndexedDB queue — nothing is lost.
 */
async function stopRecorderAndWaitForR2(): Promise<StopResult> {
  const h = current;
  if (!h) {
    // Capture already ended on its own (tab closed, track ended): report its upload outcome
    // instead of claiming it is finalized.
    if (lastEnded?.finished) {
      return lastEnded.finished;
    }
    return { finalized: true, pendingParts: 0 };
  }
  return h.finishRecording!();
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const m = message as Record<string, unknown> & { target?: string; type?: string };
  if (m.target !== 'paper-offscreen') {
    return false;
  }

  if (m.type === 'PAPER_OFFSCREEN_START_RECORDING') {
    const msg = m as StartRecordingMessage;
    void (async () => {
      try {
        if (
          typeof msg.streamId !== 'string' ||
          (msg.mode !== 'audio' && msg.mode !== 'video') ||
          (msg.sourceKind !== 'tab' && msg.sourceKind !== 'desktop')
        ) {
          sendResponse({ ok: false, error: 'Invalid recording request' });
          return;
        }
        if (!msg.apiBase || !msg.accessToken || !msg.workspaceId || !msg.recordingId) {
          sendResponse({ ok: false, error: 'Missing recording context' });
          return;
        }
        await startRecording({
          ...(msg as StartRecordingMessage),
          includeMicrophone: (msg as { includeMicrophone?: boolean }).includeMicrophone !== false,
        });
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          ...(errorCode(error) ? { code: errorCode(error) } : {}),
        });
      }
    })();
    return true;
  }

  if (m.type === 'PAPER_OFFSCREEN_STOP_RECORDING') {
    void (async () => {
      try {
        const r = await stopRecorderAndWaitForR2();
        sendResponse({
          ok: true as const,
          finalized: r.finalized,
          pendingParts: r.pendingParts,
          ...(r.discarded ? { discarded: true } : {}),
        });
      } catch (error) {
        sendResponse({ ok: false as const, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (m.type === 'PAPER_OFFSCREEN_STATUS') {
    const h = current;
    sendResponse({
      ok: true,
      recording: h != null && !h.stopping,
      recordingId: h?.recordingId ?? null,
      startedAt: h?.mediaStartedAtMs ?? null,
      uploading: isDraining(),
      paused: h != null && h.pausedAtMs != null,
      recordedMs: h ? recordedMs(h) : null,
      moments: h?.moments.length ?? 0,
    });
    return false;
  }

  if (m.type === 'PAPER_OFFSCREEN_SET_PAUSED') {
    sendResponse(setPaused((m as { paused?: unknown }).paused === true));
    return false;
  }

  if (m.type === 'PAPER_OFFSCREEN_MARK_MOMENT') {
    void markMoment().then(sendResponse);
    return true;
  }

  if (m.type === 'PAPER_OFFSCREEN_RESUME_UPLOADS') {
    void resumeAll(current?.recordingId ?? null, documentLoadedAt)
      .then((n) => {
        updateKeepalive();
        sendResponse({ ok: true, recordings: n });
      })
      .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true;
  }

  return false;
});

// Offscreen document (re)created: pick up any recordings left from a crash / browser restart.
void resumeAll(null, documentLoadedAt)
  .then((n) => {
    if (n > 0) console.log('paper: resuming queued uploads for', n, 'recording(s)');
    updateKeepalive();
  })
  .catch((e) => console.error('paper: resume uploads failed', e));

export {};
