/**
 * Durable upload queue for recording parts (IndexedDB, shared by the offscreen document and the
 * service worker — same extension origin).
 *
 * Every MediaRecorder part is written here *before* it is uploaded and deleted only after the
 * Worker acknowledged it. If the network drops, the API hiccups, the offscreen document is torn
 * down or the browser is closed mid-meeting, the parts survive and are uploaded (and the
 * recording finalized) as soon as the extension runs again.
 */

const DB_NAME = 'paper-upload-queue';
const DB_VERSION = 1;
const PARTS = 'parts';
const RECORDINGS = 'recordings';

export type QueuedPart = {
  recordingId: string;
  part: number;
  blob: Blob;
  attempts: number;
  createdAt: number;
};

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
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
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
    const tx = db.transaction([RECORDINGS, PARTS], 'readwrite');
    tx.objectStore(RECORDINGS).delete(recordingId);
    tx.objectStore(PARTS).delete(IDBKeyRange.bound([recordingId, 0], [recordingId, Number.MAX_SAFE_INTEGER]));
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
    const tx = db.transaction([RECORDINGS, PARTS], 'readwrite');
    let removed = 0;
    const recKeys = tx.objectStore(RECORDINGS).getAllKeys();
    recKeys.onsuccess = () => {
      const live = new Set(recKeys.result.map((k) => String(k)));
      const partsStore = tx.objectStore(PARTS);
      const partKeys = partsStore.getAllKeys();
      partKeys.onsuccess = () => {
        for (const key of partKeys.result) {
          const recordingId = Array.isArray(key) ? String(key[0]) : '';
          if (!live.has(recordingId)) {
            partsStore.delete(key);
            removed++;
          }
        }
      };
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function putPart(p: QueuedPart): Promise<void> {
  await withStore(PARTS, 'readwrite', (s) => s.put(p));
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
