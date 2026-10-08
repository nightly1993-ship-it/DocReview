import {
  LAYOUT_PARAGRAPH_SAFETY_CAP,
  type LayoutValues,
  type ParagraphMetrics,
} from './values';
import { parseNumberingParts } from './docx-numbering-parts';

const MAX_ARCHIVE_BYTES = 2_000_000;
const MAX_MARKUP_CHARACTERS = 1_000_000;
const MAX_ENTRIES = 400;
const MAX_PARAGRAPHS = LAYOUT_PARAGRAPH_SAFETY_CAP;
const PREFIX_LENGTH = 24;

export type DocxIndentUnit = 'character' | 'twip';

/** One bounded paragraph's saved OOXML formatting. */
export interface DocxParagraph extends ParagraphMetrics {
  /** Unit of firstLineIndent; omitted for a missing value. */
  firstLineIndentUnit?: DocxIndentUnit;
  /** True when the paragraph lives inside a w:tbl (table cell). */
  inTable?: boolean;
  /** Direct 段前/段后 in lines (hundredths → lines) when only 行 units exist. */
  spaceBeforeLines?: number;
  spaceAfterLines?: number;
  /** Bounded origin label when spacing came from style/doc defaults, not direct. */
  spaceBeforeSource?: string;
  spaceAfterSource?: string;
}

export type DocxParseError =
  | 'not-docx'
  | 'too-large'
  | 'archive-invalid'
  | 'unsupported-compression'
  | 'decompression-failed'
  | 'document-missing'
  | 'xml-too-large'
  | 'xml-invalid';

