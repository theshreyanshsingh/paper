import type { RecordingMode } from '@paper/shared';
import { deletePart, mutateRecording, putPart as queuePart, putRecording } from '../lib/upload-queue';
import { configureUploader, isDraining, kickDrain, pendingPartsFor, resumeAll, uploadBlobDirect, waitForFinalized } from './uploader';

const CHUNK_MS = 20_000;

/** Device mic: match `app/mic-grant/embed.ts` (same gUM + primer key). */
const MIC_GUM: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};
/** How long Stop waits for the queue to flush + finalize before handing off to background upload. */
const STOP_WAIT_MS = 45_000;
const KEEPALIVE_MS = 20_000;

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
  recorder: MediaRecorder | null;
  segmentTimer: number | null;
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
  finishRecording?: (mediaEndedAtMs: number) => Promise<StopResult>;
  /**
   * True between any `rec.stop()` (segment rollover or source ended) and its `onstop`. During that
   * gap the recorder is already `inactive` but the last segment has not been queued yet — Stop must
   * wait for `onstop` (which sees `stopping` and finishes) instead of finishing immediately.
   */
  awaitingOnstop: boolean;
  /** Settles like `finished` once `finishRecording` was called (by onstop or directly). */
  finishedSignal: Promise<StopResult>;
  signalFinished: (p: Promise<StopResult>) => void;
};

let current: RecordingHandle | null = null;
/** Last recording that finished on its own; a Stop arriving afterwards waits for its finalize. */
let lastEnded: RecordingHandle | null = null;
const documentLoadedAt = Date.now();

function stopActiveMedia(h: RecordingHandle): void {
  h.releaseCapture();
  if (current === h) {
    current = null;
    lastEnded = h;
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
    // Finish it properly so its parts are uploaded and finalized instead of being discarded.
    await stopRecorderAndWaitForR2().catch(() => undefined);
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
    recorder: null,
    segmentTimer: null,
    stopping: false,
    finished: null,
    writeChain: Promise.resolve(),
    apiBase: m.apiBase.replace(/\/$/, ''),
    accessToken: m.accessToken,
    workspaceId: m.workspaceId,
    recordingId: m.recordingId,
    mediaStartedAtMs: Date.now(),
    awaitingOnstop: false,
    finishedSignal: Promise.resolve({ finalized: true, pendingParts: 0 }),
    signalFinished: () => undefined,
  };
  handle.finishedSignal = new Promise<StopResult>((resolve) => {
    // Resolving with a promise adopts its outcome.
    handle.signalFinished = (p) => resolve(p);
  });

  // Persist the recording before any media flows, so a crash at any point is recoverable.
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
  current = handle;
  lastEnded = null;
  updateKeepalive();
  kickDrain(handle.recordingId);

  const clearSegmentTimer = (): void => {
    if (handle.segmentTimer != null) {
      clearTimeout(handle.segmentTimer);
      handle.segmentTimer = null;
    }
  };

  /** Write the part to IndexedDB (durable), then let the drain loop upload it. */
  const enqueuePart = (blob: Blob): void => {
    if (blob.size < 1) {
      return;
    }
    const part = partIndex.n++;
    handle.writeChain = handle.writeChain.then(async () => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await queuePart({ recordingId: handle.recordingId, part, blob, attempts: 0, createdAt: Date.now() });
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

  const finishRecording = (mediaEndedAtMs: number): Promise<StopResult> => {
    if (handle.finished) {
      return handle.finished;
    }
    clearSegmentTimer();
    stopActiveMedia(handle);
    handle.finished = (async (): Promise<StopResult> => {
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
        updateKeepalive();
        return { finalized: false, pendingParts: 0, discarded: true };
      }
      kickDrain(handle.recordingId);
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
    handle.signalFinished(handle.finished);
    return handle.finished;
  };

  const startSegmentRecorder = (): void => {
    if (handle.stopping || current !== handle) {
      return;
    }
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
    } catch (e) {
      console.error('paper: could not create MediaRecorder; finishing recording', e);
      handle.stopping = true;
      void finishRecording(Date.now());
      return;
    }
    handle.recorder = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) {
        chunks.push(e.data);
      }
    };
    rec.onerror = (ev) => {
      console.error('paper: MediaRecorder error', (ev as ErrorEvent).message);
    };
    rec.onstop = () => {
      handle.awaitingOnstop = false;
      clearSegmentTimer();
      if (chunks.length > 0) {
        enqueuePart(new Blob(chunks, { type: chunks[0]?.type || mimeType || 'video/webm' }));
      }
      if (handle.stopping || current !== handle) {
        void finishRecording(Date.now());
        return;
      }
      startSegmentRecorder();
    };
    try {
      rec.start();
    } catch (e) {
      console.error('paper: MediaRecorder.start failed; finishing recording', e);
      handle.stopping = true;
      void finishRecording(Date.now());
      return;
    }
    handle.segmentTimer = window.setTimeout(() => {
      if (rec.state !== 'inactive') {
        handle.awaitingOnstop = true;
        rec.stop();
      }
    }, CHUNK_MS);
  };

  const onSourceEnded = (track: MediaStreamTrack): void => {
    if (handle.stopping) {
      return;
    }
    console.warn(
      '[paper] capture track ended (finishing recording)',
      JSON.stringify({ kind: track.kind, label: track.label, recordingId: m.recordingId })
    );
    handle.stopping = true;
    clearSegmentTimer();
    if (handle.recorder && handle.recorder.state !== 'inactive') {
      // A Stop arriving before this recorder's onstop must wait for it (last segment).
      handle.awaitingOnstop = true;
      handle.recorder.stop();
      // Finish even if onstop never fires (recorder died with its track).
      void waitForFinishOrForce(handle);
    } else if (!handle.awaitingOnstop) {
      void finishRecording(Date.now());
    }
    // else: the pending onstop sees `stopping` and finishes after queuing the last segment.
  };
  // Watch both the recorded tracks and the raw source tracks: when tab/system audio is mixed with
  // the mic through an AudioContext, the recorded track never ends even if the tab is closed.
  const watched = new Set<MediaStreamTrack>([...media.getTracks(), ...(sourceTracks ?? [])]);
  watched.forEach((track) => {
    track.addEventListener('ended', () => onSourceEnded(track));
  });

  handle.finishRecording = finishRecording;
  startSegmentRecorder();
}

