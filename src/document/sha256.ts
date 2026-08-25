/**
 * Pure TypeScript SHA-256 (FIPS 180-4) used only as the local fingerprint
 * fallback when Web Crypto `crypto.subtle` is unavailable (e.g. plain-HTTP
 * pages report `isSecureContext === false` and expose no `subtle`).
 *
 * This module is dependency-free and side-effect-free: it performs no I/O, no
 * network, no storage, no logging, and no dynamic code evaluation. It operates
 * on a `Uint8Array` and returns the 32-byte digest. It is not a security
 * primitive for authorization; it only computes the same fingerprint framing
 * as the Web Crypto path so the local fingerprint is stable across
 * environments.
 *
 * Allocation is bounded: the only allocations are the 64-byte schedule `W`
 * (reused for every block), the ≤128-byte final padded block, and the 32-byte
 * digest. The caller's message is read block-by-block and is never copied in
 * full, which keeps the working set small for the M2 cap of 500,000 UTF-16
 * code units (≤ ~2 MiB of UTF-8).
 */

/** Round constants (first 32 bits of the fractional parts of cube roots of the first 64 primes). */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Initial hash value H0 (first 32 bits of the fractional parts of square roots of the first 8 primes). */
const INITIAL_H = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

/**
 * Compresses one 64-byte big-endian block into `hash`. `schedule` is the
 * caller-owned 64-word working array, reused across blocks to avoid
 * per-block allocation. `view` must expose the block starting at `offset`.
 */
function compressBlock(
  hash: Uint32Array,
  schedule: Uint32Array,
  view: DataView,
  offset: number,
): void {
  for (let i = 0; i < 16; i += 1) {
    schedule[i] = view.getUint32(offset + i * 4, false);
  }
  for (let i = 16; i < 64; i += 1) {
    const s0 =
      rotr(schedule[i - 15]!, 7) ^
      rotr(schedule[i - 15]!, 18) ^
      (schedule[i - 15]! >>> 3);
    const s1 =
      rotr(schedule[i - 2]!, 17) ^
      rotr(schedule[i - 2]!, 19) ^
      (schedule[i - 2]! >>> 10);
    schedule[i] = (schedule[i - 16]! + s0 + schedule[i - 7]! + s1) >>> 0;
  }

  let a = hash[0]!;
  let b = hash[1]!;
  let c = hash[2]!;
  let d = hash[3]!;
  let e = hash[4]!;
  let f = hash[5]!;
  let g = hash[6]!;
  let h = hash[7]!;

  for (let i = 0; i < 64; i += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + s1 + ch + K[i]! + schedule[i]!) >>> 0;
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (s0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  hash[0] = (hash[0]! + a) >>> 0;
  hash[1] = (hash[1]! + b) >>> 0;
  hash[2] = (hash[2]! + c) >>> 0;
  hash[3] = (hash[3]! + d) >>> 0;
  hash[4] = (hash[4]! + e) >>> 0;
  hash[5] = (hash[5]! + f) >>> 0;
  hash[6] = (hash[6]! + g) >>> 0;
  hash[7] = (hash[7]! + h) >>> 0;
}

/**
 * Returns the SHA-256 digest of `message` as a new 32-byte `Uint8Array`.
 * Correct for inputs whose bit length fits in the standard 64-bit length
 * field; the M2 cap (≤ ~2 MiB) is far below that bound.
 */
export function sha256(message: Uint8Array): Uint8Array {
  const hash = new Uint32Array(INITIAL_H);
  const schedule = new Uint32Array(64);
  const messageView = new DataView(
    message.buffer,
    message.byteOffset,
    message.byteLength,
  );

  const fullBlocks = Math.floor(message.byteLength / 64);
  for (let block = 0; block < fullBlocks; block += 1) {
    compressBlock(hash, schedule, messageView, block * 64);
  }

  // Final (possibly two) padded block(s): 0x80 pad, zeros, 64-bit big-endian
  // bit length.
  const remaining = message.byteLength - fullBlocks * 64;
  const finalSize = remaining < 56 ? 64 : 128;
  const finalBlock = new Uint8Array(finalSize);
  finalBlock.set(message.subarray(fullBlocks * 64), 0);
  finalBlock[remaining] = 0x80;

  const totalBits = message.byteLength * 8;
  const bitLengthLo = totalBits >>> 0;
  const bitLengthHi = Math.floor(totalBits / 0x100000000);
  const finalView = new DataView(finalBlock.buffer);

  if (finalSize === 128) {
    // The padded message spans two blocks: the first is the message tail plus
    // the 0x80 pad (bytes 0..63), the second is the zero padding plus the
    // 64-bit length (bytes 64..127).
    compressBlock(hash, schedule, finalView, 0);
    finalBlock.fill(0);
  }

  finalView.setUint32(finalSize - 8, bitLengthHi, false);
  finalView.setUint32(finalSize - 4, bitLengthLo, false);
  // The final block starts at 64 when the padded message spans two blocks,
  // otherwise at 0.
  compressBlock(hash, schedule, finalView, finalSize === 128 ? 64 : 0);

  const digest = new Uint8Array(32);
  const digestView = new DataView(digest.buffer);
  for (let i = 0; i < 8; i += 1) {
    digestView.setUint32(i * 4, hash[i]!, false);
  }
  return digest;
}