export type DocxParagraphMetricsResult =
  | {
      paragraphs: DocxParagraph[];
      truncated: boolean;
      page?: LayoutValues;
    }
  | { error: DocxParseError };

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
    bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! * 0x1000000)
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
      compressed: archive.slice(dataOffset, dataOffset + compressedSize),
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

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, '&')
    .replace(/&#x([0-9a-f]{1,6});/giu, (_all, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]{1,7});/gu, (_all, digits: string) => {
      const code = Number.parseInt(digits, 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function readAttribute(markup: string, localName: string): string | undefined {
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(
    `(?:^|\\s)(?:[A-Za-z_][\\w.-]*:)?${escaped}\\s*=\\s*["']([^"']{1,128})["']`,
    'iu',
  ).exec(markup);
  return match?.[1];
}

function firstElement(markup: string, localName: string): string | undefined {
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(
    `<(?:[A-Za-z_][\\w.-]*:)?${escaped}(?=[\\s/>])[^>]*>`,
    'iu',
  ).exec(markup)?.[0];
}

function parseNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.length === 0 || value.length > 32) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseRunProperties(
  markup: string,
): Pick<DocxParagraph, 'fontName' | 'size' | 'spacing' | 'scaling'> {
  const eastAsia = readAttribute(markup, 'eastAsia')?.trim();
  const ascii = readAttribute(markup, 'ascii')?.trim();
  const fontName = eastAsia || ascii;
  const sizeElement = firstElement(markup, 'sz') ?? firstElement(markup, 'szCs');
  const halfPoints = parseNumber(readAttribute(sizeElement ?? '', 'val'));
  const characterSpacing = parseNumber(
    readAttribute(firstElement(markup, 'spacing') ?? '', 'val'),
  );
  const scaling = parseNumber(readAttribute(firstElement(markup, 'w') ?? '', 'val'));
  return {
    ...(fontName !== undefined && fontName.length <= 64 ? { fontName } : {}),
    ...(halfPoints !== undefined && halfPoints >= 0 && halfPoints <= 1000
      ? { size: halfPoints / 2 }
      : {}),
    ...(characterSpacing !== undefined ? { spacing: characterSpacing } : {}),
    ...(scaling !== undefined && scaling >= 0 && scaling <= 1000
      ? { scaling }
      : {}),
  };
}

function parseFontAndSize(
  paragraph: string,
): Pick<DocxParagraph, 'fontName' | 'size' | 'spacing' | 'scaling' | 'mixedFields'> {
  const keys = ['fontName', 'size', 'spacing', 'scaling'] as const;
  const values = { fontName: new Set<string | number>(), size: new Set<string | number>(),
    spacing: new Set<string | number>(), scaling: new Set<string | number>() };
  const missing = new Set<typeof keys[number]>();
  let visibleRuns = 0;
  const runPattern = /<(?:[A-Za-z_][\w.-]*:)?r\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?r\s*>/giu;
  for (const match of paragraph.matchAll(runPattern)) {
    // Instructions, deleted text and empty runs provide no visible font evidence.
    if (!/<(?:[A-Za-z_][\w.-]*:)?t\b[^>]*>[^<]+</u.test(match[0]) &&
        !/<(?:[A-Za-z_][\w.-]*:)?(?:tab|br)\b/u.test(match[0])) continue;
    visibleRuns++;
    const fields = parseRunProperties(firstElementBlock(match[0], 'rPr') ?? '');
    for (const key of keys) {
      const value = fields[key];
      if (value === undefined) missing.add(key);
      else values[key].add(value);
    }
  }
  // Paragraph rPr describes the paragraph mark, not the formatting of text
  // runs whose style inheritance has not been resolved.
  if (visibleRuns === 0) {
    const pPr = firstElementBlock(paragraph, 'pPr');
    return parseRunProperties(pPr === undefined ? '' : firstElementBlock(pPr, 'rPr') ?? '');
  }
  const result: ReturnType<typeof parseFontAndSize> = {};
  const mixedFields = keys.filter(key => values[key].size > 1);
  for (const key of keys) {
    if (missing.has(key) || values[key].size !== 1) continue;
    const value = [...values[key]][0]!;
    if (key === 'fontName') result.fontName = value as string;
    else result[key] = value as number;
  }
  if (mixedFields.length > 0) result.mixedFields = mixedFields;
  return result;
}

function lastElementBlock(markup: string, localName: string): string | undefined {
  const escaped = localName.replace(/[.*+?^${}()|[\]]/gu, '\\$&');
  const openRe = new RegExp(
    `<((?:[A-Za-z_][\\w.-]*:)?${escaped})(?=[\\s/>])[^>]*>`,
    'giu',
  );
  let last: string | undefined;
  let open: RegExpExecArray | null;
  while ((open = openRe.exec(markup)) !== null) {
    const tagName = open[1]!;
    if (open[0].endsWith('/>')) {
      last = open[0];
      continue;
    }
    const rest = markup.slice(open.index + open[0].length);
    const close = new RegExp(`<\\/${tagName}\\s*>`, 'iu').exec(rest);
    if (close === null || close.index === undefined) {
      last = open[0];
      continue;
    }
    last = markup.slice(
      open.index,
      open.index + open[0].length + close.index + close[0].length,
    );
  }
  return last;
}

function parseSectionPage(body: string): LayoutValues | undefined {
  const sect = lastElementBlock(body, 'sectPr');
  if (sect === undefined) return undefined;
  const values: LayoutValues = {};
  const size = firstElement(sect, 'pgSz') ?? '';
  const width = parseNumber(readAttribute(size, 'w'));
  const height = parseNumber(readAttribute(size, 'h'));
  const margin = firstElement(sect, 'pgMar') ?? '';
  const top = parseNumber(readAttribute(margin, 'top'));
  const bottom = parseNumber(readAttribute(margin, 'bottom'));
  const left = parseNumber(readAttribute(margin, 'left'));
  const right = parseNumber(readAttribute(margin, 'right'));
  if (width !== undefined && width > 0) values.pageWidth = width;
  if (height !== undefined && height > 0) values.pageHeight = height;
  if (top !== undefined) values.topMargin = top;
  if (bottom !== undefined) values.bottomMargin = bottom;
  if (left !== undefined) values.leftMargin = left;
  if (right !== undefined) values.rightMargin = right;
  return Object.keys(values).length > 0 ? values : undefined;
}

function firstElementBlock(markup: string, localName: string): string | undefined {
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const open = new RegExp(
    `<((?:[A-Za-z_][\\w.-]*:)?${escaped})(?=[\\s/>])[^>]*>`,
    'iu',
  ).exec(markup);
  if (open === null || open.index === undefined) return undefined;
  const tagName = open[1]!;
  const close = new RegExp(`<\\/${tagName}\\s*>`, 'iu').exec(
    markup.slice(open.index + open[0].length),
  );
  if (close === null || close.index === undefined) return open[0];
  const end = open.index + open[0].length + close.index + close[0].length;
  return markup.slice(open.index, end);
}

/**
 * Current formatting only: tracked changes keep the previous properties in
 * *PrChange elements and deleted content in del/moveFrom. Those are history,
 * not the effective format, so they are removed before any property lookup;
 * a property the current markup does not set stays unknown.
 */
const REVISION_HISTORY = /<((?:[A-Za-z_][\w.-]*:)?(?:pPrChange|rPrChange|sectPrChange|numPrChange|tblPrChange|tblGridChange|trPrChange|tcPrChange|del|moveFrom))(?=[\s/>])(?:[^>]*?\/>|[^>]*>[\s\S]*?<\/\1\s*>)/giu;
export function withoutRevisionHistory(markup: string): string {
  return markup.replace(REVISION_HISTORY, '');
}

function parseParagraphFields(paragraph: string): Omit<DocxParagraph, 'prefix'> {
  const fields: Omit<DocxParagraph, 'prefix'> = parseFontAndSize(paragraph);

  const pPr = firstElementBlock(paragraph, 'pPr') ?? '';
  const jc = readAttribute(firstElement(pPr, 'jc') ?? '', 'val')?.toLowerCase();
  const alignments: Record<string, number> = {
    left: 0,
    center: 1,
    right: 2,
    both: 3,
    distribute: 3,
  };
  if (jc !== undefined && alignments[jc] !== undefined) fields.alignment = alignments[jc];

  const spacing = firstElement(pPr, 'spacing') ?? '';
  const lineRule = readAttribute(spacing, 'lineRule')?.toLowerCase();
  const line = parseNumber(readAttribute(spacing, 'line'));
  if (lineRule === 'exact' && line !== undefined && line >= 0) {
    fields.lineSpacing = line / 20;
  }
  const before = parseNumber(readAttribute(spacing, 'before'));
  const after = parseNumber(readAttribute(spacing, 'after'));
  // OOXML stores paragraph spacing in twips; ParagraphMetrics uses points.
  if (before !== undefined) fields.spaceBefore = before / 20;
  if (after !== undefined) fields.spaceAfter = after / 20;
  // w:beforeLines/w:afterLines are hundredths of a line. Any positive line
  // spacing must not be reported as 0 磅 (the 0±0.6 check would otherwise
  // false-pass a 0.5-line gap), so surface it as at least 1 磅.
  const beforeLines = parseNumber(readAttribute(spacing, 'beforeLines'));
  const afterLines = parseNumber(readAttribute(spacing, 'afterLines'));
  if (beforeLines !== undefined && beforeLines > 0) {
    fields.spaceBefore = Math.max(fields.spaceBefore ?? 0, 1);
  }
  if (afterLines !== undefined && afterLines > 0) {
    fields.spaceAfter = Math.max(fields.spaceAfter ?? 0, 1);
  }
  // Keep the honest line value for display (check cards show 0.5行, not 1.0磅).
  if (beforeLines !== undefined && beforeLines > 0) {
    fields.spaceBeforeLines = beforeLines / 100;
  }
  if (afterLines !== undefined && afterLines > 0) {
    fields.spaceAfterLines = afterLines / 100;
  }

  const widowControl = firstElement(pPr, 'widowControl');
  if (widowControl !== undefined) {
    const value = readAttribute(widowControl, 'val')?.toLowerCase();
    fields.widowControl = value !== '0' && value !== 'false';
  }

  const indent = firstElement(pPr, 'ind') ?? '';
  const firstLineChars = parseNumber(readAttribute(indent, 'firstLineChars'));
  if (firstLineChars !== undefined) {
    fields.firstLineIndent = firstLineChars / 100;
    fields.firstLineIndentUnit = 'character';
  } else {
    const firstLine = parseNumber(readAttribute(indent, 'firstLine'));
    if (firstLine !== undefined) {
      fields.firstLineIndent = firstLine;
      fields.firstLineIndentUnit = 'twip';
    }
  }
  return fields;
}

function bodyMarkup(documentXml: string): string | undefined {
  const open = /<(?:[A-Za-z_][\w.-]*:)?body(?:\s[^>]*)?>/iu.exec(documentXml);
  if (open === null || open.index === undefined) return undefined;
  const close = /<\/(?:[A-Za-z_][\w.-]*:)?body\s*>/iu.exec(
    documentXml.slice(open.index + open[0].length),
  );
  if (close === null || close.index === undefined) return undefined;
  return documentXml.slice(
    open.index + open[0].length,
    open.index + open[0].length + close.index,
  );
}

function paragraphText(paragraph: string): string {
  // OOXML can encode these characters as elements between text runs. Keep
  // their order and code points aligned with the numbering text projection.
  const textPattern = /<(?:[A-Za-z_][\w.-]*:)?(?:t\b[^>]*>([^<]*)|(noBreakHyphen|softHyphen)(?=[\s/>])[^>]*>)/giu;
  let text = '';
  let match: RegExpExecArray | null;
  while ((match = textPattern.exec(paragraph)) !== null) {
    text += match[2] === undefined ? decodeEntities(match[1] ?? '')
      : match[2].toLowerCase() === 'nobreakhyphen' ? '\u2011' : '\u00ad';
    if (text.length >= PREFIX_LENGTH) break;
  }
  return text.replace(/[\r\n]/gu, '').trim().slice(0, PREFIX_LENGTH);
}

/** Merged [start, end] spans of table markup, nesting-flattened. */
function tableIntervals(body: string): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];
  const pattern = /<(\/?)(?:[A-Za-z_][\w.-]*:)?tbl(?:\s[^>]*)?>/gu;
  const stack: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) {
    if (match[1] === '/') {
      const open = stack.pop();
      if (open === undefined) continue;
      if (stack.length === 0) intervals.push([open, match.index + match[0].length]);
    } else {
      stack.push(match.index);
    }
  }
  return intervals;
}

