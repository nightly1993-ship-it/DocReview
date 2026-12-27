import { describe, expect, it } from 'vitest';

import type { RequestId } from '../../src/domain/review';
import {
  isBackgroundResponse,
  isCredentialsChangedMessage,
  parseChatRequest,
  parseChatResponse,
  parseDeviceAuthResponse,
  parseHasKeyResponse,
  parseLayoutApplyResponse,
  parseLayoutReportResponse,
  parseListModelsResponse,
  parseReviewRequest,
  parseReviewResponse,
  parseOneShotWriteOutcome,
  parseWriteOutcomeResponse,
  parseWriteRequest,
  parseRevealRequest,
  parseRevealOutcomeResponse,
  parseReviewThinkingProgress,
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

describe('parseRevealRequest', () => {
  const valid = {
    rawStart: 0,
    rawEnd: 4,
    originalText: '事项',
  };

  it('accepts an exact reveal request', () => {
    const result = parseRevealRequest(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(valid);
  });

  it('rejects extra, missing, or malformed fields', () => {
    expect(parseRevealRequest({ ...valid, suggestedText: 'x' }).ok).toBe(false);
    expect(parseRevealRequest({ ...valid, rawStart: -1 }).ok).toBe(false);
    expect(parseRevealRequest({ ...valid, originalText: '' }).ok).toBe(false);
    expect(parseRevealRequest({ rawStart: 0, rawEnd: 4 }).ok).toBe(false);
  });
});

describe('parseDeviceAuthResponse', () => {
  const now = 1_000_000;
  const panel = {
    ok: true,
    deviceStatus: 'pending',
    userCode: 'ABCD-EFGH',
    verificationUri: 'https://auth.openai.com/codex/device',
    expiresAt: now + 60_000,
  };

  it('parses a start/status panel pending with exact keys', () => {
    expect(parseDeviceAuthResponse(panel, 'panel', now)).toEqual({
      ok: true,
      kind: 'panel',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: now + 60_000,
    });
    expect(parseDeviceAuthResponse({ ...panel, retryAfterMs: 5000 }, 'panel', now)).toEqual({
      ok: true,
      kind: 'panel',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: now + 60_000,
      retryAfterMs: 5000,
    });
  });

  it('parses poll pending, terminal, and error variants', () => {
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'pending', retryAfterMs: 5000 }, 'poll', now)).toEqual({
      ok: true,
      kind: 'poll',
      retryAfterMs: 5000,
    });
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'connected' }, 'poll', now)).toEqual({
      ok: true,
      kind: 'connected',
    });
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'cancelled' }, 'poll', now)).toEqual({
      ok: true,
      kind: 'cancelled',
    });
    expect(parseDeviceAuthResponse({ ok: false, error: 'no-pending', detail: 'x' }, 'any', now)).toEqual({
      ok: false,
      kind: 'error',
      error: 'no-pending',
      detail: 'x',
    });
  });

  it('rejects a panel response for a poll expectation and vice versa', () => {
    expect(parseDeviceAuthResponse(panel, 'poll', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'pending', retryAfterMs: 5000 }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'connected' }, 'panel', now)).toBeNull();
  });

  it('rejects extra keys (deviceCode/token/binding/generation) and accessors', () => {
    expect(parseDeviceAuthResponse({ ...panel, deviceCode: 'secret' }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, access_token: 'secret' }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, binding: 'b', generation: 1 }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse(
      Object.defineProperty({ ...panel }, 'userCode', { get: () => 'ABCD-EFGH' }),
      'panel',
      now,
    )).toBeNull();
  });

  it('rejects wrong types and out-of-range userCode/URL/expiry/retry', () => {
    expect(parseDeviceAuthResponse({ ...panel, userCode: 42 }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, userCode: 'x'.repeat(257) }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, userCode: 'A\r\nB' }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, verificationUri: 'http://auth.openai.com/device' }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, verificationUri: '' }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, expiresAt: now - 1 }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ...panel, expiresAt: NaN }, 'panel', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ok: true, deviceStatus: 'pending', retryAfterMs: -1 }, 'poll', now)).toBeNull();
    expect(parseDeviceAuthResponse({ ok: false, error: '' }, 'any', now)).toBeNull();
    expect(parseDeviceAuthResponse(null, 'any', now)).toBeNull();
    expect(parseDeviceAuthResponse('junk', 'any', now)).toBeNull();
  });
});

