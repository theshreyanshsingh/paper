import type { RecordingTranscriptionRequestedEvent } from '@paper/shared';
import {
  BROWSER_SPEECH_JOB_MAX_EMBED_SEGMENTS,
  BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX,
  browserSpeechPayloadToTimedSegments,
  embedEventSchema,
  mergeTimedSegmentsForCap,
  parseBrowserSpeechRawColumn,
  recordingPartTranscriptionQueuedSchema,
} from '@paper/shared';
import type Redis from 'ioredis';
import { generateRecordingAiSummaryLlm } from '../lib/openrouter-recording-summary';
import { generateRecordingTitleLlm } from '../lib/openrouter-recording-title';
import { RECORDING_TIMESLICE_MS } from '../lib/openrouter-stt';
import type { SttSegment } from './stt-provider';
import { getObjectBytes, listObjectKeysForPrefix } from '../lib/r2-s3-read';
import { deferError, errMessage, internalApiConfig, internalFetch, internalFetchOk, permanentError, retryableError } from '../lib/http';
import { transcribePartObject, upsertPartStt } from './recording-part-stt';
import { deleteEmbeddingsForMeeting } from '../repositories/vectors';
import { bumpMergeGeneration, recordingVectorMeetingId } from '../lib/merge-generation';
import {
  isOpenRouterKeyRejectedError,
  openRouterKeyFailureCode,
  resolveOpenRouterCredential,
  type OpenRouterCredential,
} from '../lib/openrouter-key';
import type { OpenRouterKeyFailureCode } from '@paper/shared';

const synthMeetingId = recordingVectorMeetingId;

/** Worker `segments-bulk` rejects longer segment text (400 → the whole merge would dead-letter). */
const RECORDING_SEGMENT_TEXT_MAX = 64_000;
const PART_STT_WAIT_MIN_MS = 60_000;
const PART_STT_WAIT_CAP_MS = 4 * 60_000;
const PART_STT_WAIT_INTERVAL_MS = 2_000;
/** No new part row for this long ⇒ stop waiting and transcribe the rest inline. */
const PART_STT_STALL_MS = 45_000;
/**
 * Regenerate fans every part out over the queue, so the wait is bounded by progress (stall) rather
 * than a short cap; queued behind other work, the first rows can take a while to appear.
 */
const RETRANSCRIBE_WAIT_CAP_MS = 45 * 60_000;
const RETRANSCRIBE_STALL_MS = 3 * 60_000;
/** Parts still missing after the wait are transcribed inline by the merge job, this many at a time. */
const INLINE_PART_STT_CONCURRENCY = 3;
/**
 * Renewed every `MERGE_LOCK_RENEW_MS` while the merge runs, so the TTL only matters when this
 * process dies mid-merge. Released explicitly when done.
 */
const MERGE_LOCK_TTL_MS = 20 * 60_000;
const MERGE_LOCK_RENEW_MS = 60_000;
const RENEW_LOCK_LUA =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
/** Retry the merge this many times when some parts failed STT before publishing with gaps. */
const PARTIAL_FAILURE_RETRIES = 2;

type MergeLock = { recordingId: string; lost: boolean };

/** Another merge may own the recording now: never write segments / status after losing the lock. */
function assertLockHeld(lock: MergeLock): void {
  if (lock.lost) {
    throw deferError(`merge lock for ${lock.recordingId} was lost; stopping before the next write`, 60_000);
  }
}

/** Truncate to `max` UTF-16 units without splitting a surrogate pair. */
function capSegmentText(text: string, max = RECORDING_SEGMENT_TEXT_MAX): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}


function formatMsClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

function segmentsToTranscriptMarkdown(segments: SttSegment[]): string {
  if (segments.length === 0) {
    return '';
  }
  return segments
    .map((s) => {
      const range = `${formatMsClock(s.startMs)} – ${formatMsClock(s.endMs)}`;
      const sp = s.speakerLabel?.trim() ? `\n*${s.speakerLabel.trim()}*` : '';
      return `**[${range}]**${sp}\n\n${s.text.trim()}`;
    })
    .join('\n\n---\n\n');
}

