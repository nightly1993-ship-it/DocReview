import { describe, expect, it } from 'vitest';

import {
  isGatewayErrorCode,
  parseGatewayErrorBody,
} from '../../../src/review/gateway/gateway-error';

describe('parseGatewayErrorBody', () => {
  it('parses every known Gateway error code', () => {
    const codes = [
      'request-id-invalid',
      'profile-unsupported',
      'locale-invalid',
      'text-contains-cr',
      'text-too-long',
      'payload-invalid',
      'body-too-large',
      'busy',
      'rate-limited',
      'schema-invalid',
      'upstream-failed',
      'timeout',
      'not-found',
      'internal-error',
      'unauthorized',
    ];
    for (const code of codes) {
      expect(isGatewayErrorCode(code)).toBe(true);
      expect(parseGatewayErrorBody(JSON.stringify({ ok: false, error: { code } }))).toEqual({
        ok: true,
        code,
      });
    }
  });

  it('rejects malformed bodies', () => {
    const bad = [
      'not json',
      '42',
      '[]',
      '{}',
      '{"ok":true}',
      '{"ok":false}',
      '{"ok":false,"error":{}}',
      '{"ok":false,"error":{"code":"unknown-code"}}',
      '{"ok":false,"error":{"code":"timeout"},"extra":1}',
      '{"ok":false,"error":{"code":"timeout","message":"boom"}}',
      '{"ok":false,"error":"timeout"}',
      'null',
    ];
    for (const body of bad) {
      expect(parseGatewayErrorBody(body)).toEqual({ ok: false });
    }
  });

  it('rejects unknown codes as parse failures (fail closed)', () => {
    expect(isGatewayErrorCode('internal-error')).toBe(true);
    expect(isGatewayErrorCode('not-a-code')).toBe(false);
  });
});
