/**
 * Text-changing steps of the standard-layout apply, as a pure plan.
 *
 * Ported from the extension's apply path (`src/wps/one-shot-layout-apply.ts`):
 * `removeTitleBlanks` (blank paragraphs before the document title),
 * `adjustSpacing` / `findBlocks` (3 blank lines between body and signature,
 * none inside the signature block, none between the body and a closing
 * phrase), `trimWhitespace` (date line both ends, signature/contact trailing)
 * and `clearLeadingSpaces` (leading spaces of non-numbered paragraphs except
 * the date line). Desktop addition (GB/T 9704 7.3.2): exactly one blank line
 * between the title and the recipient or body. The plan lists edits by paragraph index and the expected
 * paragraph texts afterwards; `layout-apply.ts` executes it bottom-up and
 * verifies every step. Only blank paragraphs and spaces are removed and only
 * paragraph marks are inserted.
 */

import {
  attachmentOrdinal,
  isClosingLine,
  isDateLine,
  isNoteLine,
  isSignatureCandidate,
  nextAttachment,
  titleExtent,
  widthFixes,
} from './live-rules';

export interface PlanParagraph {
  /** Paragraph text including its mark (`\r`; table cells end with `\r\u0007`). */
  text: string;
  inTable: boolean;
  numbered: boolean;
  numberingUnknown?: boolean;
}

export type TextEdit =
  | { kind: 'delete-paragraph'; at: number }
  | { kind: 'insert-marks'; at: number; count: number }
  | { kind: 'delete-chars'; at: number; from: number; to: number }
  | { kind: 'replace-char'; at: number; offset: number; to: string }
  | { kind: 'join-next'; at: number; nextOriginalAt: number };

export interface TextPlanSummary {
  titleBlanks: number;
  /** Blank line added below the title, or surplus blank lines removed there. */
  titleGapInserted: number;
  titleGapRemoved: number;
  closingBlanks: number;
  /** Blank lines removed inside signature blocks plus surplus lines above them. */
  signatureBlanksRemoved: number;
  signatureMarksInserted: number;
  /** Signature blocks found / already compliant / not touched (structure in the way). */
  signatureBlocks: { found: number; compliant: number; skipped: number };
  attachmentBlanksRemoved: number;
  attachmentLeadJoined: number;
  widthFixes: number;
  trimmedLines: number;
  leadingCleared: number;
}

export interface TextPlan {
  /** In execution order: bottom-up, and right-to-left within a paragraph. */
  edits: TextEdit[];
  expectedTexts: string[];
  summary: TextPlanSummary;
}

type LineKind = 'blank' | 'text' | 'barrier';
interface Line { kind: LineKind; text: string; visible: string; numbered: boolean }

const BLANK = /^[ \t\u3000]*\r$/u;
const LEADING_SPACE_SPAN = /^([\u3000\u00a0\u2000-\u200A\u202F\u205F \t]+)(?=\S)/u;
const TRIM_SPACE = /[ \t\u3000\u00a0]/u;

const markerOnly = (value: string): boolean =>
  value.includes('\u000f') && /^[ \t\u3000]*\r$/u.test(value.replaceAll('\u000f', ''));

function lineOf(p: PlanParagraph): Line {
  const visible = p.text.replace(/\r$/u, '');
  const nbspOnly = visible.length > 0 && /^[ \t\u3000\u00a0]*$/u.test(visible) && !/^[ \t\u3000]*$/u.test(visible);
  const kind: LineKind = p.inTable || p.text.includes('\u0007') || !p.text.endsWith('\r') || visible.includes('\r')
    || markerOnly(p.text) || nbspOnly
    ? 'barrier' : BLANK.test(p.text) ? 'blank' : 'text';
  return { kind, text: visible.trim(), visible, numbered: p.numbered || p.numberingUnknown === true };
}

interface Block { bodyEnd: number; gap: number[]; first: number; last: number; inner: number[]; closing: number[]; closingTooMany: boolean }

