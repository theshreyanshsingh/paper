/**
 * Uploads queued recording parts (see `lib/upload-queue.ts`) and finalizes recordings, with
 * retries that survive network drops, API errors, token expiry and browser restarts.
 */
import {
  countPendingParts,
  deleteOrphanParts,
  deletePart,
  deleteRecording,
  deleteRecordingIfDrained,
  getRecording,
  listParts,
  listRecordings,
  mutateRecording,
  putPart,
  recoverPartials,
  updateRecording,
  type QueuedPart,
  type QueuedRecording,
} from '../lib/upload-queue';

const PART_TIMEOUT_MS = 120_000;
/**
 * Slowest upload rate we still wait for. A fixed timeout on big video parts made slow uplinks
 * time out on the same parts forever; the per-part timeout grows with the part size instead.
 */
const MIN_UPLOAD_BYTES_PER_SEC = 25 * 1024;
const FINALIZE_TIMEOUT_MS = 30_000;
const UPLOAD_CONCURRENCY = 2;
/** Extension JWTs live 7 days; parts older than this can never be uploaded with the captured identity. */
const MAX_PART_AGE_MS = 6.5 * 24 * 60 * 60 * 1000;
/**
 * Stop retrying finalize this long after the recording started: the token can no longer work, and
 * the server reconciler auto-finalizes recordings that stop receiving parts.
 */
const MAX_FINALIZE_AGE_MS = MAX_PART_AGE_MS;
const MAX_BACKOFF_MS = 60_000;
/** Minimum wait after an auth failure (token expired / other account signed in). */
const AUTH_BACKOFF_MS = 30_000;

type UploadOutcome = 'ok' | 'retry' | 'timeout' | 'drop' | 'gone' | 'auth';

export type UploaderHooks = {
  /** Fresh session token from the service worker (after a 401), or null. */
  refreshToken: () => Promise<string | null>;
  /** The server no longer accepts this recording (deleted / aborted); its local queue was discarded. */
  onRecordingGone: (recordingId: string) => void;
  log: (msg: string, extra?: unknown) => void;
};

let hooks: UploaderHooks = {
  refreshToken: async () => null,
  onRecordingGone: () => undefined,
  log: (msg, extra) => console.log(`paper uploader: ${msg}`, extra ?? ''),
};

export function configureUploader(h: Partial<UploaderHooks>): void {
  hooks = { ...hooks, ...h };
}

const draining = new Map<string, Promise<void>>();
const wakers = new Map<string, () => void>();
const finalizedWaiters = new Map<string, Array<(ok: boolean) => void>>();

function sleepOrWake(recordingId: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done(): void {
      clearTimeout(t);
      if (wakers.get(recordingId) === done) wakers.delete(recordingId);
      resolve();
    }
    wakers.set(recordingId, done);
  });
}

function backoff(failures: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.max(0, failures - 1));
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

if (typeof self !== 'undefined' && 'addEventListener' in self) {
  // Network came back: retry everything immediately instead of waiting out the backoff.
  self.addEventListener('online', () => {
    for (const wake of [...wakers.values()]) wake();
  });
}

/** `sub` + `wid` from an extension JWT (no verification; only used to match identities). */
function tokenIdentity(token: string): { sub?: string; wid?: string } {
  try {
    const payload = token.split('.')[1] ?? '';
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const o = JSON.parse(json) as { sub?: unknown; wid?: unknown };
    return { sub: typeof o.sub === 'string' ? o.sub : undefined, wid: typeof o.wid === 'string' ? o.wid : undefined };
  } catch {
    return {};
  }
}

function recordingUrl(rec: QueuedRecording, suffix: string): string {
  return `${rec.apiBase}/v1/workspaces/${encodeURIComponent(rec.workspaceId)}/recordings/${encodeURIComponent(
    rec.recordingId
  )}${suffix}`;
}

function classify(status: number): UploadOutcome {
  // 403 = token/workspace mismatch: an auth problem, never a reason to delete audio.
  if (status === 401 || status === 403) return 'auth';
  // 404 = recording deleted on the server; 410 = aborted. Identity is verified before we
  // ever switch tokens (see refreshAuth), so a 404 cannot come from a different account.
  if (status === 404 || status === 410) return 'gone';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'retry';
  return 'drop';
}

