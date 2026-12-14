/**
 * Durable upload queue for recording parts (IndexedDB, shared by the offscreen document and the
 * service worker — same extension origin).
 *
 * Every MediaRecorder part is written here *before* it is uploaded and deleted only after the
 * Worker acknowledged it. If the network drops, the API hiccups, the offscreen document is torn
 * down or the browser is closed mid-meeting, the parts survive and are uploaded (and the
 * recording finalized) as soon as the extension runs again.
 *
 * The part being recorded is saved too, a few seconds at a time (`partials`): after a crash or a
 * browser quit those pieces become the recording's last part, so at most a few seconds are lost.
 */

const DB_NAME = 'paper-upload-queue';
const DB_VERSION = 2;
const PARTS = 'parts';
const RECORDINGS = 'recordings';
/** Pieces of the part being recorded, keyed [recordingId, ordinal, seq]. */
const PARTIALS = 'partials';

export type QueuedPart = {
  recordingId: string;
  part: number;
  blob: Blob;
  attempts: number;
  createdAt: number;
};

/** A moment marked while recording; sent with finalize. `offsetMs` is recorded time (pauses excluded). */
export type QueuedMoment = { id: string; offsetMs: number; label?: string };

/** `at`: when the piece was saved (ms), the latest moment a crashed recording is known to reach. */
export type QueuedPartial = { recordingId: string; ordinal: number; seq: number; blob: Blob; at: number };

export type QueuedRecording = {
  recordingId: string;
  apiBase: string;
  accessToken: string;
  workspaceId: string;
  /** Number of parts produced so far (next part index). */
  partsProduced: number;
  /** `recording` while MediaRecorder runs; `stopped` once capture ended and finalize is owed. */
  phase: 'recording' | 'stopped';
  captureStartSec: number;
  captureEndSec: number | null;
  /** Parts given up on (permanent error / too old). Finalize then uses `allowPartial`. */
  droppedParts: number;
  createdAt: number;
  updatedAt: number;
  /** Moments marked while recording (extension 1.2.0+). */
  moments?: QueuedMoment[];
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PARTS)) {
        db.createObjectStore(PARTS, { keyPath: ['recordingId', 'part'] });
      }
      if (!db.objectStoreNames.contains(RECORDINGS)) {
        db.createObjectStore(RECORDINGS, { keyPath: 'recordingId' });
      }
      if (!db.objectStoreNames.contains(PARTIALS)) {
        db.createObjectStore(PARTIALS, { keyPath: ['recordingId', 'ordinal', 'seq'] });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      // A newer version (extension update) wants to upgrade: let it.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('IndexedDB open failed'));
    };
  });
  return dbPromise;
}

function reqDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

async function withStore<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(store, mode);
  const result = await reqDone(fn(tx.objectStore(store)));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
  return result;
}

export async function putRecording(r: QueuedRecording): Promise<void> {
  await withStore(RECORDINGS, 'readwrite', (s) => s.put({ ...r, updatedAt: Date.now() }));
}

export async function getRecording(recordingId: string): Promise<QueuedRecording | undefined> {
  return (await withStore(RECORDINGS, 'readonly', (s) => s.get(recordingId))) as QueuedRecording | undefined;
}

/**
 * Atomic read-modify-write of one recording row (single readwrite transaction), so concurrent
 * updates (part counter, phase, token, dropped count) cannot overwrite each other.
 */
