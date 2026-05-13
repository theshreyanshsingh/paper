import { z } from 'zod';

/**
 * Single Web Speech result chunk length (Chrome can emit long finals on long utterances).
 * Matches recording segment API ceiling order-of-magnitude.
 */
const MAX_SEGMENT_TEXT = 128_000;
const MAX_SEGMENTS = 50_000;

/**
 * Payloads with serialized JSON larger than this use `PUT .../browser-speech-r2` (R2), not D1.
 * Keeps D1 rows small; hour-long captures stay smooth via one streaming-friendly upload.
 */
export const BROWSER_SPEECH_D1_INLINE_MAX_BYTES = 450_000;

/** Max total characters across all segments (raw speech text, before JSON wrappers). */
export const MAX_BROWSER_SPEECH_TOTAL_CHARS = 12_000_000;

/**
 * Max request body for `PUT .../browser-speech-r2` (UTF-8 JSON). Below typical Worker request limits.
 */
export const MAX_BROWSER_SPEECH_R2_BODY_BYTES = 96 * 1024 * 1024;

/** Fixed basename under `r2_prefix` for large browser-speech JSON. */
export const BROWSER_SPEECH_R2_BASENAME = 'browser-speech-raw.json';

export function browserSpeechR2ObjectKey(r2Prefix: string): string {
  return `${r2Prefix.replace(/\/$/, '')}/${BROWSER_SPEECH_R2_BASENAME}`;
}

/** @deprecated use BROWSER_SPEECH_D1_INLINE_MAX_BYTES */
export const MAX_BROWSER_SPEECH_DB_BYTES = BROWSER_SPEECH_D1_INLINE_MAX_BYTES;

const browserSpeechSegmentSchema = z.object({
  text: z.string().min(1).max(MAX_SEGMENT_TEXT),
  startMs: z.number().int().min(0).optional(),
  endMs: z.number().int().min(0).optional(),
});

export const browserSpeechPutBodySchema = z
  .object({
    v: z.literal(1),
    segments: z.array(browserSpeechSegmentSchema).min(0).max(MAX_SEGMENTS),
    locale: z.string().min(2).max(32).optional(),
  })
  .superRefine((data, ctx) => {
    let total = 0;
    for (const s of data.segments) {
      total += s.text.length;
    }
    if (total > MAX_BROWSER_SPEECH_TOTAL_CHARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Segments exceed ${MAX_BROWSER_SPEECH_TOTAL_CHARS} characters total`,
      });
    }
  });

export type BrowserSpeechPutBody = z.infer<typeof browserSpeechPutBodySchema>;

export function serializeBrowserSpeechForDatabase(body: BrowserSpeechPutBody): string {
  return JSON.stringify(body);
}

export type BrowserSpeechParseResult = {
  payload: BrowserSpeechPutBody | null;
  /** Joined text passed to the regeneration LLM. */
  plainTextForModel: string;
};

/** Aligns with `recording_transcript_segments.text` max in workers. */
export const BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX = 64_000;

/** Caps how many segment rows + embed jobs we enqueue per recording (very long sessions). */
export const BROWSER_SPEECH_JOB_MAX_EMBED_SEGMENTS = 500;

export type TimedSpeechSegment = {
  text: string;
  startMs: number;
  endMs: number;
  speakerLabel?: string;
};

/**
 * Normalize Web Speech timestamps: monotonic timeline, minimum duration, optional wall-clock clamp.
 * Does not run an LLM — display transcript comes from these segments.
 */
export function browserSpeechPayloadToTimedSegments(
  payload: BrowserSpeechPutBody,
  opts?: { wallClockMs?: number; textMax?: number }
): TimedSpeechSegment[] {
  const textMax = opts?.textMax ?? BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX;
  const cap = opts?.wallClockMs != null && opts.wallClockMs > 0 ? opts.wallClockMs : null;
  const minDur = 80;
  let lastEnd = 0;
  const out: TimedSpeechSegment[] = [];

  for (const s of payload.segments) {
    const rawText = s.text.trim();
    if (!rawText) continue;
    const text = rawText.length > textMax ? rawText.slice(0, textMax) : rawText;

    let startMs = s.startMs ?? lastEnd;
    let endMs = s.endMs ?? startMs + minDur;

    if (endMs < startMs) {
      endMs = startMs + minDur;
    }
    if (startMs < lastEnd) {
      startMs = lastEnd;
      if (endMs < startMs + minDur) {
        endMs = startMs + minDur;
      }
    }
    if (endMs <= startMs) {
      endMs = startMs + minDur;
    }
    lastEnd = endMs;
    out.push({ text, startMs, endMs });
  }

  if (cap != null && out.length > 0) {
    for (const seg of out) {
      if (seg.endMs > cap) {
        seg.endMs = cap;
      }
      if (seg.startMs > seg.endMs) {
        seg.startMs = Math.max(0, seg.endMs - minDur);
      }
    }
    lastEnd = out[out.length - 1]!.endMs;
    if (lastEnd > cap) {
      out[out.length - 1]!.endMs = cap;
    }
  }

  return out;
}

/** Merge consecutive timed segments so embedding / DB churn stays bounded on long captures. */
export function mergeTimedSegmentsForCap(
  segments: TimedSpeechSegment[],
  maxCount: number,
  textMax: number
): TimedSpeechSegment[] {
  if (segments.length <= maxCount) {
    return segments.map((s) => ({
      ...s,
      text: s.text.length > textMax ? s.text.slice(0, textMax) : s.text,
    }));
  }
  const ratio = Math.ceil(segments.length / maxCount);
  const out: TimedSpeechSegment[] = [];
  for (let i = 0; i < segments.length; i += ratio) {
    const chunk = segments.slice(i, i + ratio);
    let text = chunk
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!text) continue;
    if (text.length > textMax) text = text.slice(0, textMax);
    out.push({
      text,
      startMs: chunk[0]!.startMs,
      endMs: chunk[chunk.length - 1]!.endMs,
    });
  }
  return out;
}

/**
 * Parse D1 `browser_speech_raw`: canonical JSON from the extension, or legacy plain string.
 */
export function parseBrowserSpeechRawColumn(raw: string | null | undefined): BrowserSpeechParseResult {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return { payload: null, plainTextForModel: '' };
  }
  try {
    const unknown: unknown = JSON.parse(trimmed);
    const p = browserSpeechPutBodySchema.safeParse(unknown);
    if (!p.success) {
      return { payload: null, plainTextForModel: trimmed };
    }
    const lines = p.data.segments.map((s) => {
      const t = s.text.trim();
      if (s.startMs != null && s.endMs != null) {
        return `[${s.startMs}–${s.endMs} ms]\n${t}`;
      }
      return t;
    });
    return {
      payload: p.data,
      plainTextForModel: lines.join('\n\n'),
    };
  } catch {
    return { payload: null, plainTextForModel: trimmed };
  }
}
