/**
 * Bounded in-memory reader for the parts of a saved OA .docx that the AI
 * review's numbering fallback needs (document, numbering and styles XML).
 * Nothing leaves page memory. 2.1.60: the format check no longer reads the
 * saved file, so only this archive reader remains of the saved-file parser.
 */

const MAX_ARCHIVE_BYTES = 2_000_000;
const MAX_MARKUP_CHARACTERS = 1_000_000;
const MAX_ENTRIES = 400;

export type DocxParseError =
  | 'not-docx'
  | 'too-large'
  | 'archive-invalid'
  | 'unsupported-compression'
  | 'decompression-failed'
  | 'document-missing'
  | 'xml-too-large'
  | 'xml-invalid';

interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressed: Uint8Array;
  uncompressedSize: number;
}

function readUint16(bytes: Uint8Array, offset: number): number | undefined {
  if (offset < 0 || offset + 2 > bytes.length) return undefined;
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32(bytes: Uint8Array, offset: number): number | undefined {
  if (offset < 0 || offset + 4 > bytes.length) return undefined;
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>> 0
  );
}

function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  try {
    const stream = new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(
      new DecompressionStream('deflate-raw'),
    );
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      total += chunk.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(chunk);
    }
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  } catch {
    return undefined;
  }
}

function readLocalEntries(
  archive: Uint8Array,
): { entries: ZipEntry[]; document?: ZipEntry } | { error: DocxParseError } {
  if (
    archive.length > MAX_ARCHIVE_BYTES ||
    archive.length < 4 ||
    archive[0] !== 0x50 ||
    archive[1] !== 0x4b
  ) {
    return { error: archive.length > MAX_ARCHIVE_BYTES ? 'too-large' : 'archive-invalid' };
  }
  const entries: ZipEntry[] = [];
  let offset = 0;
  let document: ZipEntry | undefined;
  while (offset + 30 <= archive.length && entries.length < MAX_ENTRIES) {
    const signature = readUint32(archive, offset);
    if (signature !== 0x04034b50) break;
    const flags = readUint16(archive, offset + 6);
    const method = readUint16(archive, offset + 8);
    const compressedSize = readUint32(archive, offset + 18);
    const uncompressedSize = readUint32(archive, offset + 22);
    const nameLength = readUint16(archive, offset + 26);
    const extraLength = readUint16(archive, offset + 28);
    if (
      flags === undefined ||
      method === undefined ||
      compressedSize === undefined ||
      uncompressedSize === undefined ||
      nameLength === undefined ||
      extraLength === undefined ||
      compressedSize > MAX_ARCHIVE_BYTES ||
      uncompressedSize > MAX_ARCHIVE_BYTES
    ) {
      return { error: 'archive-invalid' };
    }
    const nameStart = offset + 30;
    const dataOffset = nameStart + nameLength + extraLength;
    if (
      dataOffset < nameStart ||
      dataOffset > archive.length ||
      compressedSize > archive.length - dataOffset
    ) {
      return { error: 'archive-invalid' };
    }
    const name = decodeUtf8(archive.slice(nameStart, nameStart + nameLength));
    if (name === undefined) return { error: 'archive-invalid' };
    // A data descriptor means the local sizes are not trustworthy. The
    // deliberately small reader does not walk the central directory.
    if ((flags & 0x08) !== 0 || (flags & 0x01) !== 0) {
      return { error: 'archive-invalid' };
    }
    const entry: ZipEntry = {
      name,
      method,
      flags,
      compressed: archive.subarray(dataOffset, dataOffset + compressedSize),
      uncompressedSize,
    };
    entries.push(entry);
    if (name === 'word/document.xml') document = entry;
    offset = dataOffset + compressedSize;
  }
  if (
    entries.length >= MAX_ENTRIES &&
    readUint32(archive, offset) === 0x04034b50
  ) {
    return { error: 'archive-invalid' };
  }
  if (document === undefined) return { entries, document: undefined };
  return { entries, document };
}

/** Reuse the bounded archive reader; bytes and markup remain page memory only. */
export async function readDocxNumberingParts(bytes: Uint8Array): Promise<
  { document: string; numbering?: string; styles?: string } | { error: DocxParseError }
> {
  const archive = readLocalEntries(bytes);
  if ('error' in archive) return archive;
  return readNumberingArchive(archive);
}

async function readNumberingArchive(
  archive: { entries: ZipEntry[] },
): Promise<{ document: string; numbering?: string; styles?: string } | { error: DocxParseError }> {
  const result: { document?: string; numbering?: string; styles?: string } = {};
  const names = new Map([
    ['word/document.xml', 'document'], ['word/numbering.xml', 'numbering'],
    ['word/styles.xml', 'styles'],
  ] as const);
  let total = 0;
  for (const entry of archive.entries) {
    const key = names.get(entry.name as 'word/document.xml');
    if (key === undefined) continue;
    if (result[key] !== undefined) return { error: 'archive-invalid' };
    if (entry.method !== 0 && entry.method !== 8) return { error: 'unsupported-compression' };
    const decoded = entry.method === 0 ? entry.compressed : await inflateRaw(entry.compressed);
    if (decoded === undefined) return { error: 'decompression-failed' };
    if (decoded.byteLength !== entry.uncompressedSize) return { error: 'archive-invalid' };
    const xml = decodeUtf8(decoded);
    if (xml === undefined) return { error: 'xml-invalid' };
    total += xml.length;
    if (total > MAX_MARKUP_CHARACTERS) return { error: 'xml-too-large' };
    result[key] = xml;
  }
  if (result.document === undefined) return { error: 'document-missing' };
  return { ...result, document: result.document };
}