describe('parseListModelsResponse', () => {
  const models = [
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
    { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
  ];

  it('A-21: returns only a non-negative safe credential generation', () => {
    const response = { ok: true, models, credentialGeneration: 2 };
    expect(parseListModelsResponse(response)).toEqual(response);
    for (const credentialGeneration of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2', null]) {
      expect(parseListModelsResponse({ ...response, credentialGeneration })).toBeNull();
    }
  });

  it('accepts an exact bounded ok+models response', () => {
    expect(parseListModelsResponse({ ok: true, models })).toEqual({
      ok: true,
      models,
    });
  });

  it('rejects ok:false, non-objects, and missing/empty/overlong arrays', () => {
    expect(parseListModelsResponse({ ok: false, error: 'unauthorized' })).toBeNull();
    expect(parseListModelsResponse('junk')).toBeNull();
    expect(parseListModelsResponse(null)).toBeNull();
    expect(parseListModelsResponse(undefined)).toBeNull();
    expect(parseListModelsResponse({ ok: true })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [] })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: 'x' })).toBeNull();
  });

  it('rejects extra keys, wrong entry keys, and out-of-range strings', () => {
    expect(
      parseListModelsResponse({ ok: true, models, deviceStatus: 'pending' }),
    ).toBeNull();
    expect(
      parseListModelsResponse({
        ok: true,
        models: [{ slug: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }],
      }),
    ).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [{ id: '', label: 'X' }] })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [{ id: 'x'.repeat(129), label: 'X' }] })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [{ id: 'm', label: 'x'.repeat(129) }] })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [{ id: 'm\r\nx', label: 'X' }] })).toBeNull();
    expect(parseListModelsResponse({ ok: true, models: [{ id: 'm', label: 42 }] })).toBeNull();
  });

  it('rejects accessor-only models or ok properties', () => {
    expect(
      parseListModelsResponse(
        Object.defineProperty({ ok: true }, 'models', { get: () => models }),
      ),
    ).toBeNull();
    expect(
      parseListModelsResponse(
        Object.defineProperty({}, 'ok', { get: () => true }),
      ),
    ).toBeNull();
  });
});

describe('parseHasKeyResponse', () => {
  it('accepts a connected response with exactly the two bounded model fields', () => {
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'gpt-5.6-luna',
        modelLabel: 'GPT-5.6 Luna',
      }),
    ).toEqual({
      ok: true,
      hasKey: true,
      modelId: 'gpt-5.6-luna',
      modelLabel: 'GPT-5.6 Luna',
    });
  });

  it('accepts a disconnected response without model fields', () => {
    expect(parseHasKeyResponse({ ok: true, hasKey: false })).toEqual({
      ok: true,
      hasKey: false,
    });
  });

  it('rejects hasKey true missing either model field', () => {
    expect(parseHasKeyResponse({ ok: true, hasKey: true })).toBeNull();
    expect(
      parseHasKeyResponse({ ok: true, hasKey: true, modelId: 'm' }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({ ok: true, hasKey: true, modelLabel: 'X' }),
    ).toBeNull();
  });

  it('rejects hasKey false carrying model fields', () => {
    expect(
      parseHasKeyResponse({ ok: true, hasKey: false, modelId: 'm', modelLabel: 'X' }),
    ).toBeNull();
  });

  it('rejects extra keys, accessors, wrong types, and out-of-range strings', () => {
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'm',
        modelLabel: 'X',
        secret: 'must-not-pass',
      }),
    ).toBeNull();
    expect(
      parseHasKeyResponse(
        Object.defineProperty({ ok: true, hasKey: true }, 'modelId', {
          get: () => 'm',
        }),
      ),
    ).toBeNull();
    expect(
      parseHasKeyResponse({ ok: true, hasKey: true, modelId: '', modelLabel: 'X' }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'x'.repeat(129),
        modelLabel: 'X',
      }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'm',
        modelLabel: 'x'.repeat(129),
      }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'm\r\nx',
        modelLabel: 'X',
      }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({
        ok: true,
        hasKey: true,
        modelId: 'm',
        modelLabel: 'X\nY',
      }),
    ).toBeNull();
    expect(
      parseHasKeyResponse({ ok: true, hasKey: true, modelId: 42, modelLabel: 'X' }),
    ).toBeNull();
    expect(parseHasKeyResponse({ ok: false, hasKey: false })).toBeNull();
    expect(parseHasKeyResponse('junk')).toBeNull();
    expect(parseHasKeyResponse(null)).toBeNull();
    expect(parseHasKeyResponse(undefined)).toBeNull();
  });
});

