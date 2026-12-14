import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';
import { errorForResponse, fetchRetry, permanentError, retryableError } from './http';
import { throwIfOpenRouterKeyRejected, type OpenRouterCredential } from './openrouter-key';

/** Per-attempt timeout for a multimodal STT request (20 s clip ≈ a few seconds normally). */
const STT_TIMEOUT_MS = 180_000;
const STT_ATTEMPTS = 3;
/**
 * Output cap for one ~20 s part. Real speech needs well under 1k tokens; the headroom covers
 * reasoning tokens, and the cap stops a repetition loop (~16k chars max, far below the 64k
 * segment limit). Not applied to whole-file STT (`transcription.queued`), which can be long.
 */
const STT_PART_MAX_TOKENS = 4_096;

/** Must match extension `CHUNK_MS` in `offscreen/index.ts` (MediaRecorder time slice). */
export const RECORDING_TIMESLICE_MS = 20_000;

type ChatContent = Array<
  | { type: 'text'; text: string }
  | { type: 'video_url'; video_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: string } }
>;

export type TimedTranscriptSegment = {
  startSec: number;
  endSec: number;
  text: string;
};

/** True if the WebM/Matroska has a *video* track (V_* CodecID), not only Opus. */
function webmBufferHasVideoTrack(buf: Buffer): boolean {
  const n = Math.min(buf.length, 512 * 1024);
  const slice = buf.subarray(0, n);
  for (const tag of [Buffer.from('V_VP8'), Buffer.from('V_VP9'), Buffer.from('V_AV1'), Buffer.from('V_MPEG')]) {
    if (slice.includes(tag)) {
      return true;
    }
  }
  return false;
}

/** Asking for a literal "empty string" from Gemini often yields `content: null` and 0 completion tokens. Require visible text. */
const transcribeText =
  'Transcribe all spoken words from the media (audio track if present). ' +
  'If there is no human speech, respond with exactly: (no speech detected) ' +
  'Otherwise output plain transcript text only, no JSON or labels.';

const transcribeTimedText =
  'Transcribe spoken words from the media audio track. Return JSON only, no markdown, no labels. ' +
  'Schema: {"segments":[{"startSec":number,"endSec":number,"text":"spoken words"}]}. ' +
  'startSec/endSec are seconds relative to the start of this media clip. Omit silence and non-speech. ' +
  'If there is no human speech, return {"segments":[]}. Do not infer or invent context.';

/** Max single payload to Gemini through OpenRouter (rough); raise only if you hit limits. */
const MAX_WEBM_STT_BYTES = 18 * 1_000_000;

/** Must match `DEFAULT_STT_MODEL_ID` in `apps/web/lib/stt-model-options.ts`. */
const DEFAULT_OPENROUTER_STT_MODEL = 'google/gemini-3.1-flash-lite';

/**
 * One **complete** WebM (or **concatenated** MediaRecorder parts in order; per-part
 * fragments are often invalid — Google `INVALID_ARGUMENT`).
 * - **Video** WebM: `video_url` + `data:video/webm;base64,...` (see OpenRouter video guide).
 * - **Audio-only** WebM (e.g. “Audio only” in the extension): `input_audio` + `format: webm`.
 *   Sending audio-only files as `video_url` with `data:video/webm` often yields Google 400
 *   INVALID_ARGUMENT (no video track).
 */
