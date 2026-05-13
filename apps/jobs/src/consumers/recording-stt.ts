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
import { RECORDING_TIMESLICE_MS, transcribeWebmWithOpenRouter } from '../lib/openrouter-stt';
import type { SttSegment } from './stt-provider';
import { getObjectBytes, listObjectKeysForPrefix } from '../lib/r2-s3-read';

const synthMeetingId = (recordingId: string) => `rec:${recordingId}`;

const RECORDING_SEGMENT_TEXT_MAX = 64_000;
const PART_STT_WAIT_MAX_MS = 90_000;
const PART_STT_WAIT_INTERVAL_MS = 1_500;
const ALLOW_FRAGMENT_STT_FALLBACK = process.env.PAPER_ALLOW_FRAGMENT_STT_FALLBACK === '1';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
};

async function postCompleteStt(base: string, secret: string, payload: CompleteSttPayload): Promise<boolean> {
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
  const status = await fetch(`${base}/v1/internal/recording/complete-stt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
    body: JSON.stringify(body),
  });
  if (!status.ok) {
    console.warn('[recording-stt] complete-stt failed', status.status, await status.text());
    return false;
  }
  return true;
}

async function resolveBrowserSpeechPayload(
  base: string,
  secret: string,
  recordingId: string
): Promise<string | null> {
  const r = await fetch(`${base}/v1/internal/recording/${encodeURIComponent(recordingId)}/browser-speech`, {
    method: 'GET',
    headers: { 'X-Paper-Internal': secret },
  });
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

async function fetchRecordingPartStt(
  base: string,
  secret: string,
  recordingId: string
): Promise<{ partIndex: number; text: string }[]> {
  const r = await fetch(`${base}/v1/internal/recording/${encodeURIComponent(recordingId)}/part-stt`, {
    headers: { 'X-Paper-Internal': secret },
  });
  if (!r.ok) {
    console.warn('[recording-stt] part-stt GET failed', recordingId, r.status, await r.text().catch(() => ''));
    return [];
  }
  const j = (await r.json()) as { parts?: { partIndex: number; text: string }[] };
  return Array.isArray(j.parts) ? j.parts : [];
}

async function waitForExpectedPartStt(
  base: string,
  secret: string,
  recordingId: string,
  expectedParts: number
): Promise<{ partIndex: number; text: string }[]> {
  let rows = await fetchRecordingPartStt(base, secret, recordingId);
  if (expectedParts <= 0 || rows.length >= expectedParts) {
    return rows;
  }

  const deadline = Date.now() + PART_STT_WAIT_MAX_MS;
  while (Date.now() < deadline) {
    console.log('[recording-stt] waiting for part STT rows', recordingId, rows.length, '/', expectedParts);
    await sleep(PART_STT_WAIT_INTERVAL_MS);
    rows = await fetchRecordingPartStt(base, secret, recordingId);
    if (rows.length >= expectedParts) {
      return rows;
    }
  }

  console.warn(
    '[recording-stt] timed out waiting for part STT rows; merging available rows',
    recordingId,
    rows.length,
    '/',
    expectedParts
  );
  return rows;
}

function isNoSpeechText(text: string): boolean {
  return /^\(no speech detected\)$/i.test(text.trim());
}

function isRecordingPartKey(key: string): boolean {
  return /\/part-\d+\.webm$/i.test(key);
}

async function transcribeConcatenatedRecording(
  ev: RecordingTranscriptionRequestedEvent,
  wallClockMs: number | undefined
): Promise<{ transcriptMarkdown: string; segments: SttSegment[] } | null> {
  const keys = await listObjectKeysForPrefix(ev.r2Prefix);
  if ('error' in keys) {
    console.warn('[recording-stt] full STT R2 list failed', ev.recordingId, keys.error);
    return null;
  }
  const partKeys = keys.filter(isRecordingPartKey).sort();
  if (partKeys.length === 0) {
    console.warn('[recording-stt] full STT no R2 part keys', ev.recordingId, ev.r2Prefix);
    return null;
  }
  if (ev.expectedParts != null && partKeys.length < ev.expectedParts) {
    console.warn('[recording-stt] full STT missing R2 parts', ev.recordingId, partKeys.length, '/', ev.expectedParts);
    return null;
  }

  const buffers: Buffer[] = [];
  let total = 0;
  for (const key of partKeys) {
    const buf = await getObjectBytes(key);
    if ('error' in buf) {
      console.warn('[recording-stt] full STT R2 get failed', ev.recordingId, key, buf.error);
      return null;
    }
    buffers.push(buf);
    total += buf.byteLength;
  }

  const text = (await transcribeWebmWithOpenRouter(Buffer.concat(buffers, total), {
    model: ev.openRouterSttModel,
  })).trim();
  if (!text || isNoSpeechText(text)) {
    return null;
  }

  const endMs = wallClockMs ?? Math.max(RECORDING_TIMESLICE_MS, partKeys.length * RECORDING_TIMESLICE_MS);
  const segment: SttSegment = {
    text: text.slice(0, RECORDING_SEGMENT_TEXT_MAX),
    startMs: 0,
    endMs,
    speakerLabel: undefined,
  };
  return {
    segments: [segment],
    transcriptMarkdown: segmentsToTranscriptMarkdown([segment]),
  };
}

function segmentsFromPartStt(
  parts: { partIndex: number; text: string }[],
  wallClockMs: number | undefined
): SttSegment[] {
  const slice = RECORDING_TIMESLICE_MS;
  const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
  const out: SttSegment[] = [];
  for (const p of sorted) {
    const startMs = p.partIndex * slice;
    const timed = parseTimedPartSttText(p.text);
    if (timed.length > 0) {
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
    let endMs = (p.partIndex + 1) * slice;
    if (wallClockMs != null && endMs > wallClockMs) {
      endMs = Math.max(startMs + 1, wallClockMs);
    }
    const body = p.text.trim().length > 0 ? p.text.trim() : '.';
    out.push({ text: body, startMs, endMs, speakerLabel: undefined });
  }
  return out;
}

function parseTimedPartSttText(text: string): Array<{ startSec: number; endSec: number; text: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const payload = parsed as { kind?: unknown; segments?: unknown };
  if (payload.kind !== 'timed_segments_v1' || !Array.isArray(payload.segments)) {
    return [];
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
  ctx: { redis: Redis }
): Promise<void> {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (!base || !secret) {
    console.log(
      '[recording-stt] skip (set PAPER_API_BASE + PAPER_INTERNAL_SECRET)',
      ev.recordingId
    );
    return;
  }

  console.log('[recording-stt] start', ev.recordingId);

  const wallClockMs =
    ev.recordingWallClockSec != null && ev.recordingWallClockSec > 0
      ? Math.round(ev.recordingWallClockSec * 1000)
      : undefined;

  const rawCol = await resolveBrowserSpeechPayload(base, secret, ev.recordingId);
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

  const partRows =
    ev.expectedParts != null
      ? await waitForExpectedPartStt(base, secret, ev.recordingId, ev.expectedParts)
      : await fetchRecordingPartStt(base, secret, ev.recordingId);
  const partRowsComplete = ev.expectedParts != null ? partRows.length >= ev.expectedParts : partRows.length > 0;

  if (partRowsComplete) {
    console.log('[recording-stt] using standalone part STT rows', ev.recordingId, partRows.length);
    segments = segmentsFromPartStt(partRows, wallClockMs);
    transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
  } else {
    const fullRecordingStt = await transcribeConcatenatedRecording(ev, wallClockMs).catch((e) => {
      console.warn('[recording-stt] full recording STT failed; falling back', ev.recordingId, e);
      return null;
    });

    if (fullRecordingStt) {
      console.log('[recording-stt] using full recording STT', ev.recordingId);
      segments = fullRecordingStt.segments;
      transcriptMarkdown = fullRecordingStt.transcriptMarkdown;
    } else if (useBrowserSpeech) {
      console.log('[recording-stt] full STT unavailable; using browser speech only', ev.recordingId);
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
          segments = timed.map((s) => ({
            text: s.text,
            startMs: s.startMs,
            endMs: s.endMs,
            speakerLabel: s.speakerLabel,
          }));
          transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
        } else {
          legacyBrowserSpeechSingleSegment();
        }
      } else {
        legacyBrowserSpeechSingleSegment();
      }
    } else if (ALLOW_FRAGMENT_STT_FALLBACK && partRows.length > 0) {
      console.warn('[recording-stt] using partial part STT fallback', ev.recordingId, partRows.length);
      segments = segmentsFromPartStt(partRows, wallClockMs);
      transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
    } else {
      console.warn(
        '[recording-stt] no complete part STT, full STT unavailable, and browser speech missing — empty transcript',
        ev.recordingId,
        ev.r2Prefix
      );
      transcriptMarkdown = '';
    }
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
    const BATCH = 500;
    for (let off = 0; off < segments.length; off += BATCH) {
      const slice = segments.slice(off, off + BATCH);
      const r = await fetch(
        `${base}/v1/workspaces/${encodeURIComponent(ev.workspaceId)}/recordings/${encodeURIComponent(
          ev.recordingId
        )}/segments-bulk`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
          body: JSON.stringify({ segments: slice }),
        }
      );
      if (!r.ok) {
        console.error('[recording-stt] segments-bulk failed', r.status, await r.text());
        const [titleOnFail] = await llmsPromise;
        await postCompleteStt(base, secret, { recordingId: ev.recordingId, suggestedTitle: titleOnFail });
        return;
      }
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
  await postCompleteStt(base, secret, {
    recordingId: ev.recordingId,
    transcriptMarkdown,
  });
  console.log('[recording-stt] phase 1 ready (transcript visible)', ev.recordingId);

  /** Phase 2 — wait for LLM, push title + summary as a follow-up update. */
  const [suggestedTitle, aiSummaryMarkdown] = await llmsPromise;
  const completeOk = await postCompleteStt(base, secret, {
    recordingId: ev.recordingId,
    suggestedTitle,
    ...(aiSummaryMarkdown != null && aiSummaryMarkdown.length > 0
      ? { aiSummaryMarkdown }
      : {}),
  });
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