function insideAnyInterval(
  intervals: Array<[number, number]>,
  position: number,
): boolean {
  for (const [start, end] of intervals) {
    if (position >= start && position < end) return true;
  }
  return false;
}

/** Raw w:spacing attributes of one style (twips / hundredths of a line). */
interface StyleSpacingEntry {
  before?: number;
  after?: number;
  beforeLines?: number;
  afterLines?: number;
}

/** Bounded styles.xml index used only for spacing inheritance resolution. */
interface StyleSpacingIndex {
  spacing: Map<string, StyleSpacingEntry>;
  basedOn: Map<string, string>;
  names: Map<string, string>;
  types: Map<string, string>;
  defaultId?: string;
  docDefaults: StyleSpacingEntry;
}

const TRUE_STYLE_DEFAULTS = new Set(['1', 'true', 'on']);

function readSpacingAttrs(pPrBlock: string): StyleSpacingEntry {
  const spacing = firstElement(pPrBlock, 'spacing') ?? '';
  return {
    ...(parseNumber(readAttribute(spacing, 'before')) !== undefined
      ? { before: parseNumber(readAttribute(spacing, 'before')) }
      : {}),
    ...(parseNumber(readAttribute(spacing, 'after')) !== undefined
      ? { after: parseNumber(readAttribute(spacing, 'after')) }
      : {}),
    ...(parseNumber(readAttribute(spacing, 'beforeLines')) !== undefined
      ? { beforeLines: parseNumber(readAttribute(spacing, 'beforeLines')) }
      : {}),
    ...(parseNumber(readAttribute(spacing, 'afterLines')) !== undefined
      ? { afterLines: parseNumber(readAttribute(spacing, 'afterLines')) }
      : {}),
  };
}