function waitForFinishOrForce(h: RecordingHandle): Promise<StopResult> {
  return Promise.race([
    h.finishedSignal,
    new Promise<StopResult>((resolve) => {
      setTimeout(() => {
        if (!h.finished) {
          console.warn('paper: MediaRecorder onstop did not fire; finishing recording');
        }
        resolve(h.finished ?? h.finishRecording!(Date.now()));
      }, 10_000);
    }),
  ]);
}

/**
 * Stops the MediaRecorder, waits (bounded) for queued parts to upload and `/finalize` to succeed.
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
  if (h.finished) {
    return h.finished;
  }
  h.stopping = true;
  if (h.segmentTimer != null) {
    clearTimeout(h.segmentTimer);
    h.segmentTimer = null;
  }
  const rec = h.recorder;
  if (!rec || rec.state === 'inactive') {
    if (h.awaitingOnstop) {
      // A rec.stop() (rollover or source ended) is pending: its onstop queues the last segment,
      // sees `stopping`, and calls finishRecording. Wait for that rather than finishing without it.
      return waitForFinishOrForce(h);
    }
    return h.finishRecording!(Date.now());
  }
  try {
    rec.requestData();
  } catch (e) {
    console.warn('paper: MediaRecorder.requestData', e);
  }
  h.awaitingOnstop = true;
  rec.stop();
  // onstop queues the final segment, sees `stopping`, and calls finishRecording. Guard against a
  // recorder that never fires onstop (track died mid-stop): finish anyway after 10 s.
  return waitForFinishOrForce(h);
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
    });
    return false;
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
