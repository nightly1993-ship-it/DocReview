import { describe, expect, it } from 'vitest';

import { sha256 } from '../../src/document/sha256';

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

function fromUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** NIST / FIPS 180-4 example 2: SHA-256 of "abc". */
const ABC_DIGEST = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
/** NIST / FIPS 180-4 example 3 (two-block boundary crossing). */
const TWO_BLOCK_DIGEST =
  '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1';
/** NIST / FIPS 180-4 example: one million "a" characters. */
const MILLION_A_DIGEST =
  'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';

describe('sha256 (pure fallback) known vectors', () => {
  it('hashes the empty message', () => {
    expect(toHex(sha256(new Uint8Array(0)))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes "abc" (single block)', () => {
    expect(toHex(sha256(fromUtf8('abc')))).toBe(ABC_DIGEST);
  });

  it('hashes the standard two-block vector', () => {
    expect(toHex(sha256(fromUtf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      TWO_BLOCK_DIGEST,
    );
  });

  it('hashes one million "a" characters (large input)', () => {
    const million = new Uint8Array(1_000_000);
    million.fill(0x61); // 'a'
    expect(toHex(sha256(million))).toBe(MILLION_A_DIGEST);
  });

  it('handles the 55-byte and 56-byte padding boundary', () => {
    // 55 bytes -> single final block; 56 bytes -> two final blocks.
    const fiftyFive = new Uint8Array(55);
    const fiftySix = new Uint8Array(56);
    fiftyFive.fill(0x61);
    fiftySix.fill(0x62);
    const hex55 = toHex(sha256(fiftyFive));
    const hex56 = toHex(sha256(fiftySix));
    expect(hex55).toMatch(/^[0-9a-f]{64}$/);
    expect(hex56).toMatch(/^[0-9a-f]{64}$/);
    expect(hex55).not.toBe(hex56);
  });

  it('is deterministic and does not mutate the input', () => {
    const input = fromUtf8('deterministic input');
    const copy = new Uint8Array(input);
    expect(toHex(sha256(input))).toBe(toHex(sha256(copy)));
    expect(Array.from(input)).toEqual(Array.from(copy));
  });

  it('handles a partial 64-byte window (offset into a larger buffer)', () => {
    const padded = new Uint8Array(128);
    padded.set(fromUtf8('message at an offset'), 64);
    const sub = padded.subarray(64, 64 + 'message at an offset'.length);
    expect(toHex(sha256(sub))).toBe(toHex(sha256(fromUtf8('message at an offset'))));
  });
});

describe('sha256 (pure fallback) boundary lengths vs Web Crypto oracle', () => {
  // Web Crypto (crypto.subtle) is available in the Vitest Node runtime and is
  // used here purely as a correctness oracle. No Node `crypto` module is used.
  const webDigest = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => {
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', bytes),
    );
    return toHex(digest);
  };

  /** Concrete ArrayBuffer-backed copy for the Web Crypto oracle argument. */
  function toArrayBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
    const copy = new Uint8Array(bytes.byteLength) as Uint8Array<ArrayBuffer>;
    copy.set(bytes);
    return copy;
  }

  /** Deterministic, length-dependent byte pattern. */
  function patternedBytes(length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      bytes[i] = (i * 7 + length) & 0xff;
    }
    return bytes;
  }

  // Padding boundaries: single-block tail, the 56-byte two-block switch,
  // exact-block tails, and the 120-byte second two-block switch.
  const boundaryLengths = [55, 56, 63, 64, 119, 120, 127, 128];

  for (const length of boundaryLengths) {
    it(`matches Web Crypto for ${length}-byte input`, async () => {
      const bytes = patternedBytes(length);
      expect(toHex(sha256(bytes))).toBe(await webDigest(toArrayBuffer(bytes)));
    });
  }

  it('matches Web Crypto for a >=128-byte subarray with non-zero byteOffset', async () => {
    const length = 192;
    const offset = 32;
    const backing = new Uint8Array(length + offset);
    for (let i = 0; i < length; i += 1) {
      backing[offset + i] = (i * 13 + 5) & 0xff;
    }
    const view = backing.subarray(offset, offset + length);
    // sha256 receives the non-zero-offset view (exercising byteOffset block
    // reads and padding); the Web Crypto oracle hashes a copy of the same
    // bytes (identical content).
    expect(toHex(sha256(view))).toBe(await webDigest(toArrayBuffer(view)));
  });
});