/**
 * Parses styleId → spacing plus basedOn/default/docDefaults from a bounded
 * styles.xml string. Malformed or duplicate style ids degrade gracefully: the
 * offending entry is skipped so spacing inheritance stays best-effort and the
 * check falls back to 未标注 (fail-closed) instead of erroring.
 */
function parseStyleSpacingIndex(rawStylesXml: string): StyleSpacingIndex {
  // Style definitions can carry tracked formatting changes too.
  const stylesXml = withoutRevisionHistory(rawStylesXml);
  const index: StyleSpacingIndex = {
    spacing: new Map(),
    basedOn: new Map(),
    names: new Map(),
    types: new Map(),
    docDefaults: {},
  };
  const docDefaults = firstElementBlock(stylesXml, 'docDefaults');
  if (docDefaults !== undefined) {
    index.docDefaults = readSpacingAttrs(
      firstElementBlock(docDefaults, 'pPr') ?? '',
    );
  }
  const stylePattern =
    /<((?:[A-Za-z_][\w.-]*:)?style)(\s[^>]*)?>[\s\S]*?<\/\1\s*>/giu;
  let match: RegExpExecArray | null;
  while ((match = stylePattern.exec(stylesXml)) !== null) {
    const openTag = `<style${match[2] ?? ''}>`;
    const styleId = readAttribute(openTag, 'styleId');
    if (styleId === undefined || styleId.length === 0 || styleId.length > 64) {
      continue;
    }
    if (index.spacing.has(styleId)) continue;
    const block = match[0];
    index.spacing.set(styleId, readSpacingAttrs(firstElementBlock(block, 'pPr') ?? ''));
    const type = readAttribute(openTag, 'type');
    index.types.set(styleId, type ?? '');
    if (
      index.defaultId === undefined &&
      type === 'paragraph' &&
      TRUE_STYLE_DEFAULTS.has((readAttribute(openTag, 'default') ?? '').toLowerCase())
    ) {
      index.defaultId = styleId;
    }
    const basedOn = readAttribute(firstElement(block, 'basedOn') ?? '', 'val');
    if (basedOn !== undefined && basedOn.length > 0 && basedOn.length <= 64) {
      index.basedOn.set(styleId, basedOn);
    }
    const name = readAttribute(firstElement(block, 'name') ?? '', 'val');
    if (name !== undefined && name.length > 0) {
      index.names.set(styleId, name.replace(/[\r\n\t]/gu, ' ').slice(0, 12));
    }
  }
  return index;
}