export async function transcribeWebmWithOpenRouter(
  buf: Buffer,
  credential: OpenRouterCredential,
  opts?: { model?: string; maxTokens?: number }
): Promise<string> {
  if (buf.byteLength > MAX_WEBM_STT_BYTES) {
    throw permanentError(
      `Recording too large for a single STT request (${buf.byteLength} bytes > ${MAX_WEBM_STT_BYTES}). Shorten the capture or add chunked STT.`
    );
  }
  const apiKey = credential.apiKey;
  const model =
    opts?.model?.trim() ||
    process.env.OPENROUTER_STT_MODEL?.trim() ||
    DEFAULT_OPENROUTER_STT_MODEL;
  if (buf.byteLength < 1) {
    return '';
  }
  const b64 = buf.toString('base64');
  const hasVideo = webmBufferHasVideoTrack(buf);
  console.log('[stt] OpenRouter request', { model, bytes: buf.byteLength, hasVideo, b64Mib: (b64.length / (1024 * 1024)).toFixed(2) });
  const t0 = Date.now();
  const content: ChatContent = hasVideo
    ? [
        { type: 'text', text: transcribeText },
        { type: 'video_url', video_url: { url: `data:video/webm;base64,${b64}` } },
      ]
    : [
        { type: 'text', text: transcribeText },
        { type: 'input_audio', input_audio: { data: b64, format: 'webm' } },
      ];

  const maxTokens = opts?.maxTokens != null ? { max_tokens: opts.maxTokens } : {};
  const res = await fetchRetry(
    `${getOpenRouterBaseUrl()}/chat/completions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterJsonHeaders() },
      body: JSON.stringify({
        model,
        ...maxTokens,
        messages: [{ role: 'user' as const, content }],
      }),
    },
    { timeoutMs: STT_TIMEOUT_MS, attempts: STT_ATTEMPTS, baseDelayMs: 2_000, label: 'OpenRouter STT' }
  );
  console.log('[stt] OpenRouter response', { ms: Date.now() - t0, status: res.status, ok: res.ok });
  await throwIfOpenRouterKeyRejected(credential, res);
  if (!res.ok) {
    const t = await res.text();
    // Rare: heuristics miss video codec string; last resort for 400 is video_url + audio/* mime.
    if (res.status === 400 && !hasVideo) {
      const tRetry = Date.now();
      const retry = await fetchRetry(`${getOpenRouterBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterJsonHeaders() },
        body: JSON.stringify({
          model,
          ...maxTokens,
          messages: [
            {
              role: 'user' as const,
              content: [
                { type: 'text', text: transcribeText },
                { type: 'video_url', video_url: { url: `data:audio/webm;base64,${b64}` } },
              ] satisfies ChatContent,
            },
          ],
        }),
      }, { timeoutMs: STT_TIMEOUT_MS, attempts: STT_ATTEMPTS, label: 'OpenRouter STT (audio as video_url)' });
      console.log('[stt] OpenRouter retry (audio webm as video_url)', { ms: Date.now() - tRetry, status: retry.status });
      await throwIfOpenRouterKeyRejected(credential, retry);
      if (retry.ok) {
        const j2 = (await retry.json()) as {
          choices?: Array<{
            message?: { content?: string | null | Array<{ type?: string; text?: string }> };
          }>;
        };
        return extractAssistantText(j2.choices?.[0]?.message);
      }
      const t2 = await retry.text();
      throw new Error(
        `OpenRouter STT failed (400, audio WebM, two attempts). input_audio: ${t.slice(0, 600)} · video_url+audio: ${t2.slice(0, 600)}. Set OPENROUTER_STT_MODEL to a model with audio+video input, or re-record.`
      );
    }
    throw new Error(
      `OpenRouter STT failed (${res.status}): ${t.slice(0, 1_200)}. ` +
        (hasVideo
          ? `Try OPENROUTER_STT_MODEL=${DEFAULT_OPENROUTER_STT_MODEL} (video input).`
          : 'For audio-only WebM, try OPENROUTER_STT_MODEL with a model that supports input_audio/webm.')
    );
  }
  const j = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null | Array<{ type?: string; text?: string }> } }>;
  };
  const out = extractAssistantText(j.choices?.[0]?.message);
  if (out.length === 0) {
    console.warn(
      '[stt] OpenRouter 200 but empty/missing text. snippet=%j',
      JSON.stringify(j).slice(0, 500)
    );
  }
  return out;
}

