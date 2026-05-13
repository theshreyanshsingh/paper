/**
 * OpenRouter STT for short MediaRecorder WebM chunks (tab/system audio) — mirrors jobs `openrouter-stt.ts`.
 */
import type { PaperBindings } from '../types';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_CHUNK_BYTES = 6 * 1024 * 1024;

type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'video_url'; video_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: string } };

function attributionHeaders(env: PaperBindings): Record<string, string> {
  const referer = env.PAPER_APP_URL?.trim() || 'https://github.com/paper-ship/paper';
  return { 'HTTP-Referer': referer, 'X-Title': 'Paper' };
}

function webmBufferHasVideoTrack(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 512 * 1024);
  const slice = buf.subarray(0, n);
  const markers = [
    new TextEncoder().encode('V_VP8'),
    new TextEncoder().encode('V_VP9'),
    new TextEncoder().encode('V_AV1'),
    new TextEncoder().encode('V_MPEG'),
  ];
  for (const tag of markers) {
    if (includesSubslice(slice, tag)) return true;
  }
  return false;
}

function includesSubslice(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

const transcribePrompt =
  'Transcribe all spoken words from the media (audio track if present). ' +
  'If there is no human speech, respond with exactly: (no speech detected) ' +
  'Otherwise output plain transcript text only, no JSON or labels.';

function extractAssistantText(m: {
  content?: string | null | Array<{ type?: string; text?: string }>;
}): string {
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

export async function transcribeWebmChunkWithOpenRouter(
  env: PaperBindings,
  buf: ArrayBuffer
): Promise<string> {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured');
  }
  const model =
    env.OPENROUTER_STT_MODEL?.trim() || 'google/gemini-3.1-flash-lite';
  const u8 = new Uint8Array(buf);
  if (u8.byteLength < 1) return '';
  if (u8.byteLength > MAX_CHUNK_BYTES) {
    throw new Error(`Chunk too large for live STT (${u8.byteLength} bytes)`);
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  const b64 = btoa(binary);
  const hasVideo = webmBufferHasVideoTrack(u8);
  const content: ChatPart[] = hasVideo
    ? [
        { type: 'text', text: transcribePrompt },
        { type: 'video_url', video_url: { url: `data:video/webm;base64,${b64}` } },
      ]
    : [
        { type: 'text', text: transcribePrompt },
        { type: 'input_audio', input_audio: { data: b64, format: 'webm' } },
      ];

  const res = await fetch(`${OPENROUTER_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...attributionHeaders(env),
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content }],
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    if (res.status === 400 && !hasVideo) {
      const retry = await fetch(`${OPENROUTER_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...attributionHeaders(env),
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: transcribePrompt },
                { type: 'video_url', video_url: { url: `data:audio/webm;base64,${b64}` } },
              ],
            },
          ],
        }),
      });
      if (retry.ok) {
        const j2 = (await retry.json()) as {
          choices?: Array<{ message?: { content?: string | null | Array<{ type?: string; text?: string }> } }>;
        };
        return extractAssistantText(j2.choices?.[0]?.message ?? {});
      }
    }
    throw new Error(`OpenRouter STT ${res.status}: ${t.slice(0, 800)}`);
  }
  const j = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null | Array<{ type?: string; text?: string }> } }>;
  };
  return extractAssistantText(j.choices?.[0]?.message ?? {});
}