type CompleteSttPayload = {
  recordingId: string;
  at?: number;
  suggestedTitle?: string;
  transcriptMarkdown?: string;
  aiSummaryMarkdown?: string;
  /** The summary failed because of the workspace's own OpenRouter key (shown on the recording). */
  aiSummaryError?: OpenRouterKeyFailureCode;
};

/**
 * `superseded`: the Worker ignored the update because the recording moved on (Regenerate, or the
 * recorder came back after an early finish and the recording is uploading again).
 */
async function postCompleteStt(payload: CompleteSttPayload): Promise<{ superseded: boolean }> {
  const at = payload.at ?? Math.floor(Date.now() / 1000);
  const body: Record<string, unknown> = { recordingId: payload.recordingId, at };
  if (payload.suggestedTitle && payload.suggestedTitle.trim().length > 0) {
    body.suggestedTitle = payload.suggestedTitle.trim().slice(0, 512);
  }
  if (payload.transcriptMarkdown != null) {
    body.transcriptMarkdown = payload.transcriptMarkdown;
  }
  if (payload.aiSummaryMarkdown != null) {
    body.aiSummaryMarkdown = payload.aiSummaryMarkdown;
  }
  if (payload.aiSummaryError != null) {
    body.aiSummaryError = payload.aiSummaryError;
  }
  const res = await internalFetchOk('/v1/internal/recording/complete-stt', { method: 'POST', body });
  const json = (await res.json().catch(() => null)) as { superseded?: unknown } | null;
  return { superseded: json?.superseded === true };
}

async function resolveBrowserSpeechPayload(base: string, recordingId: string): Promise<string | null> {
  const r = await internalFetch(`/v1/internal/recording/${encodeURIComponent(recordingId)}/browser-speech`);
  let apiHost = '';
  try {
    apiHost = new URL(base).host;
  } catch {
    /* ignore */
  }
  if (r.status === 404) {
    console.warn('[recording-stt] browser-speech GET 404', { recordingId, apiHost });
    return null;
  }
  if (!r.ok) {
    console.warn('[recording-stt] browser-speech GET failed', r.status, apiHost, await r.text());
    return null;
  }
  const j = (await r.json()) as { raw?: string | null; r2Key?: string | null };
  const inline = j.raw?.trim() ?? '';
  if (inline.length > 0) {
    return j.raw ?? null;
  }
  const key = j.r2Key?.trim();
  if (!key) {
    console.warn(
      '[recording-stt] browser-speech empty (inline + r2Key missing). Same API as extension PUT + PAPER_API_BASE?',
      { recordingId, apiHost }
    );
    return null;
  }
  const buf = await getObjectBytes(key);
  if ('error' in buf) {
    console.warn('[recording-stt] browser-speech R2 read failed', key, buf.error);
    return null;
  }
  return buf.toString('utf8');
}

type PartSttRow = { partIndex: number; text: string };

async function fetchRecordingPartStt(recordingId: string): Promise<PartSttRow[]> {
  const r = await internalFetchOk(`/v1/internal/recording/${encodeURIComponent(recordingId)}/part-stt`);
  const j = (await r.json()) as { parts?: PartSttRow[] };
  return Array.isArray(j.parts) ? j.parts : [];
}

function partIndexFromKey(key: string): number | null {
  const m = /\/part-(\d+)\.webm$/i.exec(key);
  return m ? Number(m[1]) : null;
}

/**
 * Part indices that have media in R2 (source of truth for what was uploaded). Falls back to
 * `0..expectedParts-1` if listing fails.
 */
async function uploadedPartKeys(ev: RecordingTranscriptionRequestedEvent): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const keys = await listObjectKeysForPrefix(ev.r2Prefix);
  if (!('error' in keys)) {
    for (const k of keys) {
      const idx = partIndexFromKey(k);
      if (idx != null) out.set(idx, k);
    }
    return out;
  }
  console.warn('[recording-stt] R2 list failed; assuming parts 0..expected-1', ev.recordingId, keys.error);
  const prefix = ev.r2Prefix.replace(/\/$/, '');
  for (let i = 0; i < (ev.expectedParts ?? 0); i++) {
    out.set(i, `${prefix}/part-${String(i).padStart(5, '0')}.webm`);
  }
  return out;
}