async function uploadOnce(rec: QueuedRecording, p: QueuedPart): Promise<UploadOutcome> {
  if (p.blob.size < 1) return 'drop';
  let body: ArrayBuffer;
  try {
    body = await p.blob.arrayBuffer();
  } catch (e) {
    // Blob backing data is gone (NotReadableError): retrying can never succeed.
    hooks.log(`part ${p.part} unreadable locally; dropping`, e instanceof Error ? e.message : String(e));
    return 'drop';
  }
  try {
    const digest = await crypto.subtle.digest('SHA-256', body);
    const checksum = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const timeoutMs = Math.max(PART_TIMEOUT_MS, Math.ceil(body.byteLength / MIN_UPLOAD_BYTES_PER_SEC) * 1000);
    const r = await fetch(recordingUrl(rec, `/parts/${p.part}`), {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${rec.accessToken}`,
        'Content-Type': p.blob.type || 'application/octet-stream',
        'X-Paper-Part-Sha256': checksum,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.ok) return 'ok';
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    hooks.log(`part ${p.part} → HTTP ${r.status}`, detail);
    return classify(r.status);
  } catch (e) {
    hooks.log(`part ${p.part} network error`, e instanceof Error ? e.message : String(e));
    return e instanceof DOMException && e.name === 'TimeoutError' ? 'timeout' : 'retry';
  }
}

async function finalizeOnce(rec: QueuedRecording, allowPartial: boolean): Promise<UploadOutcome | 'incomplete'> {
  try {
    const endSec = rec.captureEndSec ?? Math.floor(rec.updatedAt / 1000);
    const r = await fetch(recordingUrl(rec, '/finalize'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rec.accessToken}` },
      body: JSON.stringify({
        expectedParts: rec.partsProduced,
        captureStartedAtSec: rec.captureStartSec,
        captureEndedAtSec: Math.max(rec.captureStartSec, endSec),
        ...(allowPartial ? { allowPartial: true } : {}),
        ...(rec.moments && rec.moments.length > 0 ? { moments: rec.moments } : {}),
      }),
      signal: AbortSignal.timeout(FINALIZE_TIMEOUT_MS),
    });
    if (r.ok) return 'ok';
    const body = (await r.text().catch(() => '')).slice(0, 300);
    hooks.log(`finalize → HTTP ${r.status}`, body);
    if (r.status === 409) return 'incomplete';
    return classify(r.status);
  } catch (e) {
    hooks.log('finalize network error', e instanceof Error ? e.message : String(e));
    return 'retry';
  }
}

function notifyFinalized(recordingId: string, ok: boolean): void {
  const ws = finalizedWaiters.get(recordingId) ?? [];
  finalizedWaiters.delete(recordingId);
  for (const w of ws) w(ok);
}

async function refreshAuth(rec: QueuedRecording): Promise<QueuedRecording | null> {
  const token = await hooks.refreshToken().catch(() => null);
  if (!token || token === rec.accessToken) return null;
  // Only adopt a token for the same user + workspace the recording belongs to. A session for a
  // different account would get 403/404 and must never cause queued audio to be discarded.
  const was = tokenIdentity(rec.accessToken);
  const now = tokenIdentity(token);
  if (!now.sub || now.sub !== was.sub || now.wid !== rec.workspaceId) {
    hooks.log('current session belongs to another account/workspace; keeping parts until the original account signs in');
    return null;
  }
  return (await updateRecording(rec.recordingId, { accessToken: token })) ?? null;
}

