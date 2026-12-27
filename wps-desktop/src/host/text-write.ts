/**
 * One guarded text replacement in the active WPS desktop document.
 *
 * Desktop counterpart of the extension's one-shot MAIN write (M4): the caller
 * has already re-read the document and resolved a unique, single-paragraph
 * minimal span. Here every precondition is checked again on the live object
 * model immediately before the assignment, and the whole document is re-read
 * afterwards. With track changes on, WPS records the replacement as a
 * revision itself; `Content.Text` and `Range.Text` leave deleted revision text
 * out, so a span must not have deleted text inside it (its story length must
 * equal its text length). No fields / tables / content controls in the range, one
 * uniform character format over a replaced span (assigning `Text` would
 * flatten mixed formatting), and for
 * typed paragraph numbers the paragraph must carry no automatic number.
 * Nothing is retried, restored or undone; an unprovable result is `uncertain`.
 */

import { activeDocument, documentIdentity } from './document-host';
import type { WpsDocument, WpsRange, WpsRuntime } from './wps-runtime';

export type DesktopWriteRefusal =
  | 'document-changed'
  | 'range-mismatch'
  | 'deleted-revision'
  | 'complex-structure'
  | 'mixed-format'
  | 'numbering'
  | 'unreadable'
  | 'write-failed';

export type DesktopWriteOutcome =
  | { ok: true; rawTextAfter: string }
  /** Nothing was written; the document is as before. */
  | { ok: false; kind: 'refused'; reason: DesktopWriteRefusal }
  /** The write may have happened but could not be verified. */
  | { ok: false; kind: 'uncertain' };

export interface DesktopWriteInput {
  identity: string | null;
  rawStart: number;
  rawEnd: number;
  originalText: string;
  replacement: string;
  /** Full raw document text the write must produce. */
  expectedRawAfter: string;
  /** Raw text read just before; used to decide whether a throwing assignment changed anything. */
  rawBefore: string;
  numberingGuard?: boolean;
}

const refused = (reason: DesktopWriteRefusal): DesktopWriteOutcome => ({ ok: false, kind: 'refused', reason });

const WD_UNDEFINED = 9999999;
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

function scanUtf16(value: string): { hasSurrogatePair: boolean; malformed: boolean } {
  let hasSurrogatePair = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (isHighSurrogate(code)) {
      if (i + 1 >= value.length || !isLowSurrogate(value.charCodeAt(i + 1))) {
        return { hasSurrogatePair, malformed: true };
      }
      hasSurrogatePair = true;
      i += 1;
    } else if (isLowSurrogate(code)) {
      return { hasSurrogatePair, malformed: true };
    }
  }
  return { hasSurrogatePair, malformed: false };
}

interface Hunk {
  rawStart: number;
  rawEnd: number;
  originalText: string;
  replacement: string;
}

/**
 * Pure single-paragraph LCS hunk splitter (port of 2.1.67 `splitEdit`).
 * Splits 2–16 non-adjacent changes (>= 2 unchanged chars apart) so unchanged
 * spans keep mixed formatting and leave minimal Track Changes revisions.
 */
