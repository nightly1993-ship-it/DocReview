/**
 * Secure random identifiers for M2 local use (protocol request ids and the
 * local DocumentSession id). Uses Web Crypto when available and fails closed
 * (throws) otherwise. These identifiers never leave the page and never enter
 * any network payload or log.
 */

/**
 * Returns a random id from `crypto.randomUUID` when available, otherwise a
 * 128-bit hex string from `crypto.getRandomValues`. Throws when no secure
 * randomness source exists; there is deliberately no `Math.random` fallback.
 *
 * Both outputs match `[A-Za-z0-9_-]{1,64}`, so the value is a valid protocol
 * request id and a valid local session id.
 */
export function createSecureRandomId(): string {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID();
  }
  if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObject.getRandomValues(bytes);
    return Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  }
  throw new Error('secure random id generation unavailable');
}
