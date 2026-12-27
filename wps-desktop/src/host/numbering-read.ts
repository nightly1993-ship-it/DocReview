/**
 * Automatic numbers of the active document, mapped to lines of the review text.
 *
 * `Content.Text` holds no list labels, so the model would otherwise not see
 * numbers like “一、”. Each paragraph's `Range.Text` is walked in order; the
 * walk is used only when the paragraphs join back to exactly the snapshot's
 * raw text and every numbered paragraph's text equals its line. Labels and
 * levels come from `ListFormat` (`ListString`, `ListLevelNumber`). Table
 * cells are not listed (writes there are refused anyway). Any mismatch gives
 * null, which the prompt reports as “could not read automatic numbers”.
 */

import { normalizeLineEndings } from '../../../src/document/normalizer';
import { parseReviewNumbering, type ReviewNumbering } from '../../../src/review/core/numbering-context';
import { activeDocument, documentIdentity, type DesktopDocumentSnapshot } from './document-host';
import type { WpsRuntime } from './wps-runtime';

export const MAX_NUMBERING_PARAGRAPHS = 10_000;
const MAX_NUMBERING_ROWS = 2000;
const WD_UNDEFINED = 9999999;
const ROW_END = '\u0007';

export interface DesktopNumbering {
  numbering: ReviewNumbering;
  /** 1-based paragraph index of every listed line (same order as `numbering.paragraphs`). */
  paragraphOfLine: ReadonlyMap<number, number>;
  /** 1-based visible lines inside tables, when every paragraph's Tables.Count was readable. */
  tableLines?: number[];
}

function isSaneLabel(value: string): boolean {
  if (value.length === 0 || value.length > 24) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) return false;
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return false;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

type Obj = Record<string, unknown>;
const get = (target: unknown, key: string): unknown => {
  try {
    return target !== null && typeof target === 'object' ? (target as Obj)[key] : undefined;
  } catch {
    return undefined;
  }
};
const call = (target: unknown, key: string, ...args: unknown[]): unknown => {
  const fn = get(target, key);
  return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(target, args) : undefined;
};

export function readLiveNumbering(runtime: WpsRuntime | null, snapshot: DesktopDocumentSnapshot): DesktopNumbering | null {
  try {
    const document = runtime === null ? null : activeDocument(runtime);
    if (document === null || documentIdentity(document) !== snapshot.identity || String(document.Content.Text) !== snapshot.rawText) return null;
    const paragraphs = get(document, 'Paragraphs');
    const total = Number(get(paragraphs, 'Count'));
    if (!Number.isSafeInteger(total) || total < 0 || total > MAX_NUMBERING_PARAGRAPHS) return null;
    const lines = snapshot.normalizedText.split('\n');
    const texts: string[] = [];
    const rows: { line: number; level: number; label?: string }[] = [];
    const paragraphOfLine = new Map<number, number>();
    const tableLines: number[] = [];
    let tablesKnown = true;
    let line = 1;
    for (let index = 1; index <= total; index += 1) {
      const range = get(call(paragraphs, 'Item', index), 'Range');
      const text = get(range, 'Text');
      if (typeof text !== 'string') return null;
      texts.push(text);
      // Deleted tracked paragraphs stay in Paragraphs but read '' — skip without advancing line count.
      if (text === '') continue;
      const normalized = normalizeLineEndings(text).normalizedText;
      const rawTables = get(get(range, 'Tables'), 'Count');
      const tablesCount = Number(rawTables);
      const tableReadable = rawTables !== undefined && rawTables !== null && Number.isSafeInteger(tablesCount) && tablesCount >= 0;
      if (!tableReadable) tablesKnown = false;
      else if (tablesCount > 0) tableLines.push(line);
      const list = get(range, 'ListFormat');
      const listType = Number(get(list, 'ListType'));
      if (listType === WD_UNDEFINED) return null;
      if (Number.isInteger(listType) && listType >= 1 && listType <= 6) {
        if (!tableReadable) return null;
        if (tablesCount === 0) {
          // The numbered paragraph is this whole line (one line, no other breaks); after a table the
          // line starts with the row-end mark's U+0007.
          const visible = normalized.endsWith('\n') ? normalized.slice(0, -1) : index === total ? normalized : '';
          const lineText = lines[line - 1] ?? '';
          if (visible.includes('\n') || !lineText.endsWith(visible) || ![...lineText.slice(0, lineText.length - visible.length)].every((char) => char === ROW_END)) return null;
          const level = Number(get(list, 'ListLevelNumber')) - 1;
          const rawLabel = get(list, 'ListString');
          if (!Number.isInteger(level) || level < 0 || level > 8) return null;
          const trimmed = typeof rawLabel === 'string' ? rawLabel.trim() : '';
          if (typeof rawLabel === 'string' && rawLabel.length > 0 && !isSaneLabel(trimmed)) return null;
          if (rows.length >= MAX_NUMBERING_ROWS) return null;
          rows.push({ line, level, ...(trimmed.length > 0 ? { label: trimmed } : {}) });
          paragraphOfLine.set(line, index);
        }
      }
      line += normalized.split('\n').length - 1;
    }
    if (texts.join('') !== snapshot.rawText) return null;
    const numbering = parseReviewNumbering({ source: 'live-editor', paragraphs: rows }, snapshot.normalizedText);
    return numbering === null ? null : { numbering, paragraphOfLine, ...(tablesKnown ? { tableLines } : {}) };
  } catch {
    return null;
  }
}