function splitEdit(input: DesktopWriteInput): Hunk[] | undefined {
  if (input.numberingGuard === true) return undefined;
  const a = input.originalText;
  const b = input.replacement;
  if (/[\r\n]/u.test(a) || /[\r\n]/u.test(b)) return undefined;
  const aScan = scanUtf16(a);
  const bScan = scanUtf16(b);
  if (aScan.malformed || bScan.malformed || aScan.hasSurrogatePair || bScan.hasSurrogatePair) return undefined;
  const n = a.length;
  const m = b.length;
  if (n === 0 || (n + 1) * (m + 1) > 1_000_000) return undefined;
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const changes: { a0: number; a1: number; b0: number; b1: number }[] = [];
  let open: { a0: number; a1: number; b0: number; b1: number } | undefined;
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && a[i] === b[j] && table[i * width + j] === table[(i + 1) * width + j + 1]! + 1) {
      if (open !== undefined) { changes.push(open); open = undefined; }
      i += 1; j += 1;
      continue;
    }
    open ??= { a0: i, a1: i, b0: j, b1: j };
    if (j < m && (i >= n || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) j += 1;
    else i += 1;
    open.a1 = i; open.b1 = j;
  }
  if (open !== undefined) changes.push(open);
  const merged: typeof changes = [];
  for (const change of changes) {
    const last = merged.at(-1);
    if (last !== undefined && change.a0 - last.a1 < 2) { last.a1 = change.a1; last.b1 = change.b1; }
    else merged.push({ ...change });
  }
  if (merged.length < 2 || merged.length > 16) return undefined;
  const hunks: Hunk[] = [];
  let rebuilt = '';
  let cursor = 0;
  for (const change of merged) {
    let { a0, a1, b0, b1 } = change;
    if (a0 === a1 || b0 === b1) {
      if (a0 > 0) { a0 -= 1; b0 -= 1; }
      else if (a1 < n) { a1 += 1; b1 += 1; }
      else return undefined;
    }
    if (a0 < cursor || a1 <= a0) return undefined;
    rebuilt += a.slice(cursor, a0) + b.slice(b0, b1);
    cursor = a1;
    hunks.push({
      rawStart: input.rawStart + a0,
      rawEnd: input.rawStart + a1,
      originalText: a.slice(a0, a1),
      replacement: b.slice(b0, b1),
    });
  }
  rebuilt += a.slice(cursor);
  return rebuilt === b ? hunks : undefined;
}

/** True when the range reads back one font, size and emphasis (mixed values are empty or wdUndefined). */
export function hasUniformFormat(range: WpsRange): boolean {
  const font = range.Font;
  if (font === undefined) return false;
  const names = [font.Name, font.NameFarEast];
  if (names.some((name) => typeof name !== 'string' || name.length === 0)) return false;
  const numbers = [font.Size, font.Bold, font.Italic, font.Underline].map(Number);
  return numbers.every((value) => Number.isFinite(value) && value !== WD_UNDEFINED);
}

/**
 * Story position for an offset into `Content.Text`. The two differ after a
 * table (each cell mark reads as `\r\u0007` but occupies one position) or a
 * field (code characters occupy positions but are not in the text). Binary
 * search on the length of `Range(0, p).Text`, which never decreases with `p`:
 * a span start takes the last position before the target character, a span
 * end the first position after it, so hidden characters stay outside the span.
 * The caller still verifies the resulting Range text exactly.
 */
export function positionForTextOffset(
  document: Pick<WpsDocument, 'Range'>,
  offset: number,
  maxPosition: number,
  edge: 'start' | 'end',
): number | null {
  const length = (position: number) => String(document.Range!(0, position).Text ?? '').length;
  let low = 0;
  let high = maxPosition;
  if (edge === 'start') {
    // Largest p with length(p) <= offset.
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (length(middle) <= offset) low = middle;
      else high = middle - 1;
    }
  } else {
    // Smallest p with length(p) >= offset.
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (length(middle) >= offset) high = middle;
      else low = middle + 1;
    }
  }
  return length(low) === offset ? low : null;
}

/**
 * The Range for a `Content.Text` span, always through calibrated positions:
 * reading the raw offsets back is not proof (an insertion reads back empty
 * anywhere, and a short span can repeat right next to a shifted position).
 */
export function rangeForSpan(document: WpsDocument, start: number, end: number, expected: string): WpsRange | null {
  const maxPosition = Number(document.Content.End);
  if (!Number.isSafeInteger(maxPosition) || maxPosition < 0) return null;
  const from = positionForTextOffset(document, start, maxPosition, 'start');
  const to = start === end ? from : positionForTextOffset(document, end, maxPosition, 'end');
  if (from === null || to === null || to < from) return null;
  const calibrated = document.Range!(from, to);
  return String(calibrated.Text ?? '') === expected ? calibrated : null;
}

function count(value: { Count: number } | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value.Count);
  return Number.isFinite(n) ? n : null;
}

