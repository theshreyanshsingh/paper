import { getObjectBytes } from '../lib/r2-s3-read';
import { transcribeWebmWithOpenRouter } from '../lib/openrouter-stt';

export type SttSegment = {
  text: string;
  startMs: number;
  endMs: number;
  speakerLabel?: string;
};

type Source = { kind: 'object'; r2ObjectKey: string; openRouterSttModel?: string };

/**
 * Download from R2 (S3 API) and run OpenRouter STT on a single media object.
 * Recording multi-part merges run incrementally via `recording.part.transcription.queued`; this path is only single-object.
 */
export async function transcribeSource(source: Source): Promise<SttSegment[]> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    throw new Error('Set OPENROUTER_API_KEY for speech-to-text');
  }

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
