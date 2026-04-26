import type { RecordingMode } from '@paper/shared';

const CHUNK_MS = 4_000;
const MAX_IN_FLIGHT_UPLOADS = 3;
const MAX_UPLOAD_ATTEMPTS = 3;

type StartRecordingMessage = {
  target: 'paper-offscreen';
  type: 'PAPER_OFFSCREEN_START_RECORDING';
  streamId: string;
  sourceKind: 'tab' | 'desktop';
  mode: RecordingMode;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  recordingId: string;
};

type RecordingHandle = {
  media: MediaStream;
  recorder: MediaRecorder;
  uploadPromises: Promise<void>[];
  inFlightUploads: number;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  recordingId: string;
  /** Fulfilled in `onstop` after in-flight R2 part PUTs and `/finalize` succeed. */
  awaitStop: { resolve: () => void; reject: (e: Error) => void } | null;
  pipelineSettled: boolean;
};

let current: RecordingHandle | null = null;

function stopActiveMedia(): void {
  current?.media.getTracks().forEach((t) => t.stop());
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

function captureConstraints(streamId: string, mode: RecordingMode, sourceKind: 'tab' | 'desktop'): MediaStreamConstraints {
  const chromeMediaSource = sourceKind === 'tab' ? 'tab' : 'desktop';
  return {
    audio: {
      mandatory: {
        chromeMediaSource,
        chromeMediaSourceId: streamId,
      },
    } as MediaTrackConstraints,
    video:
      mode === 'video'
        ? ({
            mandatory: {
              chromeMediaSource,
              chromeMediaSourceId: streamId,
            },
          } as MediaTrackConstraints)
        : false,
  };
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
  expectedParts: number
): Promise<void> {
  const url = `${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(
    recordingId
  )}/finalize`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ expectedParts }),
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Finalize ${r.status}: ${t}`);
  }
}

async function startRecording(m: StartRecordingMessage): Promise<void> {
  stopActiveMedia();
  const raw = await navigator.mediaDevices.getUserMedia(captureConstraints(m.streamId, m.mode, m.sourceKind));
  let media: MediaStream;
  try {
    media = streamForRecorder(raw, m.mode);
  } catch (error) {
    raw.getTracks().forEach((track) => track.stop());
    throw error;
  }
  const mimeType = pickMime(m.mode);
  const rec = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
  raw.getTracks().forEach((track) => {
    track.onended = () => {
      if (rec.state !== 'inactive') {
        rec.stop();
      }
    };
  });
  const partIndex = { n: 0 };
  const uploadPromises: Promise<void>[] = [];

  const handle: RecordingHandle = {
    media: raw,
    recorder: rec,
    uploadPromises,
    inFlightUploads: 0,
    apiBase: m.apiBase.replace(/\/$/, ''),
    accessToken: m.accessToken,
    workspaceId: m.workspaceId,
    recordingId: m.recordingId,
    awaitStop: null,
    pipelineSettled: false,
  };
  current = handle;

  rec.ondataavailable = (e) => {
    if (e.data.size < 1) {
      return;
    }
    const part = partIndex.n++;
    const p = putPart(
      handle.apiBase,
      handle.accessToken,
      handle.workspaceId,
      handle.recordingId,
      part,
      e.data
    );
    handle.inFlightUploads++;
    if (handle.inFlightUploads >= MAX_IN_FLIGHT_UPLOADS && handle.recorder.state === 'recording') {
      handle.recorder.pause();
    }
    uploadPromises.push(
      p
        .then(() => {
          console.log('paper: uploaded part', part);
        })
        .finally(() => {
          handle.inFlightUploads = Math.max(0, handle.inFlightUploads - 1);
          if (handle.inFlightUploads < MAX_IN_FLIGHT_UPLOADS && handle.recorder.state === 'paused') {
            handle.recorder.resume();
          }
        })
    );
  };

  rec.onerror = (ev) => {
    console.error('paper: MediaRecorder error', (ev as ErrorEvent).message);
  };

  rec.onstop = () => {
    void (async () => {
      let err: Error | undefined;
      try {
        await Promise.all(handle.uploadPromises);
        const n = partIndex.n;
        await postFinalize(
          handle.apiBase,
          handle.accessToken,
          handle.workspaceId,
          handle.recordingId,
          n
        );
      } catch (e) {
        err = e instanceof Error ? e : new Error(String(e));
        console.error('paper: finish recording failed', err);
      } finally {
        settleStopPromise(handle, err);
        stopActiveMedia();
      }
    })();
  };

  rec.start(CHUNK_MS);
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
  if (h.recorder.state === 'inactive') {
    return;
  }
  h.pipelineSettled = false;
  const done = new Promise<void>((resolve, reject) => {
    h.awaitStop = { resolve, reject };
  });
  try {
    if (typeof h.recorder.requestData === 'function') {
      h.recorder.requestData();
    }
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
        await startRecording(msg);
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