describe('parseChatResponse', () => {
  it('accepts a plain text-only success', () => {
    expect(parseChatResponse({ ok: true, text: '答复' })).toEqual({
      ok: true,
      text: '答复',
    });
  });

  it('accepts a bounded servedModel alongside text', () => {
    expect(
      parseChatResponse({ ok: true, text: '答复', servedModel: 'grok-4.5' }),
    ).toEqual({ ok: true, text: '答复', servedModel: 'grok-4.5' });
  });

  it('accepts the requested model of this turn and rejects a malformed one', () => {
    expect(parseChatResponse({ ok: true, text: '答复', requestedModel: 'grok-4.5', servedModel: 'grok-4.5-0601' }))
      .toEqual({ ok: true, text: '答复', requestedModel: 'grok-4.5', servedModel: 'grok-4.5-0601' });
    expect(parseChatResponse({ ok: true, text: '答复', requestedModel: 'bad\nmodel' })).toBeNull();
    expect(parseReviewResponse({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] }, requestedModel: 'deepseek-flash' }))
      .toEqual({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] }, requestedModel: 'deepseek-flash' });
  });

  it('rejects ok:false, non-objects, empty/overlong text, and extra keys', () => {
    expect(parseChatResponse({ ok: false, error: 'no-key' })).toBeNull();
    expect(parseChatResponse('junk')).toBeNull();
    expect(parseChatResponse(null)).toBeNull();
    expect(parseChatResponse({ ok: true, text: '' })).toBeNull();
    expect(parseChatResponse({ ok: true, text: 'x'.repeat(8001) })).toBeNull();
    expect(
      parseChatResponse({ ok: true, text: 'x', servedModel: 'm', secret: 'must-not-pass' }),
    ).toBeNull();
  });

  it('rejects an overlong or CR/LF servedModel', () => {
    expect(
      parseChatResponse({ ok: true, text: 'x', servedModel: 'x'.repeat(129) }),
    ).toBeNull();
    expect(
      parseChatResponse({ ok: true, text: 'x', servedModel: 'grok-4.5\nhostile' }),
    ).toBeNull();
    expect(parseChatResponse({ ok: true, text: 'x', servedModel: '' })).toBeNull();
  });
});

describe('parseReviewResponse', () => {
  it('accepts a plain value and a bounded optional servedModel', () => {
    expect(parseReviewResponse({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] } })).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId: 'r', issues: [] },
    });
    expect(
      parseReviewResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'grok-4.5',
      }),
    ).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId: 'r', issues: [] },
      servedModel: 'grok-4.5',
    });
  });

  it('rejects missing/non-object value, extra keys, and malformed servedModel', () => {
    expect(parseReviewResponse({ ok: true })).toBeNull();
    expect(parseReviewResponse({ ok: true, value: 42 })).toBeNull();
    expect(
      parseReviewResponse({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] }, secret: 'x' }),
    ).toBeNull();
    expect(
      parseReviewResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'x'.repeat(129),
      }),
    ).toBeNull();
    expect(
      parseReviewResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'grok-4.5\nhostile',
      }),
    ).toBeNull();
  });
});