export async function mutateRecording(
  recordingId: string,
  fn: (cur: QueuedRecording) => Partial<Omit<QueuedRecording, 'recordingId'>>
): Promise<QueuedRecording | undefined> {
  const db = await openDb();
  return new Promise<QueuedRecording | undefined>((resolve, reject) => {
    const tx = db.transaction(RECORDINGS, 'readwrite');
    const store = tx.objectStore(RECORDINGS);
    let next: QueuedRecording | undefined;
    const get = store.get(recordingId);
    get.onsuccess = () => {
      const cur = get.result as QueuedRecording | undefined;
      if (!cur) return;
      next = { ...cur, ...fn(cur), recordingId, updatedAt: Date.now() };
      store.put(next);
    };
    tx.oncomplete = () => resolve(next);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function updateRecording(
  recordingId: string,
  patch: Partial<Omit<QueuedRecording, 'recordingId'>>
): Promise<QueuedRecording | undefined> {
  return mutateRecording(recordingId, () => patch);
}

export async function listRecordings(): Promise<QueuedRecording[]> {
  return (await withStore(RECORDINGS, 'readonly', (s) => s.getAll())) as QueuedRecording[];
}

/** Delete the recording row and all its queued parts in one transaction. */
export async function deleteRecording(recordingId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([RECORDINGS, PARTS, PARTIALS], 'readwrite');
    tx.objectStore(RECORDINGS).delete(recordingId);
    tx.objectStore(PARTS).delete(IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]));
    tx.objectStore(PARTIALS).delete(partialsRange(recordingId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Delete the recording row only if it has no queued parts left (one transaction). A part queued
 * after the drain loop listed parts (e.g. the final segment racing a finalize) is kept, and the
 * row with it, so it still gets uploaded. Returns true when the row was deleted.
 */
export async function deleteRecordingIfDrained(recordingId: string): Promise<boolean> {
  const db = await openDb();
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction([RECORDINGS, PARTS], 'readwrite');
    let deleted = false;
    const count = tx
      .objectStore(PARTS)
      .count(IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]));
    count.onsuccess = () => {
      if (count.result === 0) {
        tx.objectStore(RECORDINGS).delete(recordingId);
        deleted = true;
      }
    };
    tx.oncomplete = () => resolve(deleted);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** Delete parts whose recording row no longer exists (they can never be uploaded or finalized). */
export async function deleteOrphanParts(): Promise<number> {
  const db = await openDb();
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction([RECORDINGS, PARTS, PARTIALS], 'readwrite');
    let removed = 0;
    const recKeys = tx.objectStore(RECORDINGS).getAllKeys();
    recKeys.onsuccess = () => {
      const live = new Set(recKeys.result.map((k) => String(k)));
      for (const storeName of [PARTS, PARTIALS]) {
        const store = tx.objectStore(storeName);
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result) {
            const recordingId = Array.isArray(key) ? String(key[0]) : '';
            if (!live.has(recordingId)) {
              store.delete(key);
              if (storeName === PARTS) removed++;
            }
          }
        };
      }
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function putPart(p: QueuedPart): Promise<void> {
  await withStore(PARTS, 'readwrite', (s) => s.put(p));
}

function partialsRange(recordingId: string, ordinal?: number): IDBKeyRange {
  return ordinal == null
    ? IDBKeyRange.bound([recordingId, 0, 0], [recordingId, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER])
    : IDBKeyRange.bound([recordingId, ordinal, 0], [recordingId, ordinal, Number.MAX_SAFE_INTEGER]);
}

/** Save a piece of the part being recorded (crash recovery). */
export async function putPartial(p: QueuedPartial): Promise<void> {
  await withStore(PARTIALS, 'readwrite', (s) => s.put(p));
}

/**
 * Queue a finished part and drop the pieces saved while it was recorded, in one transaction: a
 * crash can never leave both (the audio would be uploaded twice) or neither.
 */
export async function putPartReplacingPartials(p: QueuedPart, ordinal: number): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PARTS, PARTIALS], 'readwrite');
    tx.objectStore(PARTS).put(p);
    tx.objectStore(PARTIALS).delete(partialsRange(p.recordingId, ordinal));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * After a crash: turn the pieces of parts that were still being recorded into queued parts, in
 * recording order, numbered after every part already produced. One transaction. Returns how many
 * parts were added and when the newest piece was saved (0 when none).
 */
export async function recoverPartials(recordingId: string): Promise<{ added: number; lastAt: number }> {
  const db = await openDb();
  return new Promise<{ added: number; lastAt: number }>((resolve, reject) => {
    const tx = db.transaction([RECORDINGS, PARTS, PARTIALS], 'readwrite');
    let added = 0;
    let lastAt = 0;
    const recReq = tx.objectStore(RECORDINGS).get(recordingId);
    const partKeysReq = tx.objectStore(PARTS).getAllKeys(IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]));
    const piecesReq = tx.objectStore(PARTIALS).getAll(partialsRange(recordingId));
    piecesReq.onsuccess = () => {
      const rec = recReq.result as QueuedRecording | undefined;
      const pieces = piecesReq.result as QueuedPartial[];
      tx.objectStore(PARTIALS).delete(partialsRange(recordingId));
      if (!rec || pieces.length === 0) return;
      let next = rec.partsProduced;
      for (const key of partKeysReq.result) {
        if (Array.isArray(key)) next = Math.max(next, Number(key[1]) + 1);
      }
      const byOrdinal = new Map<number, QueuedPartial[]>();
      for (const p of pieces) {
        const list = byOrdinal.get(p.ordinal) ?? [];
        list.push(p);
        byOrdinal.set(p.ordinal, list);
      }
      const now = Date.now();
      for (const p of pieces) lastAt = Math.max(lastAt, p.at || 0);
      for (const ordinal of [...byOrdinal.keys()].sort((a, b) => a - b)) {
        const list = byOrdinal.get(ordinal)!.sort((a, b) => a.seq - b.seq);
        const type = list[0]!.blob.type || 'audio/webm';
        const blob = new Blob(
          list.map((x) => x.blob),
          { type }
        );
        if (blob.size < 1) continue;
        tx.objectStore(PARTS).put({ recordingId, part: next, blob, attempts: 0, createdAt: now } satisfies QueuedPart);
        next++;
        added++;
      }
      if (added > 0) {
        // `updatedAt` stays: it dates the capture end, not this recovery.
        tx.objectStore(RECORDINGS).put({ ...rec, partsProduced: next });
      }
    };
    tx.oncomplete = () => resolve({ added, lastAt });
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function deletePart(recordingId: string, part: number): Promise<void> {
  await withStore(PARTS, 'readwrite', (s) => s.delete([recordingId, part]));
}

/** Parts still waiting to upload for one recording, ordered by part index. */
export async function listParts(recordingId: string): Promise<QueuedPart[]> {
  const range = IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]);
  const rows = (await withStore(PARTS, 'readonly', (s) => s.getAll(range))) as QueuedPart[];
  return rows.sort((a, b) => a.part - b.part);
}

export async function countPendingParts(recordingId: string): Promise<number> {
  const range = IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]);
  return withStore(PARTS, 'readonly', (s) => s.count(range));
}

/** True when any recording still has parts to upload or a finalize owed. */
export async function hasPendingWork(): Promise<boolean> {
  try {
    return (await listRecordings()).length > 0;
  } catch {
    return false;
  }
}
