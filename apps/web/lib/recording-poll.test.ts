import { describe, expect, it } from 'vitest';
import { isAiSummaryPending, recordingPollMode, SUMMARY_PENDING_WINDOW_SEC } from '@/lib/recording-poll';

const NOW = 1_766_000_000;

/** Phase 1 of the merge: transcript published, title and AI summary not yet. */
const phaseOne = { status: 'ready', aiSummaryMarkdown: null, summaryMarkdown: null, mergeError: null, updatedAt: NOW - 10 };

describe('recordingPollMode', () => {
  it('polls fast while uploading or processing', () => {
    expect(recordingPollMode({ status: 'processing', updatedAt: NOW }, NOW)).toBe('inFlight');
    expect(recordingPollMode({ status: 'uploading' }, NOW)).toBe('inFlight');
  });

  it('keeps polling a fresh ready row until its AI summary arrives', () => {
    expect(isAiSummaryPending(phaseOne, NOW)).toBe(true);
    expect(recordingPollMode(phaseOne, NOW)).toBe('idle');
    const phaseTwo = { ...phaseOne, aiSummaryMarkdown: '## Summary\nWe shipped.', updatedAt: NOW };
    expect(isAiSummaryPending(phaseTwo, NOW)).toBe(false);
    expect(recordingPollMode(phaseTwo, NOW)).toBe('stop');
  });

  it('stops when the summary was saved by hand or the merge reported an error', () => {
    expect(recordingPollMode({ ...phaseOne, summaryMarkdown: '- my notes' }, NOW)).toBe('stop');
    expect(recordingPollMode({ ...phaseOne, mergeError: 'Key refused' }, NOW)).toBe('stop');
  });

  it('gives up on a missing summary a few minutes after the last update', () => {
    const justInside = { ...phaseOne, updatedAt: NOW - SUMMARY_PENDING_WINDOW_SEC + 1 };
    expect(recordingPollMode(justInside, NOW)).toBe('idle');
    const old = { ...phaseOne, updatedAt: NOW - SUMMARY_PENDING_WINDOW_SEC };
    expect(isAiSummaryPending(old, NOW)).toBe(false);
    expect(recordingPollMode(old, NOW)).toBe('stop');
    expect(recordingPollMode({ ...phaseOne, updatedAt: null }, NOW)).toBe('stop');
  });

  it('stops on failed and aborted, and never treats them as a pending summary', () => {
    expect(recordingPollMode({ ...phaseOne, status: 'failed' }, NOW)).toBe('stop');
    expect(recordingPollMode({ ...phaseOne, status: 'aborted' }, NOW)).toBe('stop');
    expect(isAiSummaryPending({ ...phaseOne, status: 'failed' }, NOW)).toBe(false);
  });

  it('treats whitespace-only summaries as missing', () => {
    expect(recordingPollMode({ ...phaseOne, aiSummaryMarkdown: '  \n' }, NOW)).toBe('idle');
  });
});
