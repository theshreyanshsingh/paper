import { getObjectBytes, listObjectKeysForPrefix } from '../lib/r2-s3-read';
import { RECORDING_TIMESLICE_MS, transcribeWebmWithOpenRouter } from '../lib/openrouter-stt';

export type SttSegment = {
  text: string;
  startMs: number;
  endMs: number;
  speakerLabel?: string;
};

type Source =
  | { kind: 'object'; r2ObjectKey: string; openRouterSttModel?: string }
  | { kind: 'recording'; r2Prefix: string; wallClockMs?: number; openRouterSttModel?: string };

/** Recording parts are always `part-#####.webm` (Worker + extension): video (`video/webm` vp8/vp9+opus) or audio-only (`audio/webm` opus). */
function isPartWebmKey(key: string): boolean {
  return /part-\d+\.webm$/i.test(key);
}

function sortPartKeys(keys: string[]): string[] {
  return [...keys].sort((a, b) => {
    const na = a.match(/part-(\d+)\.webm$/i)?.[1];
    const nb = b.match(/part-(\d+)\.webm$/i)?.[1];
    if (na != null && nb != null) {
      return Number(na) - Number(nb);
    }
    return a.localeCompare(b);
  });
}

/**
 * Download from R2 (S3 API) and transcribe with OpenRouter `video_url` (WebM data URL).
 * Same R2 credentials as the Worker; requires `OPENROUTER_API_KEY`.
 */
export async function transcribeSource(source: Source): Promise<SttSegment[]> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    throw new Error('Set OPENROUTER_API_KEY for speech-to-text');
  }

  if (source.kind === 'object') {
    const buf = await getObjectBytes(source.r2ObjectKey);
    if ('error' in buf) {
      throw new Error(buf.error);
    }
    const text = await transcribeWebmWithOpenRouter(buf, {
      model: source.openRouterSttModel,
    });
    if (!text) {
      return [];
    }
    return [{ text, startMs: 0, endMs: 60_000, speakerLabel: undefined }];
  }

  const listed = await listObjectKeysForPrefix(source.r2Prefix);
  if ('error' in listed) {
    throw new Error(listed.error);
  }
  const rawCount = listed.length;
  let keys = listed.filter(isPartWebmKey);
  keys = sortPartKeys(keys);
  if (keys.length === 0) {
    console.warn(
      '[stt] no part-*.webm for prefix; raw list count=%s, prefix=%j sample=%j',
      rawCount,
      source.r2Prefix,
      listed.slice(0, 5)
    );
    return [];
  }

  /** MediaRecorder time-slice blobs are not always valid stand-alone WebM; concat in part order (extension order) matches one continuous stream. */
  const bufs: Buffer[] = [];
  for (const key of keys) {
    const buf = await getObjectBytes(key);
    if ('error' in buf) {
      throw new Error(buf.error);
    }
    bufs.push(buf);
  }
  const merged = Buffer.concat(bufs);
  const text = await transcribeWebmWithOpenRouter(merged, {
    model: source.openRouterSttModel,
  });
  if (!text) {
    console.warn(
      '[stt] OpenRouter returned empty transcript (silence, unparsable media, or model refused). parts=%d mergedBytes=%d prefix=%j',
      keys.length,
      merged.byteLength,
      source.r2Prefix
    );
    return [];
  }
  const sliceTotal = Math.max(RECORDING_TIMESLICE_MS, keys.length * RECORDING_TIMESLICE_MS);
  const cap = source.kind === 'recording' && source.wallClockMs != null && source.wallClockMs > 0
    ? source.wallClockMs
    : null;
  const endMs = cap != null ? Math.min(sliceTotal, cap) : sliceTotal;
  return [
    {
      text,
      startMs: 0,
      endMs,
      speakerLabel: undefined,
    },
  ];
}