function splitsSurrogateBoundary(text: string, offset: number): boolean {
  return offset > 0 && offset < text.length
    && isHighSurrogate(text.charCodeAt(offset - 1))
    && isLowSurrogate(text.charCodeAt(offset));
}

function checkSpanGuards(range: WpsRange, expectedOriginal: string, numberingGuard: boolean): DesktopWriteRefusal | null {
  // Check structural guards (Fields, Tables, ContentControls) BEFORE deleted-revision.
  const structure = [count(range.Fields), count(range.Tables), count(range.ContentControls)];
  if (structure.some((value) => value !== 0)) return 'complex-structure';
  // Deleted revision text inside the span is not in its Text but would be overwritten.
  if (Number(range.End) - Number(range.Start) !== expectedOriginal.length) return 'deleted-revision';
  if (expectedOriginal.length > 1 && !hasUniformFormat(range)) return 'mixed-format';
  if (numberingGuard) {
    const paragraphs = range.Paragraphs;
    if (paragraphs !== undefined && count(paragraphs) !== 1) return 'numbering';
    const listFormat = paragraphs?.Item(1).Range?.ListFormat as { ListString?: unknown; ListType?: unknown } | undefined;
    if (listFormat === undefined) return 'numbering';
    const listType = listFormat.ListType;
    if (listType !== undefined && listType !== 0) return 'numbering';
    const label = listFormat.ListString;
    if (typeof label !== 'string' || label.length > 0) return 'numbering';
  }
  return null;
}

export function writeTextRange(runtime: WpsRuntime, input: DesktopWriteInput): DesktopWriteOutcome {
  if (scanUtf16(input.originalText).malformed || scanUtf16(input.replacement).malformed) {
    return refused('write-failed');
  }
  if (splitsSurrogateBoundary(input.rawBefore, input.rawStart) || splitsSurrogateBoundary(input.rawBefore, input.rawEnd)) {
    return refused('range-mismatch');
  }
  let document: WpsDocument | null;
  let singleRange: WpsRange | null = null;
  let preparedHunks: { hunk: Hunk; range: WpsRange; from: number }[] | null = null;
  try {
    document = activeDocument(runtime);
    if (document === null || input.identity === null || documentIdentity(document) !== input.identity) {
      return refused('document-changed');
    }
    if (String(document.Content.Text) !== input.rawBefore) return refused('document-changed');
    if (typeof document.Range !== 'function') return refused('unreadable');
    const located = rangeForSpan(document, input.rawStart, input.rawEnd, input.originalText);
    if (located === null) return refused('range-mismatch');

    const wholeRefusal = checkSpanGuards(located, input.originalText, input.numberingGuard === true);
    const hunks = wholeRefusal === 'mixed-format' || wholeRefusal === null ? splitEdit(input) : undefined;
    if (hunks !== undefined) {
      const checked: { hunk: Hunk; range: WpsRange; from: number }[] = [];
      let canSplit = true;
      for (const hunk of hunks) {
        const hunkRange = rangeForSpan(document, hunk.rawStart, hunk.rawEnd, hunk.originalText);
        if (hunkRange === null) { canSplit = false; break; }
        const refusal = checkSpanGuards(hunkRange, hunk.originalText, false);
        if (refusal !== null) {
          if (wholeRefusal !== null) return refused(wholeRefusal);
          canSplit = false;
          break;
        }
        checked.push({ hunk, range: hunkRange, from: Number(hunkRange.Start) });
      }
      if (canSplit && checked.length === hunks.length) {
        // Order back-to-front so earlier positions stay valid after each hunk write.
        preparedHunks = checked.sort((x, y) => y.hunk.rawStart - x.hunk.rawStart);
      }
    }
    if (preparedHunks === null) {
      if (wholeRefusal !== null) return refused(wholeRefusal);
      singleRange = located;
    }
  } catch {
    return refused('unreadable');
  }

  if (preparedHunks !== null) {
    let wroteAny = false;
    let firstFrom = preparedHunks[0]!.from;
    let firstReplacement = preparedHunks[0]!.hunk.replacement;
    try {
      for (const entry of preparedHunks) {
        if (String(entry.range.Text ?? '') !== entry.hunk.originalText) {
          return wroteAny ? { ok: false, kind: 'uncertain' } : refused('range-mismatch');
        }
        entry.range.Text = entry.hunk.replacement;
        wroteAny = true;
        firstFrom = entry.from;
        firstReplacement = entry.hunk.replacement;
      }
      const after = String(document.Content.Text);
      if (after !== input.expectedRawAfter) return { ok: false, kind: 'uncertain' };
      showWrite(document, firstFrom, firstReplacement);
      return { ok: true, rawTextAfter: after };
    } catch {
      if (!wroteAny) {
        try {
          if (String(document.Content.Text) === input.rawBefore) return refused('write-failed');
        } catch {
          // Fall through.
        }
      }
      return { ok: false, kind: 'uncertain' };
    }
  }

  const from = Number(singleRange!.Start);
  try {
    singleRange!.Text = input.replacement;
  } catch {
    try {
      if (String(document.Content.Text) === input.rawBefore) return refused('write-failed');
    } catch {
      // Fall through: cannot tell what happened.
    }
    return { ok: false, kind: 'uncertain' };
  }

  try {
    const after = String(document.Content.Text);
    if (after !== input.expectedRawAfter) return { ok: false, kind: 'uncertain' };
    showWrite(document, from, input.replacement);
    return { ok: true, rawTextAfter: after };
  } catch {
    return { ok: false, kind: 'uncertain' };
  }
}

