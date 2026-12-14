import type { RecordingTranscriptionRequestedEvent } from '@paper/shared';
import {
  BROWSER_SPEECH_JOB_MAX_EMBED_SEGMENTS,
  BROWSER_SPEECH_JOB_SEGMENT_TEXT_MAX,
  browserSpeechPayloadToTimedSegments,
  embedEventSchema,
  mergeTimedSegmentsForCap,
  parseBrowserSpeechRawColumn,
} from '@paper/shared';
import type Redis from 'ioredis';
import { generateRecordingAiSummaryLlm } from '../lib/openrouter-recording-summary';
import { generateRecordingTitleLlm } from '../lib/openrouter-recording-title';
import { RECORDING_TIMESLICE_MS } from '../lib/openrouter-stt';
import type { SttSegment } from './stt-provider';
import { getObjectBytes, listObjectKeysForPrefix } from '../lib/r2-s3-read';
import { deferError, errMessage, internalApiConfig, internalFetch, internalFetchOk, retryableError } from '../lib/http';
import { transcribePartObject, upsertPartStt } from './recording-part-stt';
import { deleteEmbeddingsForMeeting } from '../repositories/vectors';

const synthMeetingId = (recordingId: string) => `rec:${recordingId}`;

const RECORDING_SEGMENT_TEXT_MAX = 64_000;
const PART_STT_WAIT_MIN_MS = 60_000;
const PART_STT_WAIT_CAP_MS = 4 * 60_000;
const PART_STT_WAIT_INTERVAL_MS = 2_000;
/** Parts still missing after the wait are transcribed inline by the merge job, this many at a time. */
const INLINE_PART_STT_CONCURRENCY = 3;
/** Longer than a worst-case merge (4 min wait + inline STT); released explicitly when done. */
const MERGE_LOCK_TTL_MS = 20 * 60_000;
/** Retry the merge this many times when some parts failed STT before publishing with gaps. */
const PARTIAL_FAILURE_RETRIES = 2;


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
};

async function postCompleteStt(payload: CompleteSttPayload): Promise<void> {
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
  await internalFetchOk('/v1/internal/recording/complete-stt', { method: 'POST', body });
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

/**
 * Wait for the per-part STT jobs (queued at upload time) to land, then transcribe whatever is
 * still missing inline. A part whose STT failed (OpenRouter outage, crash, dropped queue event)
 * therefore no longer empties the whole transcript.
 */
async function collectPartStt(ev: RecordingTranscriptionRequestedEvent): Promise<{ rows: PartSttRow[]; uploaded: number; failed: number }> {
  const uploaded = await uploadedPartKeys(ev);
  const want = uploaded.size;
  let rows = await fetchRecordingPartStt(ev.recordingId);
  const have = () => new Set(rows.map((r) => r.partIndex));
  const missingCount = () => [...uploaded.keys()].filter((i) => !have().has(i)).length;

  if (missingCount() > 0) {
    const budget = Math.min(PART_STT_WAIT_CAP_MS, PART_STT_WAIT_MIN_MS + missingCount() * 2_000);
    const deadline = Date.now() + budget;
    let lastProgressAt = Date.now();
    let lastCount = rows.length;
    while (Date.now() < deadline && missingCount() > 0) {
      console.log('[recording-stt] waiting for part STT rows', ev.recordingId, rows.length, '/', want);
      await new Promise((r) => setTimeout(r, PART_STT_WAIT_INTERVAL_MS));
      rows = await fetchRecordingPartStt(ev.recordingId);
      if (rows.length > lastCount) {
        lastCount = rows.length;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 45_000) {
        break; // no progress: the remaining part jobs are probably failing / lost.
      }
    }
  }

  const present = have();
  const missing = [...uploaded.entries()].filter(([i]) => !present.has(i)).sort((a, b) => a[0] - b[0]);
  let failed = 0;
  if (missing.length > 0) {
    console.warn('[recording-stt] transcribing missing parts inline', ev.recordingId, missing.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length) {
        const [idx, key] = missing[cursor++]!;
        try {
          const text = await transcribePartObject(key, ev.openRouterSttModel);
          await upsertPartStt(ev.recordingId, idx, text);
          rows.push({ partIndex: idx, text });
        } catch (e) {
          failed++;
          console.warn('[recording-stt] inline part STT failed', ev.recordingId, idx, errMessage(e));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(INLINE_PART_STT_CONCURRENCY, missing.length) }, worker));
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
        out.push({ text: seg.text, startMs: segStartMs, endMs: segEndMs, speakerLabel: undefined });
      }
      continue;
    }
    // Legacy plain-text row.
    let endMs = (p.partIndex + 1) * slice;
    if (wallClockMs != null && endMs > wallClockMs) {
      endMs = Math.max(startMs + 1, wallClockMs);
    }
    out.push({ text: p.text.trim(), startMs, endMs, speakerLabel: undefined });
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
  try {
    /**
     * Coalesce: a merge reads every part in R2, so a request queued before the last *successful*
     * merge started is already covered (bursts of late parts / re-drives collapse to ~2 merges).
     * 5 s margin for clock skew between the Worker (which stamps `occurredAt`) and this host.
     */
    const requestedAt = ev.occurredAt ? Date.parse(ev.occurredAt) : Number.NaN;
    const lastStart = Number((await ctx.redis.get(lastStartKey).catch(() => null)) ?? 0);
    if (Number.isFinite(requestedAt) && lastStart > 0 && requestedAt + 5_000 < lastStart) {
      console.log('[recording-stt] skip: already merged after this request', ev.recordingId);
      return;
    }
    await runMerge(ev, ctx, base);
    await ctx.redis.set(lastStartKey, String(startedAt), 'EX', 30 * 24 * 3600).catch(() => undefined);
  } finally {
    // Release only our own lock.
    await ctx.redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lockKey, lockToken)
      .catch(() => undefined);
  }
}