/** Queue a part STT job for every uploaded part (producer end, like the Worker's upload enqueue). */
async function enqueuePartJobs(
  ev: RecordingTranscriptionRequestedEvent,
  uploaded: Map<number, string>,
  redis: Redis
): Promise<void> {
  const runId = Date.now();
  const occurredAt = new Date().toISOString();
  const pipe = redis.pipeline();
  let n = 0;
  for (const [partIndex, r2ObjectKey] of uploaded) {
    const p = recordingPartTranscriptionQueuedSchema.safeParse({
      type: 'recording.part.transcription.queued',
      workspaceId: ev.workspaceId,
      recordingId: ev.recordingId,
      partIndex,
      r2ObjectKey,
      idempotencyKey: `rec-${ev.recordingId}-part-${partIndex}-re-${runId}`,
      occurredAt,
      retranscribe: true,
      ...(ev.openRouterSttModel ? { openRouterSttModel: ev.openRouterSttModel } : {}),
    });
    if (!p.success) {
      console.warn('[recording-stt] invalid part STT event (skipping)', ev.recordingId, partIndex, p.error.flatten());
      continue;
    }
    pipe.lpush('paper:queue:transcription', JSON.stringify(p.data));
    n++;
  }
  if (n > 0) {
    await pipe.exec();
  }
  console.log('[recording-stt] retranscribe: queued part STT jobs', ev.recordingId, n, 'model', ev.openRouterSttModel ?? '(default)');
}

/**
 * Wait for the per-part STT jobs (queued at upload time) to land, then transcribe whatever is
 * still missing inline. A part whose STT failed (OpenRouter outage, crash, dropped queue event)
 * therefore no longer empties the whole transcript.
 *
 * `retranscribe` (user Regenerate): every part is queued again (with the requested model) so STT
 * spreads across the worker loops, and rows that existed before this run never count as done.
 * Only on the first attempt: a retry of the same request reuses the rows that run produced (the
 * Worker deleted the older cache before enqueueing).
 */
async function collectPartStt(
  ev: RecordingTranscriptionRequestedEvent,
  ctx: { redis: Redis; attempt?: number },
  credential: OpenRouterCredential | null
): Promise<{ rows: PartSttRow[]; uploaded: number; failed: number }> {
  const uploaded = await uploadedPartKeys(ev);
  const want = uploaded.size;
  const retranscribe = ev.retranscribe === true && (ctx.attempt ?? 0) === 0;
  const cached = retranscribe
    ? new Map((await fetchRecordingPartStt(ev.recordingId)).map((r) => [r.partIndex, r.text] as const))
    : null;
  const fetchRows = async (): Promise<PartSttRow[]> => {
    const all = await fetchRecordingPartStt(ev.recordingId);
    return cached ? all.filter((r) => cached.get(r.partIndex) !== r.text) : all;
  };
  if (retranscribe && want > 0) {
    await enqueuePartJobs(ev, uploaded, ctx.redis);
  }
  let rows = await fetchRows();
  const have = () => new Set(rows.map((r) => r.partIndex));
  const missingCount = () => [...uploaded.keys()].filter((i) => !have().has(i)).length;

  if (missingCount() > 0) {
    const cap = retranscribe ? RETRANSCRIBE_WAIT_CAP_MS : PART_STT_WAIT_CAP_MS;
    const stallMs = retranscribe ? RETRANSCRIBE_STALL_MS : PART_STT_STALL_MS;
    const budget = Math.min(cap, PART_STT_WAIT_MIN_MS + missingCount() * 2_000);
    const deadline = Date.now() + budget;
    let lastProgressAt = Date.now();
    let lastCount = rows.length;
    while (Date.now() < deadline && missingCount() > 0) {
      console.log('[recording-stt] waiting for part STT rows', ev.recordingId, rows.length, '/', want);
      await new Promise((r) => setTimeout(r, PART_STT_WAIT_INTERVAL_MS));
      rows = await fetchRows();
      if (rows.length > lastCount) {
        lastCount = rows.length;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > stallMs) {
        break; // no progress: the remaining part jobs are probably failing / lost.
      }
    }
  }

  const present = have();
  const missing = [...uploaded.entries()].filter(([i]) => !present.has(i)).sort((a, b) => a[0] - b[0]);
  let failed = 0;
  /** OpenRouter refused the workspace's own key: every other part would fail the same way. */
  let keyRejected: unknown;
  if (missing.length > 0) {
    console.warn('[recording-stt] transcribing missing parts inline', ev.recordingId, missing.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length && keyRejected === undefined) {
        const [idx, key] = missing[cursor++]!;
        try {
          if (!credential) throw permanentError('OPENROUTER_API_KEY is not set');
          const text = await transcribePartObject(key, credential, ev.openRouterSttModel);
          await upsertPartStt(ev.recordingId, idx, text);
          rows.push({ partIndex: idx, text });
        } catch (e) {
          if (isOpenRouterKeyRejectedError(e)) {
            keyRejected = e;
            break;
          }
          failed++;
          console.warn('[recording-stt] inline part STT failed', ev.recordingId, idx, errMessage(e));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(INLINE_PART_STT_CONCURRENCY, missing.length) }, worker));
  }
  if (keyRejected !== undefined) {
    // Permanent: no retries, and the dead-letter hook marks the recording failed with the reason.
    throw keyRejected;
  }
  rows.sort((a, b) => a.partIndex - b.partIndex);
  return { rows, uploaded: want, failed };
}

