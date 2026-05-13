import { describe, expect, it } from 'vitest';
import { browserSpeechPutBodySchema, parseBrowserSpeechRawColumn, serializeBrowserSpeechForDatabase } from './browser-speech';

describe('browserSpeechPutBodySchema', () => {
  it('round-trips and parses for model text', () => {
    const body = {
      v: 1 as const,
      segments: [{ text: 'hello', startMs: 0, endMs: 100 }],
      locale: 'en-US',
    };
    expect(browserSpeechPutBodySchema.safeParse(body).success).toBe(true);
    const col = serializeBrowserSpeechForDatabase(body);
    const { plainTextForModel, payload } = parseBrowserSpeechRawColumn(col);
    expect(payload?.segments[0]?.text).toBe('hello');
    expect(plainTextForModel).toContain('hello');
  });

  it('accepts plain string column as model input', () => {
    const { payload, plainTextForModel } = parseBrowserSpeechRawColumn('  raw fallback ');
    expect(payload).toBeNull();
    expect(plainTextForModel).toBe('raw fallback');
  });
});