/** Bounded, CR/LF-free inheritance label, e.g. 「样式(标题 2):0.5行」 or 「文档默认:13磅」. */
function spacingOriginLabel(
  origin: string,
  lines: number | undefined,
  points: number | undefined,
): string {
  const value =
    lines !== undefined && lines > 0
      ? `${Math.round(lines * 100) / 100}行`
      : points !== undefined
        ? `${Math.round(points * 10) / 10}磅`
        : '';
  return `${origin}${value}`.replace(/[\r\n\t]/gu, ' ').slice(0, 24);
}

/**
 * Resolves effective 段前/段后 for one paragraph when the direct pPr has no
 * value: pStyle → basedOn chain (≤8 hops, cycle-safe) → default paragraph
 * style → docDefaults. Each attribute resolves independently; the first
 * defined value wins. Mirrors the direct-value folding (行 counts as ≥1磅
 * so a 0.5行 gap can never false-pass the 0±0.6 check).
 */
function resolveInheritedSpacing(
  paragraph: string,
  index: StyleSpacingIndex,
  direct: Pick<DocxParagraph, 'spaceBefore' | 'spaceAfter'>,
): Pick<DocxParagraph, 'spaceBefore' | 'spaceAfter' | 'spaceBeforeLines' | 'spaceAfterLines' | 'spaceBeforeSource' | 'spaceAfterSource'> {
  const result: Pick<DocxParagraph, 'spaceBefore' | 'spaceAfter' | 'spaceBeforeLines' | 'spaceAfterLines' | 'spaceBeforeSource' | 'spaceAfterSource'> = {};
  const pPr = firstElementBlock(paragraph, 'pPr') ?? '';
  const pStyle = readAttribute(firstElement(pPr, 'pStyle') ?? '', 'val');
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = pStyle !== undefined && pStyle.length > 0 && pStyle.length <= 64 ? pStyle : undefined;
  while (current !== undefined && chain.length < 8) {
    if (seen.has(current)) break;
    seen.add(current);
    chain.push(current);
    current = index.basedOn.get(current);
  }
  if (index.defaultId !== undefined && !seen.has(index.defaultId)) {
    chain.push(index.defaultId);
  }
  const sources: Array<{ label: string; entry: StyleSpacingEntry }> = [];
  for (const styleId of chain) {
    const entry = index.spacing.get(styleId);
    if (entry !== undefined) {
      const name = index.names.get(styleId) ?? styleId;
      sources.push({ label: `样式(${name}):`, entry });
    }
  }
  sources.push({ label: '文档默认:', entry: index.docDefaults });
  for (const side of ['Before', 'After'] as const) {
    if (direct[side === 'Before' ? 'spaceBefore' : 'spaceAfter'] !== undefined) {
      continue;
    }
    const pointsKey = side === 'Before' ? 'before' : 'after';
    const linesKey = side === 'Before' ? 'beforeLines' : 'afterLines';
    for (const source of sources) {
      const points = source.entry[pointsKey];
      const lines = source.entry[linesKey];
      if (points === undefined && lines === undefined) continue;
      const pointsValue = points !== undefined ? points / 20 : undefined;
      const linesValue = lines !== undefined && lines > 0 ? lines / 100 : undefined;
      if (pointsValue === undefined && linesValue === undefined) continue;
      if (linesValue !== undefined) {
        (result as Record<string, unknown>)[`space${side}Lines`] = linesValue;
        (result as Record<string, unknown>)[`space${side}`] = Math.max(pointsValue ?? 0, 1);
      } else {
        (result as Record<string, unknown>)[`space${side}`] = pointsValue;
      }
      (result as Record<string, unknown>)[`space${side}Source`] = spacingOriginLabel(
        source.label,
        linesValue,
        pointsValue,
      );
      break;
    }
  }
  return result;
}