function isNoSpeechText(text: string): boolean {
  return /^\(no speech detected\)$/i.test(text.trim());
}

export function segmentsFromPartStt(
  parts: { partIndex: number; text: string }[],
  wallClockMs: number | undefined
): SttSegment[] {
  const slice = RECORDING_TIMESLICE_MS;
  const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
  const out: SttSegment[] = [];
  // The wall clock only trims times past the end of the last part. One shorter than where the last
  // part starts is a guess (the recorder went quiet and came back later with more parts): ignore it
  // instead of stamping every late part with the same time.
  const lastStartMs = sorted.length > 0 ? sorted[sorted.length - 1]!.partIndex * slice : 0;
  if (wallClockMs != null && wallClockMs < lastStartMs) {
    wallClockMs = undefined;
  }
  for (const p of sorted) {
    const startMs = p.partIndex * slice;
    const timed = parseTimedPartSttText(p.text);
    if (timed === null && (p.text.trim() === '' || isNoSpeechText(p.text))) {
      continue;
    }
    if (timed !== null) {
      for (const seg of timed) {
        let segStartMs = startMs + Math.round(seg.startSec * 1000);
        let segEndMs = startMs + Math.round(seg.endSec * 1000);
        if (wallClockMs != null) {
          segStartMs = Math.min(segStartMs, wallClockMs);
          segEndMs = Math.min(segEndMs, wallClockMs);
        }
        if (segEndMs <= segStartMs) {
          segEndMs = segStartMs + 1;
        }
        out.push({ text: capSegmentText(seg.text), startMs: segStartMs, endMs: segEndMs, speakerLabel: undefined });
      }
      continue;
    }
    // Legacy plain-text row.
    let endMs = (p.partIndex + 1) * slice;
    if (wallClockMs != null && endMs > wallClockMs) {
      endMs = Math.max(startMs + 1, wallClockMs);
    }
    out.push({ text: capSegmentText(p.text.trim()), startMs, endMs, speakerLabel: undefined });
  }
  return out;
}

/**
 * `null` = not a timed row (legacy plain text). `[]` = timed row with no speech (silence) — must
 * NOT fall through to the plain-text path, or the raw JSON ends up in the transcript.
 */
