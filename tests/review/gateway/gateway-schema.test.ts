import { describe, expect, it } from 'vitest';

import { validateGatewayResponse } from '../../../src/review/gateway/gateway-schema';

const validIssue = {
  ruleId: 'grammar.comma',
  originalText: 'a, and',
  suggestedText: 'a and',
  explanation: 'The comma is redundant.',
};

function validResponse(issues: unknown[] = [validIssue]): Record<string, unknown> {
  return { schemaVersion: 1, requestId: 'req-1', issues };
}

describe('validateGatewayResponse', () => {
  it('accepts a valid non-empty response', () => {
    const result = validateGatewayResponse(validResponse());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 1,
        requestId: 'req-1',
        issues: [validIssue],
      });
    }
  });

  it('accepts a valid empty issue list', () => {
    const result = validateGatewayResponse(validResponse([]));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.issues).toEqual([]);
    }
  });

  it('rejects a missing key', () => {
    const response = validResponse();
    delete response.requestId;
    const result = validateGatewayResponse(response);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response.requestId',
        code: 'missing-key',
      });
    }
  });

  it('rejects extra keys including model offsets and basis', () => {
    const withExtra = {
      ...validResponse(),
      offset: 12,
      start: 0,
      end: 5,
      range: { start: 0, end: 5 },
      basis: 'GB/T 15834',
      citation: 'src',
      documentSessionId: 'session-1',
    };
    const result = validateGatewayResponse(withExtra);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'unknown-key')).toBe(true);
    }
  });

  it('rejects a wrong schema version', () => {
    expect(validateGatewayResponse(validResponse()).ok).toBe(true);
    expect(validateGatewayResponse({ ...validResponse(), schemaVersion: 2 }).ok).toBe(false);
    expect(validateGatewayResponse({ ...validResponse(), schemaVersion: '1' }).ok).toBe(false);
    expect(validateGatewayResponse({ ...validResponse(), schemaVersion: true }).ok).toBe(false);
  });

  it('rejects wrong types', () => {
    const response = validResponse();
    const broken = { ...response, requestId: 123 };
    const result = validateGatewayResponse(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response.requestId',
        code: 'wrong-type',
      });
    }
  });

  it('rejects a non-array issues field', () => {
    const result = validateGatewayResponse({ ...validResponse(), issues: 'nope' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response.issues',
        code: 'wrong-type',
      });
    }
  });

  it('rejects objects with inherited contract properties via a non-plain prototype', () => {
    // requestId exists only on the prototype: the object is not a plain
    // object, so it is rejected rather than silently accepting inheritance.
    const inherited = Object.create({ requestId: 'req-1' });
    inherited.schemaVersion = 1;
    inherited.issues = [];
    const result = validateGatewayResponse(inherited);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response',
        code: 'not-object',
      });
    }
  });

  it('rejects accessor properties', () => {
    const response = validResponse();
    Object.defineProperty(response, 'requestId', {
      get: () => 'req-1',
      enumerable: true,
      configurable: true,
    });
    const result = validateGatewayResponse(response);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response.requestId',
        code: 'accessor-property',
      });
    }
  });

  it('rejects symbol properties', () => {
    const response = validResponse();
    Object.defineProperty(response, Symbol('hidden'), {
      value: 'secret',
      enumerable: true,
      writable: true,
      configurable: true,
    });
    const result = validateGatewayResponse(response);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'symbol-key')).toBe(true);
    }
  });

  it('rejects sparse issue arrays', () => {
    const sparse = new Array(2);
    sparse[0] = validIssue;
    sparse[1] = validIssue;
    delete sparse[1];
    const result = validateGatewayResponse({ ...validResponse(), issues: sparse });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'sparse-array')).toBe(true);
    }
  });

  it('rejects a top-level object with a non-plain prototype', () => {
    const response = validResponse();
    const weird = Object.assign(Object.create({ inherited: 'x' }), response);
    const result = validateGatewayResponse(weird);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'not-object')).toBe(true);
    }
  });
});

describe('strict unknown-input safety (no getter execution)', () => {
  it('never invokes accessor getters on the response object', () => {
    let invoked = 0;
    const response = validResponse();
    Object.defineProperty(response, 'requestId', {
      get: () => {
        invoked += 1;
        return 'req-1';
      },
      enumerable: true,
      configurable: true,
    });
    const result = validateGatewayResponse(response);
    expect(result.ok).toBe(false);
    expect(invoked).toBe(0);
  });

  it('rejects without invoking a throwing getter on the response object', () => {
    const response = validResponse();
    Object.defineProperty(response, 'schemaVersion', {
      get: () => {
        throw new Error('untrusted getter ran');
      },
      enumerable: true,
      configurable: true,
    });
    expect(() => validateGatewayResponse(response)).not.toThrow();
    expect(validateGatewayResponse(response).ok).toBe(false);
  });

  it('never invokes accessor getters on an issue object', () => {
    let invoked = 0;
    const issue = { ...validIssue };
    Object.defineProperty(issue, 'ruleId', {
      get: () => {
        invoked += 1;
        return 'grammar.comma';
      },
      enumerable: true,
      configurable: true,
    });
    const result = validateGatewayResponse(validResponse([issue]));
    expect(result.ok).toBe(false);
    expect(invoked).toBe(0);
  });

  it('rejects without invoking a throwing getter on an issue object', () => {
    const issue = { ...validIssue };
    Object.defineProperty(issue, 'suggestedText', {
      get: () => {
        throw new Error('untrusted issue getter ran');
      },
      enumerable: true,
      configurable: true,
    });
    expect(() => validateGatewayResponse(validResponse([issue]))).not.toThrow();
    expect(validateGatewayResponse(validResponse([issue])).ok).toBe(false);
  });

  it('rejects an issue array with an inherited index on Array.prototype', () => {
    const sparse = new Array(1);
    Object.defineProperty(Array.prototype, '0', {
      value: validIssue,
      writable: true,
      configurable: true,
    });
    try {
      const result = validateGatewayResponse(validResponse(sparse));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.some((e) => e.code === 'sparse-array')).toBe(true);
      }
    } finally {
      delete (Array.prototype as { 0?: unknown })['0'];
    }
  });

  it('rejects an issue array with an accessor index without invoking it', () => {
    let invoked = 0;
    const array = [validIssue];
    Object.defineProperty(array, '1', {
      get: () => {
        invoked += 1;
        return validIssue;
      },
      enumerable: true,
      configurable: true,
    });
    const result = validateGatewayResponse(validResponse(array));
    expect(result.ok).toBe(false);
    expect(invoked).toBe(0);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'accessor-property')).toBe(
        true,
      );
    }
  });

  it('rejects an issue array with a symbol property', () => {
    const array = [validIssue];
    Object.defineProperty(array, Symbol('hidden'), {
      value: 'secret',
      enumerable: true,
    });
    const result = validateGatewayResponse(validResponse(array));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'symbol-key')).toBe(true);
    }
  });

  it('rejects an issue array with an extra non-index property', () => {
    const array = [validIssue];
    Object.defineProperty(array, 'count', {
      value: 1,
      enumerable: true,
    });
    const result = validateGatewayResponse(validResponse(array));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'unknown-key')).toBe(true);
    }
  });
});

