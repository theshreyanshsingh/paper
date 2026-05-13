import type { RecordingMode } from '@paper/shared';

const CHUNK_MS = 20_000;

/** Device mic: match `app/mic-grant/embed.ts` (same gUM + primer key). */
const MIC_GUM: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};
const MAX_UPLOAD_ATTEMPTS = 3;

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

type RecordingHandle = {
  media: MediaStream;
  releaseCapture: () => void;
  recorder: MediaRecorder | null;
  segmentTimer: number | null;
  stopping: boolean;
  uploadPromises: Promise<void>[];
  inFlightUploads: number;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  recordingId: string;
  /** `Date.now()` right after `MediaRecorder.start` (ms since epoch) — for accurate server `started_at` on finalize. */
  mediaStartedAtMs: number;
  /** Fulfilled in `onstop` after in-flight R2 part PUTs and `/finalize` succeed. */
  awaitStop: { resolve: () => void; reject: (e: Error) => void } | null;
  pipelineSettled: boolean;
};

let current: RecordingHandle | null = null;

function stopActiveMedia(): void {
  if (current) {
    current.releaseCapture();
  }
  current = null;
}

function settleStopPromise(h: RecordingHandle, err?: Error): void {
  if (h.pipelineSettled) {
    return;
  }
  h.pipelineSettled = true;
  const d = h.awaitStop;
  h.awaitStop = null;
  if (!d) {
    return;
  }
  if (err) {
    d.reject(err);
  } else {
    d.resolve();
  }
}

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
      const tabAT = aStream.getAudioTracks();
      if (tabAT.length < 1) {
        if (!includeMicrophone) {
          throw new Error(
            'No tab or system audio. Turn the microphone on in the header, or pick a source with sound. For desktop, enable “Share system audio” in the picker.'
          );
        }
        const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
        toStop.push(mic);
        if (mic.getAudioTracks().length < 1) {
          throw new Error('The microphone is unavailable. Check browser permissions and try again.');
        }
        return {
          stream: new MediaStream(mic.getAudioTracks()),
          release,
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
        };
      }
      const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
      toStop.push(mic);
      const { out, context } = await mixSystemAndMic(tabOnly, mic);
      mixCtx = context;
      return {
        stream: out,
        release,
      };
    }

    if (sourceKind === 'tab') {
      const tabStream = await navigator.mediaDevices.getUserMedia(captureTabVideoConstraints(streamId));
      toStop.push(tabStream);
      const vTracks = tabStream.getVideoTracks();
      if (vTracks.length < 1) {
        throw new Error('No video in the shared source. Try another tab or pick a window that includes the meeting.');
      }
      const tabAT = tabStream.getAudioTracks();
      if (tabAT.length < 1) {
        if (!includeMicrophone) {
          throw new Error('No tab audio. Make sure the tab is playing sound and is not muted, then try again.');
        }
        const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
        toStop.push(mic);
        if (mic.getAudioTracks().length < 1) {
          throw new Error('The microphone is unavailable. Check permissions and try again.');
        }
        return {
          stream: new MediaStream([...vTracks, ...mic.getAudioTracks()]),
          release,
        };
      }
      const tabOnly = new MediaStream(tabAT);
      tabPlaybackCtx = await playCapturedTabAudio(tabOnly);
      if (!includeMicrophone) {
        return {
          stream: new MediaStream([...vTracks, ...tabAT]),
          release,
        };
      }

      const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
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
      };
    }

    const vStream = await navigator.mediaDevices.getUserMedia(captureSplitConstraints(streamId, 'video', sourceKind));
    toStop.push(vStream);
    const vTracks = vStream.getVideoTracks();
    if (vTracks.length < 1) {
      throw new Error('No video in the shared source. Try another tab or pick a window that includes the meeting.');
    }

    let aStream: MediaStream | null = null;
    try {
      aStream = await navigator.mediaDevices.getUserMedia(captureSplitConstraints(streamId, 'audio', sourceKind));
      toStop.push(aStream);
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
      const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
      toStop.push(mic);
      if (mic.getAudioTracks().length < 1) {
        throw new Error('The microphone is unavailable. Check permissions and try again.');
      }
      return {
        stream: new MediaStream([...vTracks, ...mic.getAudioTracks()]),
        release,
      };
    }

    if (!includeMicrophone) {
      return {
        stream: new MediaStream([...vTracks, ...tabAT]),
        release,
      };
    }

    const mic = await navigator.mediaDevices.getUserMedia(MIC_GUM);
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

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function putPart(
  apiBase: string,
  accessToken: string,
  workspaceId: string,
  recordingId: string,
  part: number,
  blob: Blob
): Promise<void> {
  const checksum = await sha256Hex(blob);
  const url = `${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(
    recordingId
  )}/parts/${part}`;
  let lastError = '';
  for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt++) {
    const r = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': blob.type || 'application/octet-stream',
        'X-Paper-Part-Sha256': checksum,
      },
      body: blob,
    });
    if (r.ok) {
      return;
    }
    lastError = await r.text();
    await sleep(250 * attempt);
  }
  throw new Error(`Part ${part} upload failed after retries: ${lastError}`);
}

