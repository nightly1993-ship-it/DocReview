/**
 * Local source fingerprint computed with Web Crypto SHA-256.
 * The hash covers version-framed RAW snapshot text, never Gateway text, so a
 * line-ending representation change makes the fingerprint change (stale).
 * The fingerprint never leaves the extension and never appears in Gateway
 * requests, fake request records, errors, or logs.
 */

const FINGERPRINT_PREFIX = 'sha256:';
const FRAMING_PREFIX = 'docreview.raw.v1\0';

/**
 * Returns `sha256:` plus 64 lowercase hexadecimal digits, or throws if Web
 * Crypto SHA-256 is unavailable.
 */
export async function fingerprintRawText(rawText: string): Promise<string> {
  const data = new TextEncoder().encode(`${FRAMING_PREFIX}${rawText}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return `${FINGERPRINT_PREFIX}${hex}`;
}