describe('string limits', () => {
  it('accepts boundary requestId length 64 and rejects 65', () => {
    const ok = 'a'.repeat(64);
    const tooLong = 'a'.repeat(65);
    expect(validateGatewayResponse({ ...validResponse(), requestId: ok }).ok).toBe(true);
    expect(validateGatewayResponse({ ...validResponse(), requestId: tooLong }).ok).toBe(false);
  });

  it('accepts boundary ruleId length 64 and rejects 65', () => {
    const ok = 'a'.repeat(64);
    const tooLong = 'a'.repeat(65);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, ruleId: ok }])).ok,
    ).toBe(true);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, ruleId: tooLong }])).ok,
    ).toBe(false);
  });

  it('accepts boundary originalText length 2048 and rejects 2049', () => {
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, originalText: 'a'.repeat(2048) }]),
      ).ok,
    ).toBe(true);
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, originalText: 'a'.repeat(2049) }]),
      ).ok,
    ).toBe(false);
  });

  it('accepts empty and boundary-length suggestedText and rejects 2049', () => {
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, suggestedText: '' }]),
      ).ok,
    ).toBe(true);
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, suggestedText: 'a'.repeat(2048) }]),
      ).ok,
    ).toBe(true);
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, suggestedText: 'a'.repeat(2049) }]),
      ).ok,
    ).toBe(false);
  });

  it('accepts boundary explanation length 4096 and rejects 4097', () => {
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, explanation: 'a'.repeat(4096) }]),
      ).ok,
    ).toBe(true);
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, explanation: 'a'.repeat(4097) }]),
      ).ok,
    ).toBe(false);
  });

  it('rejects too-short strings', () => {
    expect(validateGatewayResponse({ ...validResponse(), requestId: '' }).ok).toBe(false);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, ruleId: '' }])).ok,
    ).toBe(false);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, originalText: '' }])).ok,
    ).toBe(false);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, explanation: '' }])).ok,
    ).toBe(false);
  });

  it('rejects invalid requestId and ruleId formats', () => {
    expect(
      validateGatewayResponse({ ...validResponse(), requestId: 'bad id!' }).ok,
    ).toBe(false);
    expect(
      validateGatewayResponse(validResponse([{ ...validIssue, ruleId: 'Uppercase' }])).ok,
    ).toBe(false);
  });

  it('rejects CR characters in Gateway text fields', () => {
    expect(
      validateGatewayResponse(
        validResponse([{ ...validIssue, originalText: 'a\r\nb' }]),
      ).ok,
    ).toBe(false);
  });

  it('accepts exactly 100 issues', () => {
    const issues = Array.from({ length: 100 }, () => validIssue);
    const result = validateGatewayResponse(validResponse(issues));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.issues).toHaveLength(100);
    }
  });

  it('rejects more than 100 issues', () => {
    const issues = Array.from({ length: 101 }, () => validIssue);
    const result = validateGatewayResponse(validResponse(issues));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: '$.response.issues',
        code: 'too-many-issues',
      });
    }
  });

  it('caps validation errors at 32', () => {
    const issues = Array.from({ length: 100 }, () => ({ ...validIssue, explanation: 'a'.repeat(5000) }));
    const result = validateGatewayResponse(validResponse(issues));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeLessThanOrEqual(32);
    }
  });
});

describe('error privacy', () => {
  it('never includes raw model text in validation errors', () => {
    const secret = 'TOP-SECRET-CONTENT';
    // Force a schema failure (wrong version) while the secret stays only in
    // the model-provided text; the structured errors must not carry it.
    const failing = validateGatewayResponse({
      ...validResponse([{ ...validIssue, originalText: secret }]),
      schemaVersion: 0,
    });
    expect(failing.ok).toBe(false);
    expect(JSON.stringify(failing)).not.toContain(secret);
  });

  it('errors contain only path and code fields', () => {
    const result = validateGatewayResponse({ schemaVersion: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      for (const error of result.errors) {
        expect(Object.keys(error).sort()).toEqual(['code', 'path']);
      }
    }
  });
});
