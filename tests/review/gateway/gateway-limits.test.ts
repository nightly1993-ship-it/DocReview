import { describe, expect, it } from 'vitest';

import {
  APPROVED_LOCALE,
  APPROVED_PROFILE,
  GATEWAY_BASE_URL,
  GATEWAY_REVIEW_PATH,
  MAX_TEXT_UTF16,
  MIN_GATEWAY_TOKEN_LENGTH,
  isTextTooLong,
} from '../../../src/review/gateway/gateway-limits';

describe('gateway limits and destination', () => {
  it('freezes the single approved local Gateway destination', () => {
    expect(GATEWAY_BASE_URL).toBe('http://127.0.0.1:8787');
    expect(GATEWAY_REVIEW_PATH).toBe('/v1/review');
  });

  it('freezes the approved profile and locale', () => {
    expect(APPROVED_PROFILE).toBe('official-v1');
    expect(APPROVED_LOCALE).toBe('zh-CN');
  });

  it('enforces the token minimum length constant', () => {
    expect(MIN_GATEWAY_TOKEN_LENGTH).toBeGreaterThanOrEqual(32);
  });

  it('rejects empty text', () => {
    expect(isTextTooLong('')).toBe(true);
  });

  it('accepts text at the boundary length and rejects one past it', () => {
    expect(isTextTooLong('a'.repeat(MAX_TEXT_UTF16))).toBe(false);
    expect(isTextTooLong('a'.repeat(MAX_TEXT_UTF16 + 1))).toBe(true);
  });
});
