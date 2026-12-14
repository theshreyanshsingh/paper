import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordingPartTranscriptionQueuedEvent } from '@paper/shared';

const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00]);
const credential = { apiKey: 'sk-test', source: 'platform', workspaceId: 'ws_1' };

const resolveOpenRouterCredential = vi.fn(async () => credential);
const getObjectBytes = vi.fn(async () => WEBM);
const transcribe = vi.fn(async () => [{ startSec: 0, endSec: 2, text: 'hello' }]);

vi.mock('../lib/openrouter-key', () => ({ resolveOpenRouterCredential }));
vi.mock('../lib/r2-s3-read', () => ({ getObjectBytes }));
vi.mock('../lib/openrouter-stt', () => ({ transcribeWebmWithOpenRouterTimedSegments: transcribe }));

const { isRetranscribePartEvent, processRecordingPartTranscription, serializeTimedPartStt } = await import(
  './recording-part-stt'
);

/** `recording_part_stt` rows in the Worker, keyed by part index. */
let rows: Map<number, string>;
let upserts: Array<{ partIndex: number; text: string }>;

beforeEach(() => {
  vi.stubEnv('PAPER_API_BASE', 'https://api.test');
  vi.stubEnv('PAPER_INTERNAL_SECRET', 'secret');
  rows = new Map();
  upserts = [];
  resolveOpenRouterCredential.mockClear();
  getObjectBytes.mockClear();
  transcribe.mockClear();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    expect(url.pathname).toBe('/v1/internal/recording/rec_1/part-stt');
    if ((init?.method ?? 'GET') === 'GET') {
      const only = url.searchParams.get('partIndex');
      const parts = [...rows]
        .filter(([i]) => only === null || i === Number(only))
        .map(([partIndex, text]) => ({ partIndex, text }));
      return Response.json({ parts });
    }
    const body = JSON.parse(String(init?.body)) as { partIndex: number; text: string };
    upserts.push(body);
    rows.set(body.partIndex, body.text);
    return Response.json({ ok: true });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function partEvent(over: Partial<RecordingPartTranscriptionQueuedEvent> = {}): RecordingPartTranscriptionQueuedEvent {
  return {
    type: 'recording.part.transcription.queued',
    workspaceId: 'ws_1',
    recordingId: 'rec_1',
    partIndex: 2,
    r2ObjectKey: 'ws_1/rec_1/part-00002.webm',
    idempotencyKey: 'rec-rec_1-part-2',
    ...over,
  };
}

describe('processRecordingPartTranscription', () => {
  it('transcribes a part that has no row yet', async () => {
    rows.set(1, 'other part');
    await processRecordingPartTranscription(partEvent());
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(upserts).toEqual([{ partIndex: 2, text: serializeTimedPartStt([{ startSec: 0, endSec: 2, text: 'hello' }]) }]);
  });

  it('skips a part that is already transcribed (merge did it inline, or the upload was retried)', async () => {
    rows.set(2, 'already there');
    await processRecordingPartTranscription(partEvent());
    await processRecordingPartTranscription(partEvent({ openRouterSttModel: 'google/gemini-2.5-flash' }));
    expect(getObjectBytes).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(resolveOpenRouterCredential).not.toHaveBeenCalled();
    expect(upserts).toEqual([]);
    expect(rows.get(2)).toBe('already there');
  });

  it('transcribes again in a Regenerate run, with the chosen model', async () => {
    rows.set(2, 'stale text');
    await processRecordingPartTranscription(
      partEvent({ idempotencyKey: 'rec-rec_1-part-2-re-1765000000000', openRouterSttModel: 'google/gemini-2.5-flash' })
    );
    expect(transcribe).toHaveBeenCalledWith(WEBM, credential, { model: 'google/gemini-2.5-flash' });
    expect(upserts).toHaveLength(1);
    expect(rows.get(2)).not.toBe('stale text');
  });
});

describe('isRetranscribePartEvent', () => {
  it('recognises the part jobs a Regenerate merge queues', () => {
    expect(isRetranscribePartEvent({ idempotencyKey: 'rec-r1-part-0-re-1765000000000' })).toBe(true);
    expect(isRetranscribePartEvent({ idempotencyKey: 'rec-r1-part-0' })).toBe(false);
    expect(isRetranscribePartEvent({ idempotencyKey: 'rec-re-1-part-3' })).toBe(false);
    expect(isRetranscribePartEvent({ idempotencyKey: 'rec-r1-part-0-regen', retranscribe: true })).toBe(true);
    expect(isRetranscribePartEvent({ idempotencyKey: 'rec-r1-part-0', retranscribe: false })).toBe(false);
  });
});