async function drainLoop(recordingId: string): Promise<void> {
  let failures = 0;
  /** Dropped to 1 after a part upload timed out: parallel uploads on a slow uplink both time out. */
  let concurrency = UPLOAD_CONCURRENCY;
  for (;;) {
    let rec = await getRecording(recordingId);
    if (!rec) {
      notifyFinalized(recordingId, false);
      return;
    }
    const parts = await listParts(recordingId);

    if (parts.length === 0) {
      if (rec.phase !== 'stopped') {
        await sleepOrWake(recordingId, 30_000);
        continue;
      }
      let outcome = await finalizeOnce(rec, rec.droppedParts > 0);
      if (outcome === 'incomplete') {
        // Server is missing parts we believe were uploaded; finalize with what it has.
        outcome = await finalizeOnce(rec, true);
      }
      if (outcome === 'auth') {
        const next = await refreshAuth(rec);
        if (next) continue;
      }
      if (outcome === 'ok') {
        // Only drop the row if nothing was queued meanwhile (a late final part must still upload;
        // the server accepts parts after finalize and re-merges).
        if (await deleteRecordingIfDrained(recordingId)) {
          hooks.log(`recording ${recordingId} finalize ok`);
          notifyFinalized(recordingId, true);
          return;
        }
        failures = 0;
        continue;
      }
      if (outcome === 'gone' || outcome === 'drop' || outcome === 'incomplete') {
        hooks.log(`recording ${recordingId} finalize ${outcome}`);
        await deleteRecording(recordingId);
        notifyFinalized(recordingId, false);
        return;
      }
      if (Date.now() - rec.createdAt > MAX_FINALIZE_AGE_MS) {
        hooks.log(`recording ${recordingId} could not be finalized for too long (${outcome}); giving up`);
        await deleteRecording(recordingId);
        notifyFinalized(recordingId, false);
        return;
      }
      failures++;
      await sleepOrWake(recordingId, outcome === 'auth' ? Math.max(backoff(failures), AUTH_BACKOFF_MS) : backoff(failures));
      continue;
    }

    let progressed = false;
    let authFailed = false;
    let gone = false;
    let timedOut = false;
    let cursor = 0;
    const current = rec;
    const worker = async (): Promise<void> => {
      while (cursor < parts.length && !gone && !authFailed) {
        const p = parts[cursor++]!;
        if (Date.now() - p.createdAt > MAX_PART_AGE_MS) {
          await deletePart(recordingId, p.part);
          await mutateRecording(recordingId, (r) => ({ droppedParts: r.droppedParts + 1 }));
          current.droppedParts++;
          continue;
        }
        const outcome = await uploadOnce(current, p);
        if (outcome === 'ok') {
          await deletePart(recordingId, p.part);
          progressed = true;
        } else if (outcome === 'drop') {
          hooks.log(`dropping part ${p.part} (permanent error)`);
          await deletePart(recordingId, p.part);
          await mutateRecording(recordingId, (r) => ({ droppedParts: r.droppedParts + 1 }));
          current.droppedParts++;
        } else if (outcome === 'gone') {
          gone = true;
        } else if (outcome === 'auth') {
          authFailed = true;
        } else {
          if (outcome === 'timeout') timedOut = true;
          await putPart({ ...p, attempts: p.attempts + 1 });
          // Stop this pass on the first transient failure; the backoff below applies.
          cursor = parts.length;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, parts.length) }, worker));
    if (timedOut && concurrency > 1) {
      hooks.log(`part upload timed out; uploading ${recordingId} one part at a time`);
      concurrency = 1;
    }

    if (gone) {
      hooks.log(`recording ${recordingId} no longer accepts uploads (deleted/aborted); discarding local parts`);
      await deleteRecording(recordingId);
      notifyFinalized(recordingId, false);
      hooks.onRecordingGone(recordingId);
      return;
    }
    if (authFailed) {
      rec = (await refreshAuth(current)) ?? undefined;
      if (rec) continue;
      failures++;
      // Token is invalid and the user is not signed in again yet: keep parts, retry slowly.
      await sleepOrWake(recordingId, Math.max(backoff(failures), AUTH_BACKOFF_MS));
      continue;
    }
    if (progressed) {
      failures = 0;
      continue;
    }
    failures++;
    await sleepOrWake(recordingId, backoff(failures));
  }
}