describe('isBackgroundResponse', () => {
  it('accepts only an exact opaque editor document identity', () => {
    expect(isBackgroundResponse({ ok: true, target: 'SYNTHETICDOC0001:0123abcd' })).toBe(true);
    expect(isBackgroundResponse({ ok: true, target: 'http://192.168.1.7:8089/doc' })).toBe(false);
    expect(isBackgroundResponse({ ok: true, target: 'SYNTHETICDOC0001:0123abcd', text: 'x' })).toBe(false);
    expect(isBackgroundResponse({ ok: true, target: 4 })).toBe(false);
  });
  it('accepts has-key, review-value, write-outcome, and error responses', () => {
    expect(
      isBackgroundResponse({
        ok: true,
        hasKey: true,
        modelId: 'gpt-5.6-luna',
        modelLabel: 'GPT-5.6 Luna',
      }),
    ).toBe(true);
    expect(isBackgroundResponse({ ok: true, hasKey: false })).toBe(true);
    expect(isBackgroundResponse({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] } })).toBe(true);
    expect(isBackgroundResponse({ ok: true, outcome: { ok: true, textAfter: 'x' } })).toBe(true);
    expect(isBackgroundResponse({ ok: true, reveal: { ok: true } })).toBe(true);
    expect(
      isBackgroundResponse({
        ok: true,
        reveal: { ok: false, errorCode: 'api-unsupported' },
      }),
    ).toBe(true);
    expect(
      isBackgroundResponse({
        ok: true,
        outcome: { ok: true, textAfter: 'x' },
        reveal: { ok: true },
      }),
    ).toBe(false);
    expect(isBackgroundResponse({ ok: false, error: 'no-key' })).toBe(true);
  });

  it('strictly parses reveal envelopes', () => {
    expect(parseRevealOutcomeResponse({ ok: true, reveal: { ok: true } })).toEqual({
      ok: true,
      reveal: { ok: true },
    });
    expect(
      parseRevealOutcomeResponse({
        ok: true,
        reveal: { ok: false, errorCode: 'range-mismatch' },
      }),
    ).toEqual({
      ok: true,
      reveal: { ok: false, errorCode: 'range-mismatch' },
    });
    expect(parseRevealOutcomeResponse({ ok: true, reveal: { ok: true, method: 'select' } })).toBeNull();
    expect(parseRevealOutcomeResponse({ ok: true, outcome: { ok: true } })).toBeNull();
  });

  it('accepts a fixed boundary refusal reason only with boundary-unsupported', () => {
    expect(parseOneShotWriteOutcome({ ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' }))
      .toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' });
    expect(parseOneShotWriteOutcome({ ok: false, errorCode: 'boundary-unsupported' }))
      .toEqual({ ok: false, errorCode: 'boundary-unsupported' });
    for (const value of [
      { ok: false, errorCode: 'boundary-unsupported', reason: '正文秘密' },
      { ok: false, errorCode: 'boundary-unsupported', reason: 'constructor' },
      { ok: false, errorCode: 'range-mismatch', reason: 'table' },
      { ok: false, errorCode: 'boundary-unsupported', reason: 'table', extra: 1 },
      { ok: true, textAfter: '正文', reason: 'table' },
    ]) expect(parseOneShotWriteOutcome(value)).toBeNull();
  });

  it('strictly parses bounded write outcomes and exact envelopes', () => {
    expect(parseOneShotWriteOutcome({ ok: false, errorCode: 'range-mismatch', stage: 'context' }))
      .toEqual({ ok: false, errorCode: 'range-mismatch', stage: 'context' });
    for (const value of [
      { ok: false, errorCode: 'range-mismatch', stage: '正文秘密' },
      { ok: false, errorCode: 'range-mismatch', get stage() { throw new Error('must not access'); } },
      { ok: false, errorCode: 'range-mismatch', stage: 'context', source: '正文秘密' },
      { ok: false, errorCode: 'write-failed', stage: 'context' },
      { ok: true, textAfter: '正文', stage: 'context' },
    ]) expect(parseOneShotWriteOutcome(value)).toBeNull();
    expect(parseOneShotWriteOutcome({ ok: true, textAfter: '日期', restoreRange: { start: 4, end: 6 } })).toEqual({
      ok: true, textAfter: '日期', restoreRange: { start: 4, end: 6 },
    });
    for (const restoreRange of [undefined, { start: -1, end: 2 }, { start: 2, end: 1 },
      { start: 0, end: 500001 }, { start: 0.5, end: 2 }, { start: 0, end: 2, extra: true }]) {
      expect(parseOneShotWriteOutcome({ ok: true, textAfter: '日期', restoreRange })).toBeNull();
    }
    expect(parseOneShotWriteOutcome({ ok: true, textAfter: '' })).toEqual({
      ok: true,
      textAfter: '',
    });
    expect(
      parseOneShotWriteOutcome({ ok: false, errorCode: 'range-mismatch' }),
    ).toEqual({ ok: false, errorCode: 'range-mismatch' });
    expect(
      parseWriteOutcomeResponse({
        ok: true,
        outcome: { ok: true, textAfter: '正文' },
      }),
    ).toEqual({ ok: true, outcome: { ok: true, textAfter: '正文' } });

    for (const value of [
      { ok: true, textAfter: 1 },
      { ok: true, textAfter: 'x', extra: true },
      { ok: true, textAfter: 'x'.repeat(500_001) },
      { ok: false, errorCode: 'made-up' },
      { ok: false, errorCode: 'write-failed', textAfter: 'x' },
    ]) {
      expect(parseOneShotWriteOutcome(value)).toBeNull();
    }
    expect(
      parseWriteOutcomeResponse({
        ok: true,
        outcome: { ok: true, textAfter: 'x' },
        extra: true,
      }),
    ).toBeNull();
    expect(
      isBackgroundResponse({
        ok: true,
        outcome: { ok: true, textAfter: 'x', extra: true },
      }),
    ).toBe(false);
    let accessed = false;
    const accessorEnvelope = { ok: true } as Record<string, unknown>;
    Object.defineProperty(accessorEnvelope, 'outcome', {
      enumerable: true,
      get: () => {
        accessed = true;
        return { ok: true, textAfter: 'x' };
      },
    });
    expect(isBackgroundResponse(accessorEnvelope)).toBe(false);
    expect(accessed).toBe(false);
  });

  it('rejects a has-key response missing its model fields or carrying extra keys', () => {
    expect(isBackgroundResponse({ ok: true, hasKey: true })).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        hasKey: true,
        modelId: 'm',
        modelLabel: 'X',
        secret: 'must-not-pass',
      }),
    ).toBe(false);
    expect(
      isBackgroundResponse({ ok: true, hasKey: false, modelId: 'm', modelLabel: 'X' }),
    ).toBe(false);
  });

  it('accepts a bounded list-models response', () => {
    expect(
      isBackgroundResponse({
        ok: true,
        models: [{ id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }],
      }),
    ).toBe(true);
  });

  it('rejects a list-models response smuggled with extra or device fields', () => {
    expect(
      isBackgroundResponse({
        ok: true,
        models: [{ id: 'm', label: 'X' }],
        hasKey: true,
      }),
    ).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        models: [{ id: 'm', label: 'X' }],
        text: 'junk',
      }),
    ).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        models: [{ id: 'm', label: 'X' }],
        deviceStatus: 'pending',
      }),
    ).toBe(false);
  });

  it('accepts a bounded Device Code status/pending response', () => {
    expect(isBackgroundResponse({
      ok: true,
      deviceStatus: 'pending',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: Date.now() + 60_000,
      retryAfterMs: 5000,
    })).toBe(true);
  });

  it('rejects a device response carrying a device code or extra keys', () => {
    expect(isBackgroundResponse({
      ok: true,
      deviceStatus: 'pending',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: Date.now() + 60_000,
      deviceCode: 'must-not-pass',
    })).toBe(false);
    expect(isBackgroundResponse({
      ok: true,
      deviceStatus: 'pending',
      accessToken: 'must-not-pass',
    })).toBe(false);
  });

  it('rejects a device response smuggled with hasKey/text/value/outcome keys', () => {
    const panel = {
      ok: true,
      deviceStatus: 'pending',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: Date.now() + 60_000,
    };
    expect(isBackgroundResponse({ ...panel, text: 'junk' })).toBe(false);
    expect(isBackgroundResponse({ ...panel, hasKey: true })).toBe(false);
    expect(isBackgroundResponse({ ...panel, value: { schemaVersion: 1, requestId: 'r', issues: [] } })).toBe(false);
    expect(isBackgroundResponse({ ...panel, outcome: { ok: true, textAfter: 'x' } })).toBe(false);
  });

  it('rejects a failure response carrying deviceCode/token extra keys', () => {
    expect(isBackgroundResponse({ ok: false, error: 'no-pending', deviceCode: 'secret' })).toBe(false);
    expect(isBackgroundResponse({ ok: false, error: 'no-pending', access_token: 'secret' })).toBe(false);
    expect(isBackgroundResponse({ ok: false, error: 'no-pending', binding: 'b', generation: 1 })).toBe(false);
    // A plain failure without sensitive extra keys still passes.
    expect(isBackgroundResponse({ ok: false, error: 'no-pending' })).toBe(true);
  });

  it('accepts chat and review responses carrying a bounded servedModel', () => {
    expect(
      isBackgroundResponse({ ok: true, text: '答复', servedModel: 'grok-4.5' }),
    ).toBe(true);
    expect(
      isBackgroundResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'grok-4.5',
      }),
    ).toBe(true);
  });

  it('rejects chat/review responses with overlong, CR/LF, or smuggled servedModel', () => {
    expect(
      isBackgroundResponse({ ok: true, text: '答复', servedModel: 'x'.repeat(129) }),
    ).toBe(false);
    expect(
      isBackgroundResponse({ ok: true, text: '答复', servedModel: 'a\nb' }),
    ).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        text: '答复',
        servedModel: 'm',
        secret: 'must-not-pass',
      }),
    ).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'a\nb',
      }),
    ).toBe(false);
    expect(
      isBackgroundResponse({
        ok: true,
        value: { schemaVersion: 1, requestId: 'r', issues: [] },
        servedModel: 'm',
        secret: 'must-not-pass',
      }),
    ).toBe(false);
    expect(isBackgroundResponse({ ok: true, text: '' })).toBe(false);
    expect(isBackgroundResponse({ ok: true, value: 42 })).toBe(false);
  });

  it('A-26: requires a complete gateway response and never invokes envelope or array getters', () => {
    for (const value of [{ junk: 1 }, { schemaVersion: 1 }, { schemaVersion: 1, requestId: 'r', issues: [{}] }]) {
      expect(parseReviewResponse({ ok: true, value })).toBeNull();
      expect(isBackgroundResponse({ ok: true, value })).toBe(false);
    }
    const get = () => { throw new Error('must not run'); };
    expect(isBackgroundResponse(Object.defineProperty({ ok: true }, 'value', { get }))).toBe(false);
    expect(parseChatRequest(Object.defineProperty([], 0, { get }))).toEqual({ ok: false });
  });

  it('A-26: rejects non-plain prototypes and accessor properties on review responses and chat requests', () => {
    class CustomBox {
      ok = true;
      value = { schemaVersion: 1, requestId: 'r', issues: [] };
    }
    expect(parseReviewResponse(new CustomBox())).toBeNull();
    expect(parseReviewResponse(new Date())).toBeNull();
    const withGetterValue = { ok: true, value: {} };
    Object.defineProperty(withGetterValue.value, 'schemaVersion', { get: () => 1, enumerable: true });
    expect(parseReviewResponse(withGetterValue)).toBeNull();
    const chatWithGetter = {};
    Object.defineProperty(chatWithGetter, 'role', { get: () => 'user', enumerable: true });
    Object.defineProperty(chatWithGetter, 'content', { value: 'hi', enumerable: true });
    expect(parseChatRequest([chatWithGetter])).toEqual({ ok: false });
  });

  it('rejects garbage so the content script fails closed', () => {
    expect(isBackgroundResponse(undefined)).toBe(false);
    expect(isBackgroundResponse('junk')).toBe(false);
    expect(isBackgroundResponse({ ok: true })).toBe(false);
    expect(isBackgroundResponse({ ok: false })).toBe(false);
  });
});

