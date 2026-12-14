import { describe, expect, it } from 'vitest';
import { r2CleanupPrefixesForRecording } from './r2-delete-outbox';

describe('r2CleanupPrefixesForRecording', () => {
  it('uses the recording directory and folds keys that live inside it', () => {
    expect(
      r2CleanupPrefixesForRecording(
        {
          r2_prefix: 'recordings/w1/r1',
          merged_r2_key: 'stream:recordings/w1/r1',
          browser_speech_r2_key: 'recordings/w1/r1/browser-speech.json',
        },
        ['recordings/w1/r1/part-00000.webm']
      )
    ).toEqual(['recordings/w1/r1/']);
  });
  it('adds stored keys outside the directory as exact prefixes', () => {
    expect(
      r2CleanupPrefixesForRecording({
        r2_prefix: 'recordings/w1/r1/',
        merged_r2_key: 'merged/w1/r1.webm',
        browser_speech_r2_key: null,
      })
    ).toEqual(['recordings/w1/r1/', 'merged/w1/r1.webm']);
  });
  it('never returns a bucket-wide prefix', () => {
    expect(
      r2CleanupPrefixesForRecording({ r2_prefix: 'recordings/', merged_r2_key: '', browser_speech_r2_key: '/' })
    ).toEqual([]);
  });
});
