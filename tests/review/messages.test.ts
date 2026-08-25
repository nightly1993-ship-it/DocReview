import { describe, expect, it } from 'vitest';

import type { RequestId } from '../../src/domain/review';
import {
  isBackgroundResponse,
  parseReviewRequest,
  parseWriteRequest,
} from '../../src/review/messages';

const requestId = 'req-123' as RequestId;

function validInput() {
  return {
    requestId,
    text: '测试正文',
    profile: 'official-v1',
    locale: 'zh-CN',
  };
}

describe('parseReviewRequest', () => {
  it('accepts an exact four-field request', () => {
    const result = parseReviewRequest(validInput());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.value).sort()).toEqual([
        'locale',
        'profile',
        'requestId',
        'text',
      ]);
    }
  });

  it('rejects extra fields (session ids, fingerprints, OA urls)', () => {
    const result = parseReviewRequest({
      ...validInput(),
      documentSessionId: 'session-1',
      sourceFingerprint: 'sha256:x',
      oaUrl: 'http://oa.example',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects non-objects and non-string fields', () => {
    expect(parseReviewRequest('junk').ok).toBe(false);
    expect(parseReviewRequest(null).ok).toBe(false);
    expect(parseReviewRequest({ ...validInput(), text: 42 }).ok).toBe(false);
  });

  it('rejects unsupported profile/locale and overlong or CR text', () => {
    expect(
      parseReviewRequest({ ...validInput(), profile: 'other' }).ok,
    ).toBe(false);
    expect(parseReviewRequest({ ...validInput(), locale: 'en' }).ok).toBe(false);
    expect(parseReviewRequest({ ...validInput(), text: 'a\r\nb' }).ok).toBe(false);
    expect(parseReviewRequest({ ...validInput(), text: 'a'.repeat(20001) }).ok).toBe(false);
  });
});

describe('parseWriteRequest', () => {
  const valid = {
    transactionId: 'tx-1',
    phase: 'write' as const,
    rawStart: 0,
    rawEnd: 4,
    originalText: '事项',
    suggestedText: '事项（修正）',
  };

  it('accepts an exact write request', () => {
    const result = parseWriteRequest(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(valid);
  });

  it('rejects extra, missing, or malformed fields', () => {
    expect(parseWriteRequest({ ...valid, documentId: 'd' }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, phase: 'swap' }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, rawStart: -1 }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, rawEnd: 0 }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, rawEnd: 600001 }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, originalText: '' }).ok).toBe(false);
    expect(parseWriteRequest({ ...valid, originalText: 'a\r\nb' }).ok).toBe(true);
    expect(parseWriteRequest('junk').ok).toBe(false);
  });
});

describe('isBackgroundResponse', () => {
  it('accepts has-key, review-value, write-outcome, and error responses', () => {
    expect(isBackgroundResponse({ ok: true, hasKey: true })).toBe(true);
    expect(isBackgroundResponse({ ok: true, value: { schemaVersion: 1 } })).toBe(true);
    expect(isBackgroundResponse({ ok: true, outcome: { ok: true, textAfter: 'x' } })).toBe(true);
    expect(isBackgroundResponse({ ok: false, error: 'no-key' })).toBe(true);
  });

  it('rejects garbage so the content script fails closed', () => {
    expect(isBackgroundResponse(undefined)).toBe(false);
    expect(isBackgroundResponse('junk')).toBe(false);
    expect(isBackgroundResponse({ ok: true })).toBe(false);
    expect(isBackgroundResponse({ ok: false })).toBe(false);
  });
});