describe('parseReviewThinkingProgress', () => {
  it('accepts only the exact in-flight thinking envelope', () => {
    expect(
      parseReviewThinkingProgress({
        type: 'docreview-review-thinking',
        requestId: 'req-1',
        text: '思考',
        answer: false,
      }),
    ).toEqual({
      type: 'docreview-review-thinking',
      requestId: 'req-1',
      text: '思考',
      answer: false,
    });
    expect(
      parseReviewThinkingProgress({
        type: 'docreview-review-thinking',
        requestId: 'req-1',
        text: '思考',
      }),
    ).toBeNull();
    expect(
      parseReviewThinkingProgress({
        type: 'docreview-review-thinking',
        requestId: 'req-1',
        text: '思考',
        extra: 1,
      }),
    ).toBeNull();
    expect(
      parseReviewThinkingProgress({
        type: 'docreview-credentials-changed',
        requestId: 'req-1',
        text: '思考',
      }),
    ).toBeNull();
  });
});

describe('isCredentialsChangedMessage', () => {
  it('accepts only the exact one-way notification', () => {
    expect(isCredentialsChangedMessage({ type: 'docreview-credentials-changed' })).toBe(true);
    expect(isCredentialsChangedMessage({ type: 'docreview-has-key' })).toBe(false);
    expect(
      isCredentialsChangedMessage({
        type: 'docreview-credentials-changed',
        secret: 'must-not-pass',
      }),
    ).toBe(false);
    expect(
      isCredentialsChangedMessage(
        Object.defineProperty({}, 'type', {
          get: () => 'docreview-credentials-changed',
        }),
      ),
    ).toBe(false);
    expect(isCredentialsChangedMessage(null)).toBe(false);
    expect(isCredentialsChangedMessage('x')).toBe(false);
  });
});