function parseParagraphs(
  documentXml: string,
  styleIndex?: StyleSpacingIndex,
): { paragraphs: DocxParagraph[]; truncated: boolean } | { error: DocxParseError } {
  const body = bodyMarkup(documentXml);
  if (body === undefined) return { error: 'xml-invalid' };
  const intervals = tableIntervals(body);
  const pattern = /<(?:[A-Za-z_][\w.-]*:)?p(?:\s[^>]*?)?(?:\s*\/>|>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?p\s*>)/giu;
  const paragraphs: DocxParagraph[] = [];
  let truncated = false;
  while (true) {
    const match = pattern.exec(body);
    if (match === null) break;
    if (paragraphs.length >= MAX_PARAGRAPHS) {
      truncated = true;
      break;
    }
    const block = withoutRevisionHistory(match[0]);
    const inTable = insideAnyInterval(intervals, match.index);
    const fields = parseParagraphFields(block);
    // 段前/段后无直接值时解析样式/文档默认继承：13磅这类“未标注但生效”的
    // 段距来自这里（2026-09-14 A28：WPS 显示 13磅 而保存 docx 无直接段距）。
    if (
      styleIndex !== undefined &&
      (fields.spaceBefore === undefined || fields.spaceAfter === undefined)
    ) {
      Object.assign(
        fields,
        resolveInheritedSpacing(block, styleIndex, {
          spaceBefore: fields.spaceBefore,
          spaceAfter: fields.spaceAfter,
        }),
      );
    }
    paragraphs.push({
      prefix: paragraphText(block),
      ...(inTable ? { inTable: true } : {}),
      ...fields,
    });
  }
  // A tracked page-setup change nests the previous sectPr inside the current
  // one; drop the history first so the last section is the current setup.
  const page = parseSectionPage(withoutRevisionHistory(body));
  return {
    paragraphs,
    truncated,
    ...(page === undefined ? {} : { page }),
  };
}

