/**
 * Local source fingerprint computed with SHA-256.
 *
 * The hash covers version-framed RAW snapshot text, never Gateway text, so a
 * line-ending representation change makes the fingerprint change (stale).
 * The fingerprint never leaves the extension and never appears in Gateway
 * requests, fake request records, errors, or logs.
 *
 * SHA-256 source selection (user-approved HTTP compatibility boundary):
 * - Prefer Web Crypto `crypto.subtle.digest('SHA-256', data)`.
 * - Only when `crypto.subtle` (or its `digest` method) is genuinely
 *   unavailable — e.g. plain-HTTP pages where `isSecureContext === false` —
 *   fall back to the dependency-free pure TypeScript implementation in
 *   `./sha256`.
 * - If Web Crypto exists but its `digest` rejects or throws, the error
 *   propagates (fail closed) rather than silently switching to the fallback.
 *
 * Both paths hash the exact same UTF-8 framing
 * `docreview.raw.v1\0${rawText}` and produce `sha256:` plus 64 lowercase
 * hexadecimal digits, so the fingerprint is stable across environments.
 */

import { sha256 } from './sha256';

const FINGERPRINT_PREFIX = 'sha256:';
const FRAMING_PREFIX = 'docreview.raw.v1\0';

/**
 * Minimal Web Crypto digest surface used for the SHA-256 fingerprint. Kept
 * narrow so tests can inject a fake crypto source without mocking globals.
 */
export interface FingerprintCrypto {
  subtle?: {
    /** Absent on plain-HTTP pages; `digest` may also be missing on a stub. */
    digest?(
      algorithm: 'SHA-256',
      data: Uint8Array,
    ): Promise<ArrayBuffer>;
  };
}

function digestToHex(digest: Uint8Array): string {
  let hex = '';
  for (const byte of digest) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Returns `sha256:` plus 64 lowercase hexadecimal digits for the framed raw
 * text. `cryptoSource` is injectable for tests; it defaults to
 * `globalThis.crypto`. When `cryptoSource.subtle.digest` is unavailable the
 * pure SHA-256 fallback is used; when it exists but fails, the error
 * propagates.
 */
export async function fingerprintRawText(
  rawText: string,
  cryptoSource: FingerprintCrypto | undefined = globalThis
    .crypto as FingerprintCrypto | undefined,
): Promise<string> {
  const data = new TextEncoder().encode(`${FRAMING_PREFIX}${rawText}`);
  const subtle = cryptoSource?.subtle;
  if (subtle !== undefined && typeof subtle.digest === 'function') {
    // Web Crypto available: use it; any rejection/throw propagates (fail
    // closed), never a silent fallback.
    const buffer = await subtle.digest('SHA-256', data);
    return `${FINGERPRINT_PREFIX}${digestToHex(new Uint8Array(buffer))}`;
  }
  return `${FINGERPRINT_PREFIX}${digestToHex(sha256(data))}`;
}
