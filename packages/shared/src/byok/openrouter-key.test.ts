import { describe, expect, it } from 'vitest';
import {
  isOpenRouterKeyRejection,
  isOpenRouterKeyRejectionErrorBody,
  normalizeOpenRouterKeyInput,
  openRouterKeyFailureMessage,
  OPENROUTER_KEY_REJECTED_MESSAGE,
  OPENROUTER_KEY_UNAVAILABLE_MESSAGE,
} from './openrouter-key';

describe('isOpenRouterKeyRejection', () => {
  it('treats 401, 402 and key-limit 403 as a refused key', () => {
    expect(isOpenRouterKeyRejection(401)).toBe(true);
    expect(isOpenRouterKeyRejection(402, '{"error":{"message":"Insufficient credits"}}')).toBe(true);
    expect(isOpenRouterKeyRejection(403, '{"error":{"message":"Key limit exceeded"}}')).toBe(true);
  });

  it('does not blame the key for moderation, rate limits or server errors', () => {
    expect(isOpenRouterKeyRejection(403, '{"error":{"message":"Input was flagged by moderation"}}')).toBe(false);
    for (const status of [400, 408, 429, 500, 502, 503]) {
      expect(isOpenRouterKeyRejection(status)).toBe(false);
    }
  });

  it('reads mid-stream error objects', () => {
    expect(isOpenRouterKeyRejectionErrorBody({ code: 402, message: 'Insufficient credits' })).toBe(true);
    expect(isOpenRouterKeyRejectionErrorBody({ code: '401' })).toBe(true);
    expect(isOpenRouterKeyRejectionErrorBody({ code: 502, message: 'provider down' })).toBe(false);
    expect(isOpenRouterKeyRejectionErrorBody('boom')).toBe(false);
    expect(isOpenRouterKeyRejectionErrorBody(null)).toBe(false);
  });
});

describe('helpers', () => {
  it('maps failure codes to user-visible messages', () => {
    expect(openRouterKeyFailureMessage('openrouter_key_rejected')).toBe(OPENROUTER_KEY_REJECTED_MESSAGE);
    expect(openRouterKeyFailureMessage('openrouter_key_unavailable')).toBe(OPENROUTER_KEY_UNAVAILABLE_MESSAGE);
  });

  it('normalizes pasted keys and refuses obvious junk', () => {
    expect(normalizeOpenRouterKeyInput('  sk-or-v1-abcdefghijklmnopqrstuvwxyz\n')).toBe('sk-or-v1-abcdefghijklmnopqrstuvwxyz');
    expect(normalizeOpenRouterKeyInput('short')).toBeNull();
    expect(normalizeOpenRouterKeyInput('sk-or-v1 abcdefghijklmnopqrstuvwxyz')).toBeNull();
    expect(normalizeOpenRouterKeyInput('x'.repeat(257))).toBeNull();
  });
});