/**
 * WPS does not repaint the document after a `Text` assignment until something else moves the view
 * (WPS 12.1 test; toggling ScreenUpdating does not help). Selecting the new text repaints it at once
 * and shows the user what changed; with track changes on the insertion comes before the deleted text,
 * so it also starts at `from`. A deletion leaves the caret there. Cosmetic only, after verification.
 */
function showWrite(document: WpsDocument, from: number, replacement: string): void {
  try {
    if (!Number.isSafeInteger(from) || typeof document.Range !== 'function') return;
    const inserted = document.Range(from, from + replacement.length);
    (String(inserted.Text ?? '') === replacement ? inserted : document.Range(from, from)).Select?.();
  } catch {
    // The change is already verified; a missing repaint is not an error.
  }
}

export interface WriteSupport {
  document: boolean;
  trackRevisions: boolean | null;
  revisions: number | null;
  rangeApi: boolean;
  fields: boolean;
  tables: boolean;
  contentControls: boolean;
  font: boolean;
  listString: boolean;
}

/**
 * Which properties the write guards rely on are readable in this WPS build,
 * probed on the first character of the active document. Booleans and counts
 * only; no text. A `false` here means every accept will be refused.
 */
export function probeWriteSupport(runtime: WpsRuntime | null): WriteSupport {
  const none: WriteSupport = {
    document: false, trackRevisions: null, revisions: null, rangeApi: false,
    fields: false, tables: false, contentControls: false, font: false, listString: false,
  };
  const safe = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  if (runtime === null) return none;
  const document = safe(() => activeDocument(runtime));
  if (document === null || document === undefined) return none;
  const track = safe(() => document.TrackRevisions);
  const range = typeof document.Range === 'function' ? safe(() => document.Range!(0, 1)) : null;
  return {
    document: true,
    trackRevisions: typeof track === 'boolean' ? track : null,
    revisions: safe(() => count(document.Revisions)),
    rangeApi: range !== null,
    fields: range !== null && safe(() => count(range.Fields)) !== null,
    tables: range !== null && safe(() => count(range.Tables)) !== null,
    contentControls: range !== null && safe(() => count(range.ContentControls)) !== null,
    font: range !== null && safe(() => typeof range.Font?.NameFarEast === 'string' && Number.isFinite(Number(range.Font.Size))) === true,
    listString: range !== null && safe(() => typeof range.Paragraphs?.Item(1).Range.ListFormat?.ListString === 'string') === true,
  };
}
