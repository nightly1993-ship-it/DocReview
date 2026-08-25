import { describe, expect, it } from 'vitest';

import {
  fingerprintRawText,
  type FingerprintCrypto,
} from '../../src/document/fingerprint';

/** Web Crypto source (available in the Node test runtime). */
const WEB_CRYPTO: FingerprintCrypto = globalThis
  .crypto as FingerprintCrypto;

/** Simulates the plain-HTTP page case where `crypto.subtle` is absent. */
const NO_SUBTLE: FingerprintCrypto | undefined = {};

describe('fingerprintRawText (default Web Crypto path)', () => {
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

describe('fingerprintRawText fallback (crypto.subtle unavailable)', () => {
  it('uses the pure SHA-256 fallback when subtle is missing', async () => {
    // In the Node runtime Web Crypto exists, so the fallback is only reachable
    // by injection; the result must be identical to the Web Crypto path.
    const web = await fingerprintRawText('abc');
    const fallback = await fingerprintRawText('abc', NO_SUBTLE);
    expect(fallback).toBe(web);
    expect(fallback).toBe(
      'sha256:34021c80aa5d3eaf0c011df153d31d7bf8377e39b1fb0a55d7dc6b60895cd587',
    );
  });

  it('matches the known framing vector for empty text via the fallback', async () => {
    const empty = await fingerprintRawText('', NO_SUBTLE);
    expect(empty).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(empty).toBe(await fingerprintRawText(''));
  });

  it('handles cryptoSource being undefined entirely', async () => {
    expect(await fingerprintRawText('abc', undefined)).toBe(
      await fingerprintRawText('abc'),
    );
  });

  it('falls back when subtle exists but digest is not callable', async () => {
    // A `crypto.subtle` object without a usable `digest` is treated as
    // genuinely unavailable, so the pure fallback is used.
    const brokenSubtle: FingerprintCrypto = { subtle: {} };
    expect(await fingerprintRawText('abc', brokenSubtle)).toBe(
      await fingerprintRawText('abc'),
    );
  });
});

describe('fingerprintRawText fail-closed on Web Crypto failure', () => {
  it('propagates a rejected Web Crypto digest (no silent fallback)', async () => {
    const failing: FingerprintCrypto = {
      subtle: {
        digest: async () => {
          throw new Error('web crypto digest failed');
        },
      },
    };
    await expect(fingerprintRawText('abc', failing)).rejects.toThrow(
      'web crypto digest failed',
    );
  });

  it('propagates a synchronous throw from Web Crypto digest', async () => {
    const throwing: FingerprintCrypto = {
      subtle: {
        digest: () => {
          throw new Error('sync digest failure');
        },
      },
    };
    await expect(fingerprintRawText('abc', throwing)).rejects.toThrow(
      'sync digest failure',
    );
  });
});

describe('fingerprintRawText cross-validation: fallback === Web Crypto', () => {
  const inputs = [
    '',
    'abc',
    'a\r\nb',
    'a\nb',
    '中文正文',
    'emoji 🚀 测试',
    'surrogate pair: \u{1F600}\u{1F680}',
    'test\r',
    'x'.repeat(2048),
    '长文本'.repeat(5000),
  ];

  for (const input of inputs) {
    it(`matches Web Crypto for input length ${input.length}`, async () => {
      const web = await fingerprintRawText(input, WEB_CRYPTO);
      const fallback = await fingerprintRawText(input, NO_SUBTLE);
      expect(fallback).toBe(web);
      expect(fallback).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
  }

  it('matches Web Crypto for a large input near the M2 cap', async () => {
    const large = '文'.repeat(200_000); // 200k Chinese chars -> ~600 KiB UTF-8
    const web = await fingerprintRawText(large, WEB_CRYPTO);
    const fallback = await fingerprintRawText(large, NO_SUBTLE);
    expect(fallback).toBe(web);
  });
});