export async function transcribeWebmWithOpenRouterTimedSegments(
  buf: Buffer,
  credential: OpenRouterCredential,
  opts?: { model?: string }
): Promise<TimedTranscriptSegment[]> {
  const raw = await transcribeWebmWithOpenRouterPrompt(buf, transcribeTimedText, credential, opts);
  if (!raw.trim()) {
    // Gemini occasionally returns 200 with null content; never treat that as "no speech".
    throw retryableError('OpenRouter STT returned an empty response');
  }
  const parsed = parseTimedTranscriptJson(raw);
  if (parsed) {
    return parsed;
  }
  console.warn('[stt] timed transcript JSON parse failed; falling back to plain transcript. raw=%j', raw.slice(0, 300));
  // The model ignored the JSON instruction. Keep the words instead of dropping the whole clip:
  // if the reply looks like a plain transcript use it, otherwise re-ask for plain text.
  const looksLikeJson = /^\s*(```|\{|\[)/.test(raw);
  const plain = (
    looksLikeJson ? await transcribeWebmWithOpenRouter(buf, credential, { ...opts, maxTokens: STT_PART_MAX_TOKENS }) : raw
  ).trim();
  if (!plain) {
    // Same rule as above: an empty reply is a provider glitch, not silence.
    throw retryableError('OpenRouter STT returned an empty plain-text fallback reply');
  }
  if (/^\(?no speech detected\)?\.?$/i.test(plain)) {
    return [];
  }
  const approxSec = Math.max(1, Math.round(RECORDING_TIMESLICE_MS / 1000));
  return [{ startSec: 0, endSec: approxSec, text: plain }];
}

async function transcribeWebmWithOpenRouterPrompt(
  buf: Buffer,
  prompt: string,
  credential: OpenRouterCredential,
  opts?: { model?: string }
): Promise<string> {
  if (buf.byteLength > MAX_WEBM_STT_BYTES) {
    throw permanentError(
      `Recording too large for a single STT request (${buf.byteLength} bytes > ${MAX_WEBM_STT_BYTES}). Shorten the capture or add chunked STT.`
    );
  }
  const apiKey = credential.apiKey;
  const model =
    opts?.model?.trim() ||
    process.env.OPENROUTER_STT_MODEL?.trim() ||
    DEFAULT_OPENROUTER_STT_MODEL;
  if (buf.byteLength < 1) {
    return '';
  }
  const b64 = buf.toString('base64');
  const hasVideo = webmBufferHasVideoTrack(buf);
  console.log('[stt] OpenRouter request', { model, bytes: buf.byteLength, hasVideo, b64Mib: (b64.length / (1024 * 1024)).toFixed(2) });
  const t0 = Date.now();
  const content: ChatContent = hasVideo
    ? [
        { type: 'text', text: prompt },
        { type: 'video_url', video_url: { url: `data:video/webm;base64,${b64}` } },
      ]
    : [
        { type: 'text', text: prompt },
        { type: 'input_audio', input_audio: { data: b64, format: 'webm' } },
      ];

  const res = await fetchRetry(
    `${getOpenRouterBaseUrl()}/chat/completions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterJsonHeaders() },
      body: JSON.stringify({
        model,
        max_tokens: STT_PART_MAX_TOKENS,
        messages: [{ role: 'user' as const, content }],
      }),
    },
    { timeoutMs: STT_TIMEOUT_MS, attempts: STT_ATTEMPTS, baseDelayMs: 2_000, label: 'OpenRouter STT' }
  );
  console.log('[stt] OpenRouter response', { ms: Date.now() - t0, status: res.status, ok: res.ok });
  await throwIfOpenRouterKeyRejected(credential, res);
  if (!res.ok) {
    throw await errorForResponse('OpenRouter STT', res);
  }
  const j = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null | Array<{ type?: string; text?: string }> } }>;
  };
  return extractAssistantText(j.choices?.[0]?.message);
}

/** Accepts numbers and numeric strings ("1.5"); anything else (e.g. "0:05") is NaN. */
function toSeconds(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return Number.NaN;
}

/**
 * `null` = unusable (caller falls back to plain text), `[]` = the model reported no speech.
 * Rows that carry text but no usable times never turn into silence: if none survive, `null`.
 */
export function parseTimedTranscriptJson(raw: string): TimedTranscriptSegment[] | null {
  const trimmed = raw.trim();
  const jsonText = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    : trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const start = jsonText.indexOf('{');
    const end = jsonText.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      parsed = JSON.parse(jsonText.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  const rows = (parsed as { segments?: unknown } | null)?.segments;
  if (!Array.isArray(rows)) return null;
  const out: TimedTranscriptSegment[] = [];
  let rowsWithText = 0;
  for (const row of rows) {
    const r = (row ?? {}) as { startSec?: unknown; endSec?: unknown; start?: unknown; end?: unknown; text?: unknown };
    if (typeof r.text !== 'string') continue;
    const text = r.text.trim();
    if (!text) continue;
    rowsWithText++;
    const rawStart = toSeconds(r.startSec ?? r.start);
    const rawEnd = toSeconds(r.endSec ?? r.end);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
    const startSec = Math.max(0, rawStart);
    const endSec = Math.max(startSec + 0.1, rawEnd);
    out.push({ startSec, endSec, text });
  }
  if (out.length === 0 && rowsWithText > 0) {
    return null;
  }
  return out;
}

function extractAssistantText(
  m: { content?: string | null | Array<{ type?: string; text?: string }> } | undefined
): string {
  if (!m) return '';
  const c = m.content;
  if (typeof c === 'string') return c.trim();
  if (Array.isArray(c)) {
    return c
      .map((p) => (p && typeof p === 'object' && typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();
  }
  return '';
}

export function partTimeRange(partIndex: number): { startMs: number; endMs: number } {
  return {
    startMs: partIndex * RECORDING_TIMESLICE_MS,
    endMs: (partIndex + 1) * RECORDING_TIMESLICE_MS,
  };
}