async function runMerge(
  ev: RecordingTranscriptionRequestedEvent,
  ctx: { redis: Redis; attempt?: number },
  base: string
): Promise<void> {
  const { secret } = internalApiConfig();

  console.log('[recording-stt] start', ev.recordingId);

  const wallClockMs =
    ev.recordingWallClockSec != null && ev.recordingWallClockSec > 0
      ? Math.round(ev.recordingWallClockSec * 1000)
      : undefined;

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

  const part = await collectPartStt(ev);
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
  const summarySource =
    combinedForLlm.length >= 100
      ? combinedForLlm
      : fullText.length >= 100
        ? fullText
        : browserSpeechSummaryText.length >= 100
          ? browserSpeechSummaryText
          : markdownForLlm;
  /**
   * Kick off LLM title + summary in parallel **without awaiting**. They run alongside the segment
   * writes and embed enqueues below, so the user sees the transcript long before the (slow) LLM
   * summary call finishes. For a 3-hour meeting this turns a 30–60 s wall-clock wait into a
   * sub-second transcript appearance, with the summary arriving as a delta update once ready.
   */
  const llmsPromise: Promise<[string | undefined, string | undefined]> = Promise.all([
    generateRecordingTitleLlm(titleSource).catch((e) => {
      console.warn('[recording-stt] title LLM error', e);
      return undefined;
    }),
    generateRecordingAiSummaryLlm(summarySource).catch((e) => {
      console.warn('[recording-stt] summary LLM error', e);
      return undefined;
    }),
  ]);

  /**
   * Bulk write segments via D1 batch (one HTTP call instead of N) and pipeline the matching
   * embedding LPUSHes. For a 3-hour recording this turns ~500 sequential round trips (~50–100 s)
   * into one Worker call + one Redis pipeline (~hundreds of ms total).
   */
  if (segments.length > 0) {
    const meetingId = synthMeetingId(ev.recordingId);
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
      // `replace` on the first batch makes a retried merge idempotent (no duplicated transcript).
      const r = await internalFetchOk(
        `/v1/workspaces/${encodeURIComponent(ev.workspaceId)}/recordings/${encodeURIComponent(ev.recordingId)}/segments-bulk`,
        { method: 'POST', body: { segments: slice, replace: off === 0 } },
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
  await postCompleteStt({
    recordingId: ev.recordingId,
    transcriptMarkdown,
  });
  console.log('[recording-stt] phase 1 ready (transcript visible)', ev.recordingId);

  /** Phase 2 — wait for LLM, push title + summary as a follow-up update. */
  const [suggestedTitle, aiSummaryMarkdown] = await llmsPromise;
  // Transcript is already published; a failed summary update must not re-run the whole merge.
  const completeOk = await postCompleteStt({
    recordingId: ev.recordingId,
    suggestedTitle,
    ...(aiSummaryMarkdown != null && aiSummaryMarkdown.length > 0
      ? { aiSummaryMarkdown }
      : {}),
  }).then(
    () => true,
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
}
