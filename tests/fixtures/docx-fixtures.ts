import { deflateRawSync } from 'node:zlib';

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

/** Builds local ZIP headers only; the parser intentionally ignores CRC/central data. */
export function buildDocxZip(
  files: readonly { name: string; content: string; method?: 0 | 8 }[],
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  for (const file of files) {
    const name = encoder.encode(file.name);
    const plain = encoder.encode(file.content);
    const method = file.method ?? 0;
    const compressed = method === 8 ? new Uint8Array(deflateRawSync(plain)) : plain;
    const local = new Uint8Array(30 + name.length + compressed.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, method, true);
    view.setUint32(18, compressed.length, true);
    view.setUint32(22, plain.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(compressed, 30 + name.length);
    localParts.push(local);
  }
  return concatBytes(...localParts);
}