describe('layout report response parsing', () => {
  const FINDING = {
    id: 'top-margin',
    label: '天头（上白边）',
    expected: '37.0 mm',
    observed: '37.0 mm',
    status: 'match',
  };
  const REPORT = {
    ok: true,
    layout: {
      templateVersion: 'GBT-9704-2012',
      unit: 'mm',
      items: [FINDING],
    },
  };

  it('parses an exact layout success response', () => {
    const parsed = parseLayoutReportResponse(REPORT);
    expect(parsed).not.toBeNull();
    expect(parsed?.templateVersion).toBe('GBT-9704-2012');
    expect(parsed?.unit).toBe('mm');
    expect(parsed?.items[0]).toMatchObject({ id: 'top-margin', status: 'match' });
  });

  it('rejects saved-file sources and reasons, which the check no longer produces (2.1.60)', () => {
    for (const layout of [
      { ...REPORT.layout, source: 'saved-docx' },
      { ...REPORT.layout, truncated: true },
      { ...REPORT.layout, items: [{ ...FINDING, source: 'saved-docx' }] },
      { ...REPORT.layout, items: [{ ...FINDING, observed: null, status: 'unchecked', reason: 'http-404' }] },
      { ...REPORT.layout, items: [{ ...FINDING, observed: null, status: 'unchecked', reason: 'network' }] },
    ]) expect(parseLayoutReportResponse({ ...REPORT, layout })).toBeNull();
  });

  it('accepts an unchecked finding with a reason', () => {
    const parsed = parseLayoutReportResponse({
      ok: true,
      layout: {
        templateVersion: 'GBT-9704-2012',
        unit: 'unknown',
        items: [
          { ...FINDING, observed: null, status: 'unchecked', reason: 'unit-unknown' },
        ],
      },
    });
    expect(parsed?.items[0]).toMatchObject({ status: 'unchecked', reason: 'unit-unknown' });
  });

  it('accepts a px-unit layout response (96dpi real OA readings)', () => {
    const parsed = parseLayoutReportResponse({
      ok: true,
      layout: {
        templateVersion: 'GBT-9704-2012',
        unit: 'px',
        items: [
          { ...FINDING, expected: '210.0 mm', observed: '210.0 mm' },
          { ...FINDING, id: 'top-margin', observed: '25.4 mm', status: 'mismatch' },
        ],
      },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unit).toBe('px');
    expect(parsed?.items[1]).toMatchObject({ status: 'mismatch', observed: '25.4 mm' });
  });

  it('rejects smuggled keys, bad statuses, reasons, units, or empty items', () => {
    expect(parseLayoutReportResponse({ ...REPORT, secret: 'x' })).toBeNull();
    expect(
      parseLayoutReportResponse({ ...REPORT, layout: { ...REPORT.layout, items: [] } }),
    ).toBeNull();
    expect(
      parseLayoutReportResponse({
        ...REPORT,
        layout: { ...REPORT.layout, items: [{ ...FINDING, status: 'invalid' }] },
      }),
    ).toBeNull();
    expect(
      parseLayoutReportResponse({
        ...REPORT,
        layout: { ...REPORT.layout, items: [{ ...FINDING, reason: 'invalid' }] },
      }),
    ).toBeNull();
    expect(
      parseLayoutReportResponse({
        ...REPORT,
        layout: { ...REPORT.layout, unit: 'inches' },
      }),
    ).toBeNull();
    expect(
      parseLayoutReportResponse({
        ...REPORT,
        layout: { ...REPORT.layout, items: [{ ...FINDING, observed: 'a\nb' }] },
      }),
    ).toBeNull();
  });

  it('rejects the retired list-labels probe envelope', () => {
    // Audit A-10: the channel was removed; its envelope is never a valid response.
    expect(isBackgroundResponse({ ok: true, listLabels: { scanned: 4, labeled: 2, samples: ['（一）'] } })).toBe(false);
    expect(isBackgroundResponse({ ok: true, text: '回复', listLabels: {} })).toBe(false);
  });

  it('parses the exact layout-apply success envelope and optional bounded counters', () => {
    expect(parseLayoutApplyResponse({ ok: true, applied: 3 })).toEqual({
      ok: true,
      applied: 3,
    });
    const counts = {
      total: 3,
      pageMargins: { success: 4, mismatch: 0, skipped: 0 },
      title: { detected: 1 },
      recipient: { detected: 0 },
      tables: { detected: 0, autofit: 0 },
      leadingSpaces: { matched: 1, success: 1, failed: 0 },
      alignment: { success: 3, propLive: 1, propSnap: 1, propBoth: 0, selProp: 1 },
      lineSpacing: { success: 3, spacingObj: 3, spacingRule: 0, spacingPositional: 0 },
      spacing: { success: 3, readBackZero: 2, readBackNonZero: 1, readBackUnavailable: 0 },
      styleSpacing: { attempted: 2, resolved: 1, accepted: 1 },
      firstLineIndent: { success: 3 },
      font: { success: 2 },
    };
    expect(
      parseLayoutApplyResponse({
        ok: true,
        applied: 3,
        counts,
        summary: '对齐:3/3（live:1,snap:1,sel:1），行距:3/3（obj:3），段距写入:3/3，缩进:3/3，字体:2/3',
      }),
    ).toEqual({ ok: true, applied: 3, counts, summary: '对齐:3/3（live:1,snap:1,sel:1），行距:3/3（obj:3），段距写入:3/3，缩进:3/3，字体:2/3' });
    expect(parseLayoutApplyResponse({ ok: true, applied: 121 })).toEqual({
      ok: true,
      applied: 121,
    });
    expect(parseLayoutApplyResponse({ ok: true, applied: 10001 })).toBeNull();
    for (const tableCount of [21, 10000]) {
      expect(parseLayoutApplyResponse({ ok: true, applied: 3,
        counts: { ...counts, tables: { detected: tableCount, autofit: tableCount } } })).not.toBeNull();
    }
    expect(parseLayoutApplyResponse({ ok: true, applied: 3,
      counts: { ...counts, tables: { detected: 10001, autofit: 10001 } } })).toBeNull();
    expect(
      parseLayoutApplyResponse({
        ok: true,
        applied: 3,
        counts: {
          ...counts,
          alignment: { success: 3, alignObj: 3, alignValue: 0, alignPositional: 0 },
        },
      }),
    ).toBeNull();
    expect(parseLayoutApplyResponse({ ok: true, applied: 1, layout: REPORT.layout })).toBeNull();
    expect(parseLayoutApplyResponse({ ok: true, applied: 1, counts })).toBeNull();
    expect(
      parseLayoutApplyResponse({ ok: true, applied: 3, counts, summary: 'x'.repeat(121) }),
    ).toBeNull();
  });

  it('isBackgroundResponse accepts a valid layout response', () => {
    expect(isBackgroundResponse(REPORT)).toBe(true);
  });

  it('accepts layout-apply separately from layout-read and write outcomes', () => {
    expect(isBackgroundResponse({ ok: true, applied: 3 })).toBe(true);
    expect(isBackgroundResponse({ ok: true, applied: 3, outcome: { ok: true } })).toBe(false);
  });

  it('accepts an optional bounded performance summary and old responses without it', () => {
    const performance = {
      totalMs: 12_345,
      readMs: 1_000,
      writeMs: 2_000,
      settleMs: 3_000,
      settleCalls: 40,
      settleTimeouts: 1,
      stylePasses: 30,
      fallbackPasses: 2,
    };
    expect(parseLayoutApplyResponse({ ok: true, applied: 0, performance })).toEqual({
      ok: true,
      applied: 0,
      performance,
    });
    expect(isBackgroundResponse({ ok: true, applied: 0, performance })).toBe(true);
    // Old responses without the field stay accepted.
    expect(parseLayoutApplyResponse({ ok: true, applied: 3 })).toEqual({
      ok: true,
      applied: 3,
    });
  });

  it('rejects malformed performance summaries (extra keys, types, bounds)', () => {
    const base = {
      totalMs: 1_000,
      readMs: 0,
      writeMs: 0,
      settleMs: 500,
      settleCalls: 3,
      settleTimeouts: 0,
      stylePasses: 2,
      fallbackPasses: 0,
    };
    const apply = (performance: unknown) =>
      parseLayoutApplyResponse({ ok: true, applied: 0, performance });
    expect(apply({ ...base, extra: 1 })).toBeNull();
    expect(apply({ ...base, totalMs: -1 })).toBeNull();
    expect(apply({ ...base, totalMs: 1.5 })).toBeNull();
    expect(apply({ ...base, totalMs: Number.POSITIVE_INFINITY })).toBeNull();
    expect(apply({ ...base, totalMs: Number.NaN })).toBeNull();
    expect(apply({ ...base, totalMs: '1000' })).toBeNull();
    expect(apply({ ...base, totalMs: 3_600_001 })).toBeNull();
    expect(apply({ ...base, settleCalls: 1_000_001 })).toBeNull();
    const missing = { ...base } as Record<string, unknown>;
    delete missing.fallbackPasses;
    expect(apply(missing)).toBeNull();
    expect(apply(null)).toBeNull();
    expect(apply([base])).toBeNull();
    expect(apply({ ...base, totalMs: 3_600_000, settleMs: 3_600_000 })).toEqual({
      ok: true,
      applied: 0,
      performance: { ...base, totalMs: 3_600_000, settleMs: 3_600_000 },
    });
  });

  it('isBackgroundResponse rejects layout smuggled into other success responses', () => {
    const layout = REPORT.layout;
    expect(isBackgroundResponse({ ok: true, hasKey: false, layout })).toBe(false);
    expect(isBackgroundResponse({ ok: true, text: '答复', layout })).toBe(false);
    expect(isBackgroundResponse({ ok: true, value: { schemaVersion: 1, requestId: 'r', issues: [] }, layout })).toBe(false);
    expect(isBackgroundResponse({ ok: true, outcome: { ok: true, textAfter: 'x' }, layout })).toBe(false);
  });

  it('isBackgroundResponse rejects a layout response carrying extra success keys', () => {
    expect(isBackgroundResponse({ ...REPORT, text: 'junk' })).toBe(false);
    expect(isBackgroundResponse({ ...REPORT, hasKey: true })).toBe(false);
  });

  it('isBackgroundResponse accepts a layout-read failure code', () => {
    expect(isBackgroundResponse({ ok: false, error: 'target-ambiguous' })).toBe(true);
    expect(isBackgroundResponse({ ok: false, error: 'inject-failed' })).toBe(true);
    expect(isBackgroundResponse({ ok: false, error: 'api-unsupported' })).toBe(true);
  });
});

describe('numbering response envelopes (2.1.59)', () => {
  it('accepts only exact, bounded numbering results', async () => {
    const { isBackgroundResponse } = await import('../../src/review/messages');
    const { parseNumberingConvertOutcome, parseNumberingReadOutcome } = await import('../../src/review/numbering-messages');
    expect(isBackgroundResponse({ ok: true, numberingRead: { ok: true, paragraphs: [{ line: 2, level: 0, label: '一、', pattern: '%1、' }] } })).toBe(true);
    expect(isBackgroundResponse({ ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: '' }, { line: 3, label: '二、' }] } })).toBe(true);
    expect(isBackgroundResponse({ ok: true, numberingConvert: { ok: false, errorCode: 'numbering-unsupported', reason: 'follow' } })).toBe(true);
    // 2026-11-11: optional ascending table lines, strictly bounded.
    expect(parseNumberingReadOutcome({ ok: true, paragraphs: [], tableLines: [2, 3, 9] })).toEqual({ ok: true, paragraphs: [], tableLines: [2, 3, 9] });
    expect(isBackgroundResponse({ ok: true, numberingRead: { ok: true, paragraphs: [], tableLines: [] } })).toBe(true);
    for (const bad of [
      { ok: true, paragraphs: [], tableLines: [3, 2] },
      { ok: true, paragraphs: [], tableLines: [0] },
      { ok: true, paragraphs: [], tableLines: [1.5] },
      { ok: true, paragraphs: [], tableLines: '2' },
      { ok: true, paragraphs: [], tableLines: [1], extra: true },
    ]) expect(parseNumberingReadOutcome(bad)).toBeNull();
    for (const bad of [
      { ok: true, paragraphs: [{ line: 2, level: 0, label: '一、', listId: 7 }] },
      { ok: true, paragraphs: [{ line: 2, level: 0, label: '一、' }, { line: 2, level: 0, label: '二、' }] },
      { ok: true, paragraphs: [{ line: 2, level: 9, label: '一、' }] },
      { ok: true, paragraphs: [{ line: 2, level: 0, label: '一\n' }] },
      { ok: false, errorCode: 'something-else' },
    ]) expect(parseNumberingReadOutcome(bad)).toBeNull();
    for (const bad of [
      { ok: true, converted: [] },
      { ok: true, converted: [{ line: 3, label: '二、' }, { line: 1, label: '一、' }] },
      { ok: true, converted: [{ line: 1, label: '\t' }] },
      { ok: false, errorCode: 'numbering-unsupported', reason: 'unknown-reason' },
      { ok: false, errorCode: 'numbering-unsupported' },
      { ok: false, errorCode: 'verify-failed', stage: 'x' },
    ]) expect(parseNumberingConvertOutcome(bad)).toBeNull();
    // A numbering envelope cannot double as a write outcome.
    expect(isBackgroundResponse({ ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: '一、' }] }, outcome: { ok: true, textAfter: '' } })).toBe(false);
  });
});
