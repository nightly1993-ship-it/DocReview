import { describe, expect, it } from 'vitest';

import { fingerprintRawText } from '../../src/document/fingerprint';

describe('fingerprintRawText', () => {
  it('is deterministic for identical raw text', async () => {
    expect(await fingerprintRawText('abc')).toBe(await fingerprintRawText('abc'));
  });

  it('is content-sensitive', async () => {
    expect(await fingerprintRawText('abc')).not.toBe(await fingerprintRawText('abd'));
  });

  it('distinguishes raw CRLF from raw LF representation', async () => {
    expect(await fingerprintRawText('a\r\nb')).not.toBe(
      await fingerprintRawText('a\nb'),
    );
  });

  it('returns the sha256: prefix plus 64 lowercase hex digits', async () => {
    expect(await fingerprintRawText('anything')).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('hashes raw snapshot text rather than normalized text', async () => {
    // Different raw representations of the same normalized text differ.
    expect(await fingerprintRawText('a\r\nb')).not.toBe(
      await fingerprintRawText('a\nb'),
    );
  });

  it('matches the independent known-answer vector for the v1 framing', async () => {
    // Contract framing: sha256("docreview.raw.v1\0" + rawText). Independently
    // computed SHA-256 of the UTF-8 bytes "docreview.raw.v1\0abc".
    expect(await fingerprintRawText('abc')).toBe(
      'sha256:34021c80aa5d3eaf0c011df153d31d7bf8377e39b1fb0a55d7dc6b60895cd587',
    );
  });
});