/** Parses only bounded paragraph formatting from an OOXML document archive. */
export async function parseDocxParagraphMetrics(
  bytes: Uint8Array,
): Promise<DocxParagraphMetricsResult> {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return { error: 'not-docx' };
  }
  if (bytes.length > MAX_ARCHIVE_BYTES) return { error: 'too-large' };
  const archive = readLocalEntries(bytes);
  if ('error' in archive) return archive;
  if (archive.document === undefined) return { error: 'document-missing' };
  if (
    archive.document.method !== 0 &&
    archive.document.method !== 8
  ) {
    return { error: 'unsupported-compression' };
  }
  const decodedEntries = new Map<ZipEntry, Uint8Array | undefined>();
  const documentBytes =
    archive.document.method === 0
      ? archive.document.compressed
      : await inflateRaw(archive.document.compressed);
  decodedEntries.set(archive.document, documentBytes);
  if (documentBytes === undefined) return { error: 'decompression-failed' };
  const documentXml = decodeUtf8(documentBytes);
  if (documentXml === undefined) return { error: 'xml-invalid' };
  if (documentXml.length > MAX_MARKUP_CHARACTERS) return { error: 'xml-too-large' };
  // 样式继承解析（仅限段距）：styles.xml 与 document.xml 同包同源，任意
  // 读取/解压失败都退回无继承（检查保持未标注的失败关闭行为）。
  let styleIndex: StyleSpacingIndex | undefined;
  const stylesEntry = archive.entries.find((entry) => entry.name === 'word/styles.xml');
  if (
    stylesEntry !== undefined &&
    (stylesEntry.method === 0 || stylesEntry.method === 8)
  ) {
    const stylesBytes =
      stylesEntry.method === 0
        ? stylesEntry.compressed
        : await inflateRaw(stylesEntry.compressed);
    decodedEntries.set(stylesEntry, stylesBytes);
    const stylesXml = stylesBytes === undefined ? undefined : decodeUtf8(stylesBytes);
    if (stylesXml !== undefined && stylesXml.length <= MAX_MARKUP_CHARACTERS) {
      styleIndex = parseStyleSpacingIndex(stylesXml);
    }
  }
  const parsed = parseParagraphs(documentXml, styleIndex);
  if ('error' in parsed) return parsed;
  const numberingEntry = archive.entries.find(entry => entry.name === 'word/numbering.xml');
  // Documents without list metadata retain the existing fast formatting path.
  if (numberingEntry === undefined && !/\bnumPr\b/u.test(documentXml)
    && stylesEntry === undefined) return parsed;
  const parts = await readNumberingArchive(archive, decodedEntries);
  const numbered = 'error' in parts ? undefined : parseNumberingParts(parts, true);
  const aligned = numbered?.ok === true && !parsed.truncated
    && numbered.paragraphs.length === parsed.paragraphs.length
    && numbered.paragraphs.every((p, i) =>
      p.text.replace(/[\t\r\n]/gu, '').trim().slice(0, PREFIX_LENGTH) === parsed.paragraphs[i]?.prefix);
  if (aligned && numbered?.ok) {
    for (let i = 0; i < parsed.paragraphs.length; i += 1) {
      const kind = numbered.paragraphs[i]?.numbering?.kind;
      if (kind !== undefined) parsed.paragraphs[i]!.numberingKind = kind;
    }
  } else if (numberingEntry !== undefined || /\bnumPr\b/u.test(documentXml)
    || (!('error' in parts) && /\bnumPr\b/u.test(parts.styles ?? ''))) {
    // Do not silently classify unresolved automatic headings as body text.
    for (const paragraph of parsed.paragraphs) paragraph.numberingKind = 'unknown';
  }
  return parsed;
}

/** 套用阶段需要清零段距的样式目标（仅段距字段，名字有界）。 */
export const DOCX_PARAGRAPH_LIMITS = {
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxEntries: MAX_ENTRIES,
  maxMarkupCharacters: MAX_MARKUP_CHARACTERS,
  maxParagraphs: MAX_PARAGRAPHS,
  prefixLength: PREFIX_LENGTH,
} as const;

/** Reuse the bounded archive reader; bytes and markup remain page memory only. */
export async function readDocxNumberingParts(bytes: Uint8Array): Promise<
  { document: string; numbering?: string; styles?: string } | { error: DocxParseError }
> {
  const archive = readLocalEntries(bytes);
  if ('error' in archive) return archive;
  return readNumberingArchive(archive);
}

// The cache belongs to this parse only; no saved document data survives it.
async function readNumberingArchive(
  archive: { entries: ZipEntry[] },
  decodedEntries = new Map<ZipEntry, Uint8Array | undefined>(),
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
    const decoded = decodedEntries.has(entry) ? decodedEntries.get(entry)
      : entry.method === 0 ? entry.compressed : await inflateRaw(entry.compressed);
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