/** Start (or wake) the drain loop for a recording. Idempotent. */
export function kickDrain(recordingId: string): void {
  const wake = wakers.get(recordingId);
  if (wake) wake();
  if (draining.has(recordingId)) return;
  const run = drainLoop(recordingId)
    .catch((e) => {
      hooks.log(`drain loop crashed for ${recordingId}; restarting in 5s`, e instanceof Error ? e.message : String(e));
      setTimeout(() => kickDrain(recordingId), 5_000);
    })
    .finally(() => {
      draining.delete(recordingId);
    });
  draining.set(recordingId, run);
}

/** Resolves true once the recording was finalized, false on timeout/discard (upload continues in background). */
export function waitForFinalized(recordingId: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const list = finalizedWaiters.get(recordingId) ?? [];
    let settled = false;
    const t = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs);
    list.push((ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      resolve(ok);
    });
    finalizedWaiters.set(recordingId, list);
  });
}

/**
 * Last-resort path when a part cannot be written to IndexedDB: upload it straight from memory
 * with retries (bounded, ~10 min). The drain loop's finalize later reconciles counts.
 */
export async function uploadBlobDirect(
  target: Pick<QueuedRecording, 'apiBase' | 'accessToken' | 'workspaceId' | 'recordingId'>,
  part: number,
  blob: Blob
): Promise<boolean> {
  const rec = { ...target, partsProduced: 0, phase: 'recording', captureStartSec: 0, captureEndSec: null, droppedParts: 0, createdAt: Date.now(), updatedAt: Date.now() } as QueuedRecording;
  for (let attempt = 1; attempt <= 12; attempt++) {
    const outcome = await uploadOnce(rec, { recordingId: rec.recordingId, part, blob, attempts: attempt, createdAt: Date.now() });
    if (outcome === 'ok') return true;
    if (outcome === 'drop' || outcome === 'gone') return false;
    await new Promise((r) => setTimeout(r, backoff(attempt)));
  }
  hooks.log(`direct upload of part ${part} gave up`);
  return false;
}

export function isDraining(): boolean {
  return draining.size > 0;
}

export async function pendingPartsFor(recordingId: string): Promise<number> {
  return countPendingParts(recordingId).catch(() => 0);
}

/**
 * Resume every recording left in the queue (after a crash, browser restart, or offscreen
 * re-creation). A recording still marked `recording` that is not `liveRecordingId` lost its
 * MediaRecorder: finalize it with what was captured.
 */
export function resumeAll(liveRecordingId: string | null, createdBefore = Date.now()): Promise<number> {
  // One pass at a time (the page load and the service worker both ask on startup): a second pass
  // then sees the recording already `stopped` and never rewrites its recovered end time.
  const run = resumeChain.then(() => resumeAllNow(liveRecordingId, createdBefore));
  resumeChain = run.catch(() => undefined);
  return run;
}

let resumeChain: Promise<unknown> = Promise.resolve();

async function resumeAllNow(liveRecordingId: string | null, createdBefore: number): Promise<number> {
  const orphans = await deleteOrphanParts().catch(() => 0);
  if (orphans > 0) hooks.log(`removed ${orphans} queued part(s) whose recording no longer exists`);
  const recs = await listRecordings();
  for (const r of recs) {
    if (r.recordingId === liveRecordingId) continue;
    // Started after this document loaded: owned by a live recorder, not a crashed one.
    if (r.createdAt >= createdBefore) continue;
    if (r.phase === 'recording') {
      hooks.log(`recovering interrupted recording ${r.recordingId}`);
      // The part that was being recorded when it was cut off: saved a few seconds at a time.
      const rec = await recoverPartials(r.recordingId).catch((e) => {
        hooks.log(`could not recover the last part of ${r.recordingId}`, e instanceof Error ? e.message : String(e));
        return { added: 0, lastAt: 0 };
      });
      if (rec.added > 0) hooks.log(`recovered ${rec.added} unfinished part(s) of ${r.recordingId}`);
      const endMs = Math.max(r.updatedAt, rec.lastAt);
      await updateRecording(r.recordingId, { phase: 'stopped', captureEndSec: Math.floor(endMs / 1000) });
    }
    kickDrain(r.recordingId);
  }
  return recs.length;
}