/** Signature blocks anchored on 成文日期 lines (port of `findBlocks`). */
function findBlocks(lines: Line[]): Block[] {
  const blocks: Block[] = [];
  const gapAbove = (from: number): number[] => {
    const gap: number[] = [];
    for (let at = from; at >= 0 && lines[at]!.kind === 'blank' && gap.length < 3; at -= 1) gap.push(at);
    return gap;
  };
  const gapBelow = (from: number): number[] => {
    const gap: number[] = [];
    for (let at = from; at < lines.length && lines[at]!.kind === 'blank' && gap.length < 3; at += 1) gap.push(at);
    return gap;
  };
  for (let date = 0; date < lines.length; date += 1) {
    const line = lines[date]!;
    if (line.kind !== 'text' || !isDateLine(line.text)) continue;
    const inner: number[] = [];
    let first = date;
    let found = 0;
    while (found < 2) {
      const gap = gapAbove(first - 1);
      const at = first - 1 - gap.length;
      if (gap.length > 2 || at < 0 || lines[at]!.kind !== 'text' || !isSignatureCandidate(lines[at]!.text)) break;
      inner.push(...gap);
      first = at;
      found += 1;
    }
    if (found === 0) continue;
    const gap: number[] = [];
    let bodyEnd = first - 1;
    while (bodyEnd >= 0 && lines[bodyEnd]!.kind === 'blank') { gap.push(bodyEnd); bodyEnd -= 1; }
    if (bodyEnd < 0 || lines[bodyEnd]!.kind !== 'text') continue;
    let last = date;
    for (;;) {
      const below = gapBelow(last + 1);
      const at = last + 1 + below.length;
      if (below.length > 2 || at >= lines.length || lines[at]!.kind !== 'text' || !isNoteLine(lines[at]!.text)) break;
      inner.push(...below);
      last = at;
    }
    const closing: number[] = [];
    let closingTooMany = false;
    if (isClosingLine(lines[bodyEnd]!.text)) {
      let above = bodyEnd - 1;
      while (above >= 0 && lines[above]!.kind === 'blank' && closing.length < 3) { closing.push(above); above -= 1; }
      if (above >= 0 && lines[above]!.kind === 'blank') { closing.length = 0; closingTooMany = true; }
      else if (above < 0 || lines[above]!.kind !== 'text') closing.length = 0;
    }
    blocks.push({ bodyEnd, gap: gap.reverse(), first, last, inner: inner.sort((a, b) => a - b), closing, closingTooMany });
  }
  return blocks;
}