function parseTimedPartSttText(text: string): Array<{ startSec: number; endSec: number; text: string }> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const payload = parsed as { kind?: unknown; segments?: unknown } | null;
  if (!payload || payload.kind !== 'timed_segments_v1' || !Array.isArray(payload.segments)) {
    return null;
  }
  const out: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const row of payload.segments) {
    const r = row as { startSec?: unknown; endSec?: unknown; text?: unknown };
    if (typeof r.startSec !== 'number' || typeof r.endSec !== 'number' || typeof r.text !== 'string') continue;
    const body = r.text.trim();
    if (!body) continue;
    out.push({
      startSec: Math.max(0, r.startSec),
      endSec: Math.max(Math.max(0, r.startSec) + 0.1, r.endSec),
      text: body,
    });
  }
  return out;
}

/** Plain text for title/embeddings from markdown-ish segment body. */
function flattenForTitle(s: string): string {
  return s
    .replace(/#{1,6}\s+/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Writes recording transcript rows in D1 and queues embedding chunks. */
export async function processRecordingTranscription(
  ev: RecordingTranscriptionRequestedEvent,
  ctx: { redis: Redis; attempt?: number }
): Promise<void> {
  const { base } = internalApiConfig();
  /**
   * One merge per recording at a time (late parts, reconciler re-drives and finalize retries can
   * enqueue several). Concurrent merges would interleave segment batches; a later one would
   * overwrite a newer transcript. If locked, retry shortly — the follow-up merge then sees all parts.
   */
  const lockKey = `paper:lock:merge:${ev.recordingId}`;
  const lockToken = `${process.pid}-${Date.now()}-${Math.random()}`;
  const locked = await ctx.redis.set(lockKey, lockToken, 'PX', MERGE_LOCK_TTL_MS, 'NX');
  if (locked !== 'OK') {
    throw deferError(`merge already running for ${ev.recordingId}`, 60_000);
  }
  const startedAt = Date.now();
  const lastStartKey = `paper:merge:last-start:${ev.recordingId}`;
  /**
   * Keep the lock while the merge runs (inline STT of a long recording can exceed the TTL). A
   * definite "not ours any more" marks it lost; the merge then stops before its next write. A Redis
   * error is not a loss (the TTL still covers us) — the next successful renewal decides.
   */
  const lock: MergeLock = { recordingId: ev.recordingId, lost: false };
  const renewTimer = setInterval(() => {
    void ctx.redis
      .eval(RENEW_LOCK_LUA, 1, lockKey, lockToken, String(MERGE_LOCK_TTL_MS))
      .then((r) => {
        if (r !== 1 && !lock.lost) {
          lock.lost = true;
          console.warn('[recording-stt] merge lock lost', ev.recordingId);
        }
      })
      .catch((e: unknown) => console.warn('[recording-stt] merge lock renewal failed', ev.recordingId, errMessage(e)));
  }, MERGE_LOCK_RENEW_MS);
  try {
    /**
     * Coalesce: a merge reads every part in R2, so a request queued before the last *successful*
     * merge started is already covered (bursts of late parts / re-drives collapse to ~2 merges).
     * 5 s margin for clock skew between the Worker (which stamps `occurredAt`) and this host.
     * A user Regenerate is never covered: an ordinary merge reuses cached part STT.
     */
    const requestedAt = ev.occurredAt ? Date.parse(ev.occurredAt) : Number.NaN;
    const lastStart = Number((await ctx.redis.get(lastStartKey).catch(() => null)) ?? 0);
    if (!ev.retranscribe && Number.isFinite(requestedAt) && lastStart > 0 && requestedAt + 5_000 < lastStart) {
      console.log('[recording-stt] skip: already merged after this request', ev.recordingId);
      return;
    }
    const outcome = await runMerge(ev, ctx, base, lock);
    // A superseded merge published nothing: it must not make a later request look already merged.
    if (!lock.lost && outcome === 'published') {
      await ctx.redis.set(lastStartKey, String(startedAt), 'EX', 30 * 24 * 3600).catch(() => undefined);
    }
  } finally {
    clearInterval(renewTimer);
    // Release only our own lock.
    await ctx.redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lockKey, lockToken)
      .catch(() => undefined);
  }
}

async function runMerge(
  ev: RecordingTranscriptionRequestedEvent,
  ctx: { redis: Redis; attempt?: number },
  base: string,
  lock: MergeLock
): Promise<'published' | 'superseded'> {
  const { secret } = internalApiConfig();

  console.log('[recording-stt] start', ev.recordingId);

  const wallClockMs =
    ev.recordingWallClockSec != null && ev.recordingWallClockSec > 0
      ? Math.round(ev.recordingWallClockSec * 1000)
      : undefined;

  /**
   * One key for the whole merge (inline STT, title, summary): the recording workspace's own
   * OpenRouter key when it has one, else the platform key. `null`: neither is configured.
   */
  const credential = await resolveOpenRouterCredential(ev.workspaceId);

  const rawCol = await resolveBrowserSpeechPayload(base, ev.recordingId);
  const parsedRaw = parseBrowserSpeechRawColumn(rawCol);
  const useBrowserSpeech = parsedRaw.plainTextForModel.trim().length > 0;

  let segments: SttSegment[] = [];
  let transcriptMarkdown = '';

  const legacyBrowserSpeechSingleSegment = (): void => {
    const displayMd = `## Transcript\n\n${parsedRaw.plainTextForModel.trim()}`;
    transcriptMarkdown = displayMd;
    const sliceTotal = Math.max(4_000, wallClockMs ?? 60_000);
    const endMs = wallClockMs != null ? wallClockMs : sliceTotal;
    const segmentBody =
      flattenForTitle(displayMd).slice(0, RECORDING_SEGMENT_TEXT_MAX) ||
      displayMd.slice(0, RECORDING_SEGMENT_TEXT_MAX);
    segments = [
      {
        text: segmentBody,
        startMs: 0,
        endMs,
        speakerLabel: undefined,
      },
    ];
  };

  const part = await collectPartStt(ev, ctx, credential);
  if (part.rows.length > 0) {
    segments = segmentsFromPartStt(part.rows, wallClockMs);
    transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
    console.log('[recording-stt] part STT rows', ev.recordingId, part.rows.length, '/', part.uploaded, 'inlineFailed', part.failed);
  }
  if (segments.length === 0 && useBrowserSpeech) {
    console.log('[recording-stt] no part STT text; using browser speech', ev.recordingId);
    if (parsedRaw.payload) {
      const timed = mergeTimedSegmentsForCap(
        browserSpeechPayloadToTimedSegments(parsedRaw.payload, {
          wallClockMs,
          textMax: BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX,
        }),
        BROWSER_SPEECH_JOB_MAX_EMBED_SEGMENTS,
        BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX
      );
      if (timed.length > 0) {
        segments = timed.map((s) => ({ text: s.text, startMs: s.startMs, endMs: s.endMs, speakerLabel: s.speakerLabel }));
        transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
      } else {
        legacyBrowserSpeechSingleSegment();
      }
    } else {
      legacyBrowserSpeechSingleSegment();
    }
  }
  if (part.failed > 0 && (ctx.attempt ?? 0) < PARTIAL_FAILURE_RETRIES) {
    // Some parts failed STT (likely a transient provider error): retry the merge before
    // publishing a transcript with gaps. Parts that succeeded are already stored and not redone.
    throw retryableError(`STT failed for ${part.failed}/${part.uploaded} part(s) of ${ev.recordingId}; retrying merge`);
  }
  if (segments.length === 0 && part.uploaded > 0 && part.failed > 0 && part.rows.length === 0) {
    // Every part failed STT (e.g. OpenRouter outage). Do not publish an empty "ready" transcript:
    // throw so the queue retries later; after max attempts the recording is marked failed.
    throw retryableError(`STT failed for all ${part.failed} part(s) of ${ev.recordingId}`);
  }
  if (segments.length === 0) {
    console.warn('[recording-stt] no speech found', ev.recordingId, 'parts', part.uploaded);
  }

  const fullText = segments.map((s) => s.text).join(' ').trim();
  const browserSpeechSummaryText = parsedRaw.payload
    ? parsedRaw.payload.segments
        .map((s) => s.text.trim())
        .filter(Boolean)
        .join(' ')
        .trim()
    : parsedRaw.plainTextForModel.trim();
  const markdownForLlm = transcriptMarkdown.replace(/\s+/g, ' ').trim();
  const combinedForLlm = [browserSpeechSummaryText, fullText].filter((s) => s.length > 0).join('\n\n').trim();
  const titleSource =
    combinedForLlm.length >= 20
      ? combinedForLlm
      : fullText.length >= 20
        ? fullText
        : browserSpeechSummaryText.length >= 20
          ? browserSpeechSummaryText
          : markdownForLlm;
  /**
   * Summary input keeps time (one `[m:ss] text` line per segment) so the notes cite real
   * timestamps; long transcripts are summarized in chunks, not cut (see the summary module).
   */
  const timedTranscriptForLlm = segments
    .map((s) => `[${formatMsClock(s.startMs)}] ${s.text.replace(/\s+/g, ' ').trim()}`)
    .join('\n');
  const summarySource =
    timedTranscriptForLlm.length >= 100
      ? timedTranscriptForLlm
      : browserSpeechSummaryText.length >= 100
        ? browserSpeechSummaryText
        : timedTranscriptForLlm || markdownForLlm;
  /**
   * Kick off LLM title + summary in parallel **without awaiting**. They run alongside the segment
   * writes and embed enqueues below, so the user sees the transcript long before the (slow) LLM
   * summary call finishes. For a 3-hour meeting this turns a 30–60 s wall-clock wait into a
   * sub-second transcript appearance, with the summary arriving as a delta update once ready.
   */
  /** Set when the summary failed because of the workspace's own OpenRouter key. */
  let summaryKeyFailure: OpenRouterKeyFailureCode | undefined;
  const llmsPromise: Promise<[string | undefined, string | undefined]> = Promise.all([
    generateRecordingTitleLlm(titleSource, credential).catch((e) => {
      console.warn('[recording-stt] title LLM error', e);
      return undefined;
    }),
    generateRecordingAiSummaryLlm(summarySource, credential).catch((e) => {
      summaryKeyFailure = openRouterKeyFailureCode(e);
      console.warn('[recording-stt] summary LLM failed after retries; publishing without summary', ev.recordingId, errMessage(e));
      return undefined;
    }),
  ]);

  /**
   * Bulk write segments via D1 batch (one HTTP call instead of N) and pipeline the matching
   * embedding LPUSHes. For a 3-hour recording this turns ~500 sequential round trips (~50–100 s)
   * into one Worker call + one Redis pipeline (~hundreds of ms total).
   */
  if (segments.length > 0) {
    assertLockHeld(lock);
    const meetingId = synthMeetingId(ev.recordingId);
    // New generation first: embed events still queued from an earlier merge are dropped (and an
    // in-flight one deletes what it just wrote), so the clear below can't be undone by them.
    const mergeGeneration = await bumpMergeGeneration(ctx.redis, ev.recordingId);
    // A re-merge replaces every segment (new ids), so vectors from the previous merge would stay
    // searchable forever. Clear them first; the embed jobs queued below rebuild the index.
    if (process.env.DATABASE_URL) {
      try {
        const n = await deleteEmbeddingsForMeeting({ databaseUrl: process.env.DATABASE_URL, meetingId });
        if (n > 0) console.log('[recording-stt] cleared stale vectors', ev.recordingId, n);
      } catch (e) {
        console.warn('[recording-stt] could not clear old vectors (continuing)', ev.recordingId, errMessage(e));
      }
    }
    const BATCH = 200;
    for (let off = 0; off < segments.length; off += BATCH) {
      const slice = segments.slice(off, off + BATCH);
      assertLockHeld(lock);
      // `replace` on the first batch makes a retried merge idempotent (no duplicated transcript);
      // `startSequence` makes a retried later batch (timeout after commit) overwrite, not append.
      const r = await internalFetchOk(
        `/v1/workspaces/${encodeURIComponent(ev.workspaceId)}/recordings/${encodeURIComponent(ev.recordingId)}/segments-bulk`,
        { method: 'POST', body: { segments: slice, replace: off === 0, startSequence: off } },
        { timeoutMs: 60_000 }
      );
      const j = (await r.json()) as {
        segments: { id: string; sequence: number; text: string; startMs: number; endMs: number }[];
      };
      const pipe = ctx.redis.pipeline();
      let queuedCount = 0;
      for (const row of j.segments) {
        const evp = embedEventSchema.safeParse({
          type: 'embedding.queued' as const,
          workspaceId: ev.workspaceId,
          meetingId,
          segmentId: row.id,
          idempotencyKey: `embed-rec-${row.id}`,
          segmentText: row.text,
          startMs: row.startMs,
          endMs: row.endMs,
          occurredAt: new Date().toISOString(),
          mergeGeneration,
        });
        if (!evp.success) {
          console.warn('[recording-stt] invalid embed event (skipping)', evp.error.flatten());
          continue;
        }
        pipe.lpush('paper:queue:embedding', JSON.stringify(evp.data));
        queuedCount++;
      }
      if (queuedCount > 0) {
        await pipe.exec();
      }
      console.log(
        '[recording-stt] bulk segments + embed pipeline',
        ev.recordingId,
        'inserted',
        j.segments.length,
        'embeds',
        queuedCount
      );
    }
  }

  /**
   * Phase 1 — transcript visible now. complete-stt with `status='ready'` + `transcriptMarkdown`.
   * Title and summary are *not* sent yet; they update as a delta when the LLM finishes (Phase 2).
   * Per `complete-stt` route, title is only set if currently empty, so the Phase 2 update is
   * additive and safe.
   */
  assertLockHeld(lock);
  const phase1 = await postCompleteStt({
    recordingId: ev.recordingId,
    transcriptMarkdown,
  });
  if (phase1.superseded) {
    // Reopened (the recorder is back) or replaced: its next finalize runs a new merge. No summary
    // or emails for this one.
    console.log('[recording-stt] phase 1 superseded; stopping this merge', ev.recordingId);
    return 'superseded';
  }
  console.log('[recording-stt] phase 1 ready (transcript visible)', ev.recordingId);

  /** Phase 2 — wait for LLM, push title + summary as a follow-up update. */
  const [suggestedTitle, aiSummaryMarkdown] = await llmsPromise;
  assertLockHeld(lock);
  // Transcript is already published; a failed summary update must not re-run the whole merge.
  const completeOk = await postCompleteStt({
    recordingId: ev.recordingId,
    suggestedTitle,
    ...(aiSummaryMarkdown != null && aiSummaryMarkdown.length > 0
      ? { aiSummaryMarkdown }
      : {}),
    ...(summaryKeyFailure ? { aiSummaryError: summaryKeyFailure } : {}),
  }).then(
    (r) => {
      if (r.superseded) console.log('[recording-stt] phase 2 superseded; no emails', ev.recordingId);
      return !r.superseded;
    },
    (e: unknown) => {
      console.warn('[recording-stt] phase 2 complete-stt failed', ev.recordingId, errMessage(e));
      return false;
    }
  );
  console.log(
    '[recording-stt] phase 2 done (summary)',
    ev.recordingId,
    'titleSet',
    !!suggestedTitle,
    'summaryLen',
    aiSummaryMarkdown?.length ?? 0
  );
  if (completeOk) {
    void fetch(`${base}/v1/internal/recording/ready-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify({ recordingId: ev.recordingId }),
    })
      .then((r) => (r.ok ? undefined : r.text().then((t) => console.warn('[recording-stt] ready-email failed', r.status, t.slice(0, 400)))))
      .catch((e) => console.warn('[recording-stt] ready-email request failed', e));
    void fetch(`${base}/v1/internal/recording/participant-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify({ recordingId: ev.recordingId }),
    })
      .then((r) =>
        r.ok ? undefined : r.text().then((t) => console.warn('[recording-stt] participant-notify failed', r.status, t.slice(0, 400)))
      )
      .catch((e) => console.warn('[recording-stt] participant-notify request failed', e));
  }
  return 'published';
}
