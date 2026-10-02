import { describe, expect, it } from 'vitest';

import {
  MAX_BODY_BYTES,
  MAX_TEXT_UTF16,
} from '../../experiments/local-gateway/constants.mjs';
import {
  isTokenValid,
  parseReviewBody,
} from '../../experiments/local-gateway/validate.mjs';

const TOKEN = 'a-secret-token-'.padEnd(32, 'x');

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function validBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    requestId: 'req-1',
    text: '测试正文',
    profile: 'official-v1',
    locale: 'zh-CN',
    ...overrides,
  });
}

describe('gateway isTokenValid', () => {
  it('accepts the correct Bearer token', () => {
    expect(isTokenValid(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
  });

  it('rejects missing, malformed, and wrong tokens', () => {
    expect(isTokenValid(undefined, TOKEN)).toBe(false);
    expect(isTokenValid(null, TOKEN)).toBe(false);
    expect(isTokenValid('', TOKEN)).toBe(false);
    expect(isTokenValid(TOKEN, TOKEN)).toBe(false); // no Bearer prefix
    expect(isTokenValid(`Bearer wrong-token-${'x'.repeat(20)}`, TOKEN)).toBe(false);
    expect(isTokenValid(`Bearer `, TOKEN)).toBe(false);
    expect(isTokenValid(`Bearer ${TOKEN}`, '')).toBe(false);
    expect(isTokenValid(`Bearer ${TOKEN.slice(0, -1)}`, TOKEN)).toBe(false);
  });
});

describe('gateway parseReviewBody', () => {
  it('parses a valid four-field payload', () => {
    const result = parseReviewBody(bytes(validBody()));
    expect(result).toEqual({
      ok: true,
      value: { requestId: 'req-1', text: '测试正文', profile: 'official-v1', locale: 'zh-CN' },
    });
  });

  it('rejects an oversized body', () => {
    const big = new Uint8Array(MAX_BODY_BYTES + 1);
    expect(parseReviewBody(big)).toEqual({ ok: false, code: 'body-too-large' });
  });

  it('rejects empty and over-cap text as text-too-long', () => {
    expect(parseReviewBody(bytes(validBody({ text: '' })))).toEqual({
      ok: false,
      code: 'text-too-long',
    });
    expect(
      parseReviewBody(bytes(validBody({ text: 'a'.repeat(MAX_TEXT_UTF16 + 1) }))),
    ).toEqual({
      ok: false,
      code: 'text-too-long',
    });
  });

  it('rejects CR text', () => {
    expect(parseReviewBody(bytes(validBody({ text: 'a\r\nb' })))).toEqual({
      ok: false,
      code: 'text-contains-cr',
    });
  });

  it('rejects invalid requestId, profile, and locale', () => {
    expect(parseReviewBody(bytes(validBody({ requestId: 'bad id!' })))).toEqual({
      ok: false,
      code: 'request-id-invalid',
    });
    expect(parseReviewBody(bytes(validBody({ profile: 'other' })))).toEqual({
      ok: false,
      code: 'profile-unsupported',
    });
    expect(parseReviewBody(bytes(validBody({ locale: 'en-US' })))).toEqual({
      ok: false,
      code: 'locale-invalid',
    });
  });

  it('rejects malformed JSON, non-object roots, and wrong types', () => {
    expect(parseReviewBody(bytes('not json'))).toEqual({ ok: false, code: 'payload-invalid' });
    expect(parseReviewBody(bytes('[]'))).toEqual({ ok: false, code: 'payload-invalid' });
    expect(parseReviewBody(bytes('42'))).toEqual({ ok: false, code: 'payload-invalid' });
    expect(parseReviewBody(bytes(JSON.stringify({ ...JSON.parse(validBody()), text: 42 })))).toEqual(
      { ok: false, code: 'payload-invalid' },
    );
  });

  it('rejects extra keys', () => {
    expect(
      parseReviewBody(bytes(validBody({ fingerprint: 'sha256:abc' }))),
    ).toEqual({ ok: false, code: 'payload-invalid' });
  });

  it('never returns local identifiers in the parsed value', () => {
    const result = parseReviewBody(
      bytes(validBody({ documentSessionId: 'session-1', oaUrl: 'http://x' })),
    );
    expect(result).toEqual({ ok: false, code: 'payload-invalid' });
  });
});