export function planTextEdits(paragraphs: readonly PlanParagraph[]): TextPlan {
  const lines = paragraphs.map(lineOf);
  const lastIndex = paragraphs.length - 1;
  const deletions = new Set<number>();
  const inserts = new Map<number, number>();
  const joins = new Map<number, number>();
  const charEdits = new Map<number, { from: number; to: number }[]>();
  const charReplaces = new Map<number, { offset: number; to: string }[]>();
  const summary: TextPlanSummary = {
    titleBlanks: 0, titleGapInserted: 0, titleGapRemoved: 0, closingBlanks: 0, signatureBlanksRemoved: 0, signatureMarksInserted: 0,
    signatureBlocks: { found: 0, compliant: 0, skipped: 0 },
    attachmentBlanksRemoved: 0, attachmentLeadJoined: 0, widthFixes: 0,
    trimmedLines: 0, leadingCleared: 0,
  };
  const deletable = (at: number) => lines[at]!.kind === 'blank' && !lines[at]!.numbered && at !== lastIndex;

  // 1. Blank paragraphs before the document title.
  const title = titleExtent(lines);
  const leading = title?.first ?? 0;
  if (leading > 0 && Array.from({ length: leading }, (_, at) => at).every(deletable)) {
    for (let at = 0; at < leading; at += 1) deletions.add(at);
    summary.titleBlanks = leading;
  }

  // 2. Signature blocks: closing-phrase gap, inner blank lines, 3 lines above the signature.
  for (const block of findBlocks(lines)) {
    summary.signatureBlocks.found += 1;
    const extra = block.gap.length > 3 ? block.gap.slice(3) : [];
    const deletes = [...block.closing, ...block.inner, ...extra];
    const missing = block.gap.length < 3 ? 3 - block.gap.length : 0;
    const regionStart = block.closing.at(-1) ?? block.bodyEnd;
    const region = lines.slice(regionStart, block.last + 1);
    const allowed = deletes.every(deletable) && region.every((line) => line.kind !== 'barrier')
      && !lines[block.first]!.numbered;
    if (block.closingTooMany) { summary.signatureBlocks.skipped += 1; continue; }
    if (!allowed) { summary.signatureBlocks.skipped += 1; continue; }
    if (deletes.length === 0 && missing === 0) { summary.signatureBlocks.compliant += 1; continue; }
    for (const at of deletes) deletions.add(at);
    summary.closingBlanks += block.closing.length;
    summary.signatureBlanksRemoved += block.inner.length + extra.length;
    if (missing > 0) {
      inserts.set(block.first, missing);
      summary.signatureMarksInserted += missing;
    }
  }

  // 2b. Exactly one blank line below the title (after the signature step so a shared paragraph is left alone).
  if (title !== undefined) {
    const gap: number[] = [];
    while (lines[title.last + 1 + gap.length]?.kind === 'blank') gap.push(title.last + 1 + gap.length);
    const next = title.last + 1 + gap.length;
    const following = lines[next];
    const extra = gap.slice(1);
    const untouched = gap.every((at) => !deletions.has(at)) && !inserts.has(next);
    if (following?.kind === 'text' && untouched) {
      if (gap.length === 0 && !following.numbered) {
        // The new mark goes at the start of the next paragraph so the blank line takes its (body) format.
        inserts.set(next, 1);
        summary.titleGapInserted = 1;
      } else if (extra.length > 0 && extra.every(deletable)) {
        for (const at of extra) deletions.add(at);
        summary.titleGapRemoved = extra.length;
      }
    }
  }

  // 2c. Blank lines between attachment items (2.1.67 + B-04): remove blanks between “附件：” and sequential “N.” lines.
  for (let i = 0; i < lines.length; i += 1) {
    const lead = lines[i]!;
    if (lead.kind !== 'text' || !/^附件[:：]/u.test(lead.text)) continue;
    let next = nextAttachment(lead.text);
    let j = i + 1;
    const gaps: number[] = [];
    let regionEnd = i;
    while (next !== undefined) {
      let k = j;
      while (k < lines.length && lines[k]!.kind === 'blank') k += 1;
      const item = lines[k];
      if (item === undefined || item.kind !== 'text' || attachmentOrdinal(item.text) !== next) break;
      for (let b = j; b < k; b += 1) gaps.push(b);
      if (k > j) regionEnd = k;
      next += 1;
      j = k + 1;
    }
    if (gaps.length === 0) continue;
    const regionOk = lines.slice(i, regionEnd + 1).every((line) => line.kind !== 'barrier')
      && gaps.every((at) => deletable(at) && !deletions.has(at) && !inserts.has(at));
    if (!regionOk) continue;
    for (const at of gaps) deletions.add(at);
    summary.attachmentBlanksRemoved += gaps.length;
  }

  // 2d. Join standalone “附件：” with its immediately following “1.” line (2.1.67 + B-17).
  for (let i = 0; i < lines.length; i += 1) {
    const lead = lines[i]!;
    if (lead.kind !== 'text' || lead.numbered || !/^附件[:：]$/u.test(lead.text) || deletions.has(i)) continue;
    let nextAt = i + 1;
    while (nextAt < lines.length && deletions.has(nextAt)) nextAt += 1;
    const nextLine = lines[nextAt];
    if (nextLine === undefined || nextLine.kind !== 'text' || nextLine.numbered || inserts.has(nextAt)) continue;
    if (!/^[0-9０-９]+[.．](?![0-9０-９])/u.test(nextLine.text)) continue;
    const firstChar = nextLine.text.charCodeAt(0);
    if (Number.isNaN(firstChar) || (firstChar >= 0xd800 && firstChar <= 0xdfff)) continue;
    joins.set(i, nextAt);
    summary.attachmentLeadJoined += 1;
  }

  // 3. Trailing (and for the date line, leading) spaces of the signature lines.
  const trimTargets = new Map<number, 'date' | 'trailing'>();
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.kind !== 'text') continue;
    if (isNoteLine(line.text)) trimTargets.set(at, 'trailing');
    if (!isDateLine(line.text)) continue;
    trimTargets.set(at, 'date');
    let first = at;
    for (let found = 0; found < 2; found += 1) {
      let above = first - 1;
      while (above >= 0 && lines[above]!.kind === 'blank' && first - 1 - above < 3) above -= 1;
      if (first - 1 - above > 2 || above < 0 || lines[above]!.kind !== 'text' || !isSignatureCandidate(lines[above]!.text)) break;
      trimTargets.set(above, 'trailing');
      first = above;
    }
  }
  const addChars = (at: number, from: number, to: number) => {
    if (to <= from) return;
    charEdits.set(at, [...(charEdits.get(at) ?? []), { from, to }]);
  };
  for (const [at, mode] of trimTargets) {
    const text = lines[at]!.visible;
    let lead = 0;
    if (mode === 'date') while (lead < text.length && TRIM_SPACE.test(text[lead]!)) lead += 1;
    let trail = 0;
    while (trail < text.length - lead && TRIM_SPACE.test(text[text.length - 1 - trail]!)) trail += 1;
    if (lead === 0 && trail === 0) continue;
    addChars(at, text.length - trail, text.length);
    addChars(at, 0, lead);
    summary.trimmedLines += 1;
  }

  // 4. Leading spaces of every other non-numbered text paragraph.
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.kind !== 'text' || line.numbered || trimTargets.get(at) === 'date') continue;
    const match = LEADING_SPACE_SPAN.exec(line.visible);
    if (match === null) continue;
    addChars(at, 0, match[1]!.length);
    summary.leadingCleared += 1;
  }

  // 5. Full-width / half-width punctuation and digits on ordinary text lines (2.1.67 + B-16).
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.kind !== 'text') continue;
    const fixes = widthFixes(line.visible);
    if (fixes.length === 0) continue;
    charReplaces.set(at, fixes.map((fix) => ({ offset: fix.at, to: fix.to })));
    summary.widthFixes += fixes.length;
  }

  // Execution order: bottom-up; within a paragraph, character edits right to left, then join-next, then inserted marks.
  const edits: TextEdit[] = [];
  for (let at = paragraphs.length - 1; at >= 0; at -= 1) {
    if (deletions.has(at)) { edits.push({ kind: 'delete-paragraph', at }); continue; }
    const deletes = [...new Map((charEdits.get(at) ?? []).map((edit) => [`${edit.from}-${edit.to}`, edit])).values()]
      .map((edit): TextEdit => ({ kind: 'delete-chars', at, from: edit.from, to: edit.to }));
    const replaces = (charReplaces.get(at) ?? [])
      .map((fix): TextEdit => ({ kind: 'replace-char', at, offset: fix.offset, to: fix.to }));
    const intra = [...deletes, ...replaces].sort((a, b) => {
      const posA = a.kind === 'delete-chars' ? a.from : a.kind === 'replace-char' ? a.offset : 0;
      const posB = b.kind === 'delete-chars' ? b.from : b.kind === 'replace-char' ? b.offset : 0;
      return posB - posA;
    });
    for (const edit of intra) edits.push(edit);
    const joinTarget = joins.get(at);
    if (joinTarget !== undefined) edits.push({ kind: 'join-next', at, nextOriginalAt: joinTarget });
    const count = inserts.get(at);
    if (count !== undefined) edits.push({ kind: 'insert-marks', at, count });
  }
  return { edits, expectedTexts: applyPlan(paragraphs.map((p) => p.text), edits), summary };
}

/** Paragraph texts after applying edits in plan order (used for verification). */
export function applyPlan(texts: readonly string[], edits: readonly TextEdit[]): string[] {
  const result = [...texts];
  for (const edit of edits) {
    if (edit.kind === 'delete-paragraph') result.splice(edit.at, 1);
    else if (edit.kind === 'insert-marks') result.splice(edit.at, 0, ...Array.from({ length: edit.count }, () => '\r'));
    else if (edit.kind === 'replace-char') {
      result[edit.at] = result[edit.at]!.slice(0, edit.offset) + edit.to + result[edit.at]!.slice(edit.offset + 1);
    } else if (edit.kind === 'join-next') {
      result[edit.at] = result[edit.at]!.replace(/\r$/u, '') + result[edit.at + 1]!;
      result.splice(edit.at + 1, 1);
    } else result[edit.at] = result[edit.at]!.slice(0, edit.from) + result[edit.at]!.slice(edit.to);
  }
  return result;
}