async function postFinalize(
  apiBase: string,
  accessToken: string,
  workspaceId: string,
  recordingId: string,
  expectedParts: number,
  capture: { startSec: number; endSec: number }
): Promise<void> {
  const url = `${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(
    recordingId
  )}/finalize`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      expectedParts,
      captureStartedAtSec: capture.startSec,
      captureEndedAtSec: capture.endSec,
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Finalize ${r.status}: ${t}`);
  }
}

async function startRecording(m: StartRecordingMessage): Promise<void> {
  stopActiveMedia();
  const includeMicrophone = m.includeMicrophone !== false;
  const { stream: raw, release: releaseCapture } = await acquireCaptureStream(
    m.streamId,
    m.mode,
    m.sourceKind,
    includeMicrophone
  );
  let media: MediaStream;
  try {
    media = streamForRecorder(raw, m.mode);
  } catch (error) {
    releaseCapture();
    throw error;
  }
  const mimeType = pickMime(m.mode);
  const partIndex = { n: 0 };
  const uploadPromises: Promise<void>[] = [];

  const handle: RecordingHandle = {
    media,
    releaseCapture,
    recorder: null,
    segmentTimer: null,
    stopping: false,
    uploadPromises,
    inFlightUploads: 0,
    apiBase: m.apiBase.replace(/\/$/, ''),
    accessToken: m.accessToken,
    workspaceId: m.workspaceId,
    recordingId: m.recordingId,
    mediaStartedAtMs: 0,
    awaitStop: null,
    pipelineSettled: false,
  };
  current = handle;

  const clearSegmentTimer = (): void => {
    if (handle.segmentTimer != null) {
      clearTimeout(handle.segmentTimer);
      handle.segmentTimer = null;
    }
  };

  const uploadPart = (blob: Blob): void => {
    if (blob.size < 1) {
      return;
    }
    const part = partIndex.n++;
    const p = putPart(
      handle.apiBase,
      handle.accessToken,
      handle.workspaceId,
      handle.recordingId,
      part,
      blob
    );
    handle.inFlightUploads++;
    uploadPromises.push(
      p
        .then(() => {
          console.log('paper: uploaded part', part);
        })
        .finally(() => {
          handle.inFlightUploads = Math.max(0, handle.inFlightUploads - 1);
        })
    );
  };

  const finishRecording = (mediaEndedAtMs: number): void => {
    clearSegmentTimer();
    void (async () => {
      let err: Error | undefined;
      try {
        await Promise.all(handle.uploadPromises);
        const n = partIndex.n;
        const startSec = Math.max(0, Math.floor(handle.mediaStartedAtMs / 1000));
        const endSec = Math.max(startSec, Math.floor(mediaEndedAtMs / 1000));
        await postFinalize(handle.apiBase, handle.accessToken, handle.workspaceId, handle.recordingId, n, {
          startSec,
          endSec,
        });
      } catch (e) {
        err = e instanceof Error ? e : new Error(String(e));
        console.error('paper: finish recording failed', err);
      } finally {
        settleStopPromise(handle, err);
        stopActiveMedia();
      }
    })();
  };

  const startSegmentRecorder = (): void => {
    if (handle.stopping || current !== handle) {
      return;
    }
    const rec = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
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
      clearSegmentTimer();
      if (chunks.length > 0) {
        uploadPart(new Blob(chunks, { type: chunks[0]?.type || mimeType || 'video/webm' }));
      }
      if (handle.stopping || current !== handle) {
        finishRecording(Date.now());
        return;
      }
      startSegmentRecorder();
    };
    rec.start();
    handle.segmentTimer = window.setTimeout(() => {
      if (rec.state !== 'inactive') {
        rec.stop();
      }
    }, CHUNK_MS);
  };

  media.getTracks().forEach((track) => {
    track.onended = () => {
      console.warn(
        '[paper] capture track ended (MediaRecorder will stop)',
        JSON.stringify({
          kind: track.kind,
          label: track.label,
          muted: track.muted,
          recordingId: m.recordingId,
        })
      );
      handle.stopping = true;
      clearSegmentTimer();
      if (handle.recorder && handle.recorder.state !== 'inactive') {
        handle.recorder.stop();
      } else {
        finishRecording(Date.now());
      }
    };
  });

  const startedAt = Date.now();
  handle.mediaStartedAtMs = startedAt;
  startSegmentRecorder();
}

/**
 * Stops the MediaRecorder, waits for in-flight R2 part uploads, then for `/finalize`
 * to succeed. Callers (service worker) should await this so the tab is not torn down
 * before the upload pipeline runs.
 */
async function stopRecorderAndWaitForR2(): Promise<void> {
  const h = current;
  if (!h) {
    return;
  }
  if (!h.recorder || h.recorder.state === 'inactive') {
    return;
  }
  h.pipelineSettled = false;
  const done = new Promise<void>((resolve, reject) => {
    h.awaitStop = { resolve, reject };
  });
  try {
    h.stopping = true;
    if (h.segmentTimer != null) {
      clearTimeout(h.segmentTimer);
      h.segmentTimer = null;
    }
    h.recorder.requestData();
  } catch (e) {
    console.warn('paper: MediaRecorder.requestData', e);
  }
  h.recorder.stop();
  await done;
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
        if (
          !msg.apiBase ||
          !msg.accessToken ||
          !msg.workspaceId ||
          !msg.recordingId
        ) {
          sendResponse({ ok: false, error: 'Missing recording context' });
          return;
        }
        await startRecording({
          ...(msg as StartRecordingMessage),
          includeMicrophone: (msg as { includeMicrophone?: boolean }).includeMicrophone !== false,
        });
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (m.type === 'PAPER_OFFSCREEN_STOP_RECORDING') {
    void (async () => {
      try {
        await stopRecorderAndWaitForR2();
        sendResponse({ ok: true as const });
      } catch (error) {
        sendResponse({ ok: false as const, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  return false;
});

export {};
