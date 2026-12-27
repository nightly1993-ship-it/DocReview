/**
 * Format-only layout apply for the WPS desktop add-in (D3).
 *
 * Roles follow the extension's apply path (`src/wps/one-shot-layout-apply.ts`):
 * the first non-numbered text paragraph is the 公文标题, then title
 * continuations, the recipient line, 成文日期, contact line, signature (right
 * indent centred on the date) and ordinal headings; the targets are the
 * baselines of the live check (`live-rules.ts`), so the automatic re-check
 * after apply measures what was written. Only allowlisted format properties
 * and PageSetup are written; the document text must read back identical.
 * Steps that change text (blank lines, leading/trailing spaces) are not done
 * here and stay as findings for manual work. Tables and paragraphs with an
 * unrecognised automatic number are skipped.
 */

import { activeDocument, documentIdentity, visibleParagraphIndices } from '../host/document-host';
import type { WpsRuntime } from '../host/wps-runtime';
import { planTextEdits, type TextPlanSummary } from './text-plan';
import {
  attachmentIndent,
  attachmentOrdinal,
  endsWithDocumentType,
  FULL_LABEL,
  heading,
  headingSplitAt,
  isClosingLine,
  isDateLine,
  isNoteLine,
  isRecipientText,
  isSignatureCandidate,
  isTableCaption,
  isTitleContinuation,
  nextAttachment,
  signatureTarget,
  type Kind,
  type LayoutParagraphInput,
} from './live-rules';

export type ApplyRole =
  | { kind: Exclude<Kind, 'unknown'>; rightChars?: number; hanging?: { left: number; first: number } }
  | { kind: 'blank' }
  | { kind: 'skip'; reason: 'table' | 'unknown-number' | 'empty' | 'content-control' };

const roleLine = (value: string): string => value.replace(/[\r\n]+/gu, ' ').trim();

/** Apply-path roles (see module comment); pure so it can be tested on paragraph inputs. */
export function classifyForApply(paragraphs: readonly LayoutParagraphInput[]): ApplyRole[] {
  let titleDetected = false;
  let recipientWindowOpen = false;
  let lastTitleIndex = -2;
  let lastTitleText = '';
  let titleContinuations = 0;
  let attachmentList = false;
  let attachmentNext: number | undefined;
  let nonEmptyCount = 0;
  const textAt = (index: number): string | undefined => {
    const p = paragraphs[index];
    return p === undefined || p.inTable ? undefined : p.text;
  };
  return paragraphs.map((p, index): ApplyRole => {
    if (p.inTable || p.text.includes('\u0007')) {
      attachmentList = false;
      return { kind: 'skip', reason: 'table' };
    }
    if (p.text.trim() === '') {
      attachmentList = false;
      return /^[ \t\u3000]*\r$/u.test(p.text) ? { kind: 'blank' } : { kind: 'skip', reason: 'empty' };
    }
    const text = p.text;
    const trimmed = roleLine(text);
    const prevNonEmpty = nonEmptyCount;
    nonEmptyCount += 1;
    if (p.listLabel !== undefined) {
      attachmentList = false;
      attachmentNext = undefined;
      const label = p.listLabel.trim();
      const kind = p.listLabel.length <= 64 && FULL_LABEL.test(label) ? heading(label) : undefined;
      return kind === undefined ? { kind: 'skip', reason: 'unknown-number' } : { kind };
    }
    if (p.numberingUnknown === true) {
      attachmentList = false;
      attachmentNext = undefined;
      return { kind: 'skip', reason: 'unknown-number' };
    }
    const isAttachmentItem = (attachmentList || (attachmentNext !== undefined && attachmentOrdinal(trimmed) === attachmentNext))
      && heading(trimmed) === 'h3';
    const isAttachmentLead = prevNonEmpty > 0 && /^附件[:：]/u.test(trimmed);
    if (isAttachmentItem || isAttachmentLead) {
      attachmentList = true;
      attachmentNext = nextAttachment(trimmed);
      const hanging = attachmentIndent(text, isAttachmentLead);
      return hanging === undefined ? { kind: 'attachment' } : { kind: 'attachment', hanging };
    }
    attachmentList = false;
    attachmentNext = undefined;
    const ordinal = heading(trimmed) !== undefined;
    if (!titleDetected && !ordinal && !isDateLine(text) && !isNoteLine(text) && !isRecipientText(trimmed) && !isClosingLine(text)) {
      titleDetected = true;
      recipientWindowOpen = true;
      lastTitleIndex = index;
      lastTitleText = text;
      return { kind: 'title' };
    }
    if (!ordinal && index === lastTitleIndex + 1 && titleContinuations < 2 && isTitleContinuation(lastTitleText, text)) {
      const next = textAt(index + 1);
      const continues = endsWithDocumentType(text) ||
        (titleContinuations === 0 && next !== undefined && isTitleContinuation(text, next) && endsWithDocumentType(next));
      if (continues) {
        titleContinuations += 1;
        lastTitleIndex = index;
        lastTitleText = text;
        return { kind: 'title' };
      }
    }
    if (titleDetected && recipientWindowOpen && !ordinal && trimmed.length >= 2 && isRecipientText(trimmed)) {
      recipientWindowOpen = false;
      return { kind: 'recipient' };
    }
    if (isDateLine(text)) return { kind: 'date', rightChars: 4 };
    if (!ordinal && isNoteLine(text)) return { kind: 'note' };
    if (!ordinal && prevNonEmpty > 0 && isTableCaption(text)) return { kind: 'caption' };
    if (!ordinal && titleDetected && isSignatureCandidate(text)) {
      const next = textAt(index + 1);
      const date = next !== undefined && isDateLine(next) ? next
        : next !== undefined && isSignatureCandidate(next) && textAt(index + 2) !== undefined && isDateLine(textAt(index + 2)!) ? textAt(index + 2)
        : undefined;
      if (date !== undefined) return { kind: 'signature', rightChars: signatureTarget(text, date) / 100 };
    }
    return { kind: heading(trimmed) ?? 'body' };
  });
}

export interface ApplyTarget {
  eastFont: string;
  sizePt: number;
  /** WdParagraphAlignment: 0 left, 1 centre, 2 right, 3 justify. */
  alignment: number;
  firstLineChars: number;
  bold?: boolean;
  rightChars?: number;
  hanging?: { left: number; first: number };
}

/** Live-check baselines per role (live-rules.ts). */
export function targetFor(role: { kind: Exclude<Kind, 'unknown'>; rightChars?: number; hanging?: { left: number; first: number } }): ApplyTarget {
  const eastFont = role.kind === 'title' ? '方正小标宋简体' : role.kind === 'h1' ? '黑体' : role.kind === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
  const alignment = role.kind === 'title' || role.kind === 'caption' ? 1 : role.kind === 'date' || role.kind === 'signature' ? 2 : 3;
  const firstLineChars = ['title', 'recipient', 'date', 'signature', 'caption'].includes(role.kind) || role.hanging !== undefined ? 0 : 2;
  const bold = role.kind === 'h3' ? true : role.kind === 'h1' || role.kind === 'h2' ? false : undefined;
  return {
    eastFont, sizePt: role.kind === 'title' ? 22 : 16, alignment, firstLineChars,
    ...(bold === undefined ? {} : { bold }),
    ...(role.rightChars === undefined ? {} : { rightChars: role.rightChars }),
    ...(role.hanging === undefined ? {} : { hanging: role.hanging }),
  };
}

/** A4 and GB/T 9704 margins in points (210×297 mm; top 37, bottom 35, left 28, right 26 mm). */
const PT_PER_MM = 72 / 25.4;
const PAGE = {
  PageWidth: 210 * PT_PER_MM, PageHeight: 297 * PT_PER_MM,
  TopMargin: 37 * PT_PER_MM, BottomMargin: 35 * PT_PER_MM, LeftMargin: 28 * PT_PER_MM, RightMargin: 26 * PT_PER_MM,
} as const;

export type ApplyStatus = 'applied' | 'refused' | 'failed' | 'uncertain';

export interface TextPhaseResult {
  /**
   * done: edits written and verified; none: nothing to change; skipped: preconditions failed, nothing
   * written; failed: a write was rejected or read back wrong; uncertain: the final comparison failed.
   */
  status: 'done' | 'none' | 'skipped' | 'failed' | 'uncertain';
  reason?: 'structure' | 'text-mismatch';
  summary: TextPlanSummary;
}

export interface ApplyResult {
  status: ApplyStatus;
  /** Text-changing steps (blank lines, spaces) run before the format writes. */
  text?: TextPhaseResult;
  /** Why nothing was written ('refused') or where writing stopped ('failed'). */
  reason?: 'no-document' | 'too-many' | 'unreadable' | 'write-error' | 'text-changed' | 'numbering-changed';
  paragraphs: number;
  blanks: number;
  sections: number;
  skipped: { table: number; unknownNumber: number; contentControl?: number };
  /** Run-in heading paragraphs whose heading sub-range could not be safely isolated. */
  headingSpansSkipped?: number;
  /** List levels whose number font was set to the heading font at 16 pt, and levels that could not be. */
  numberFonts?: { written: number; failed: number };
  ms: number;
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
/** Assigns one allowlisted property; throws if WPS rejects it. */
const assign = (target: unknown, key: string, value: unknown): void => {
  if (target === null || typeof target !== 'object') throw new Error(`missing ${key} holder`);
  (target as Obj)[key] = value;
};

function writeParagraphSpacing(format: unknown): void {
  assign(format, 'LineSpacingRule', 4); // wdLineSpaceExactly
  assign(format, 'LineSpacing', 28);
  assign(format, 'SpaceBefore', 0);
  assign(format, 'SpaceAfter', 0);
  assign(format, 'LineUnitBefore', 0);
  assign(format, 'LineUnitAfter', 0);
  assign(format, 'SpaceBeforeAuto', false);
  assign(format, 'SpaceAfterAuto', false);
  assign(format, 'WidowControl', false);
}

function writeFontColorBlack(font: unknown): void {
  const color = get(font, 'Color');
  if (color !== undefined && color !== 0 && color !== -16777216 && color !== 0xff000000) {
    assign(font, 'Color', 0);
  }
}

function writeParagraph(paragraph: unknown, target: ApplyTarget): void {
  const range = get(paragraph, 'Range');
  const format = get(paragraph, 'Format') ?? get(range, 'ParagraphFormat');
  const font = get(range, 'Font');
  assign(font, 'NameFarEast', target.eastFont);
  assign(font, get(font, 'NameAscii') === undefined ? 'Name' : 'NameAscii', target.eastFont);
  assign(font, 'Size', target.sizePt);
  assign(font, 'Spacing', 0);
  assign(font, 'Scaling', 100);
  writeFontColorBlack(font);
  if (target.bold !== undefined) assign(font, 'Bold', target.bold);
  assign(format, 'Alignment', target.alignment);
  if (target.hanging !== undefined) {
    assign(format, 'CharacterUnitLeftIndent', 0);
    assign(format, 'CharacterUnitFirstLineIndent', 0);
    assign(format, 'LeftIndent', target.hanging.left * 16);
    assign(format, 'FirstLineIndent', target.hanging.first * 16);
  } else {
    assign(format, 'CharacterUnitFirstLineIndent', target.firstLineChars);
    if (target.firstLineChars === 0) assign(format, 'FirstLineIndent', 0);
  }
  if (target.rightChars !== undefined) assign(format, 'CharacterUnitRightIndent', target.rightChars);
  writeParagraphSpacing(format);
}

/**
 * Desktop addition (the extension does not touch numbers): the list level of every heading-numbered
 * paragraph gets that heading's font at 16 pt, so the number no longer depends on the paragraph mark.
 * WPS hands out `ListFormat.ListTemplate` as a copy, so the changed copy is applied back to the whole
 * list without joining it to the previous one; the level is then re-read through a fresh `ListFormat`. Every
 * number label must read the same afterwards, otherwise the apply stops as unprovable. A level that
 * does not take the font is counted, not fatal (the re-check shows it). Text is untouched.
 */
function writeNumberFonts(paragraphs: unknown, read: readonly ApplyParagraph[], roles: readonly ApplyRole[]):
  { written: number; failed: number; labelsChanged: boolean } {
  const outcome = { written: 0, failed: 0, labelsChanged: false };
  const numbered = read.flatMap((item, index) => (item.input.listLabel === undefined ? [] : [index]));
  const listOf = (index: number) => get(get(call(paragraphs, 'Item', read[index]!.index), 'Range'), 'ListFormat');
  const labels = () => numbered.map((index) => String(get(listOf(index), 'ListString'))).join('\u0000');
  const before = labels();
  for (const [index, role] of roles.entries()) {
    if (read[index]!.input.listLabel === undefined
      || (role.kind !== 'h1' && role.kind !== 'h2' && role.kind !== 'h3' && role.kind !== 'h4')) continue;
    const target = targetFor(role);
    const levelFont = (list: unknown, template = get(list, 'ListTemplate')) =>
      get(call(get(template, 'ListLevels'), 'Item', get(list, 'ListLevelNumber')), 'Font');
    const fits = (font: unknown) => get(font, 'NameFarEast') === target.eastFont && get(font, 'NameAscii') === target.eastFont
      && Number(get(font, 'Size')) === target.sizePt;
    try {
      const range = get(call(paragraphs, 'Item', read[index]!.index), 'Range');
      const controls = get(range, 'ContentControls');
      if (controls !== undefined && Number(get(controls, 'Count')) !== 0) { outcome.failed += 1; continue; }
      const list = listOf(index);
      if (fits(levelFont(list))) continue;
      const template = get(list, 'ListTemplate');
      const font = levelFont(list, template);
      if (font === undefined || font === null || typeof get(list, 'ApplyListTemplate') !== 'function') { outcome.failed += 1; continue; }
      assign(font, 'Name', target.eastFont);
      assign(font, 'NameAscii', target.eastFont);
      assign(font, 'NameFarEast', target.eastFont);
      assign(font, 'Size', target.sizePt);
      // The list's own template, whole list, not joined to the list before it: joining renumbers a
      // separate list (WPS test: a list starting at 三 became 二); its own start value keeps the labels.
      call(list, 'ApplyListTemplate', template, false, 0);
      if (fits(levelFont(listOf(index)))) outcome.written += 1;
      else outcome.failed += 1;
    } catch {
      outcome.failed += 1;
    }
    if (labels() !== before) {
      outcome.labelsChanged = true;
      return outcome;
    }
  }
  return outcome;
}

export const MAX_APPLY_PARAGRAPHS = 5000;
/** Contiguous paragraphs with the same target are written as one Range, up to this many. */
export const MAX_GROUP_PARAGRAPHS = 200;

interface ApplyParagraph {
  /** 1-based index in `Paragraphs` (deleted tracked paragraphs are skipped, so it can run ahead of the position). */
  index: number;
  input: LayoutParagraphInput;
  inContentControl?: boolean;
  start?: number;
  end?: number;
}

/** What classification needs: text, table signal, automatic number label and story bounds. Formats are not read. */
function readApplyParagraph(paragraph: unknown, index: number): ApplyParagraph {
  const range = get(paragraph, 'Range');
  const text = get(range, 'Text');
  const tables = Number(get(get(range, 'Tables'), 'Count'));
  const controls = get(range, 'ContentControls');
  const inContentControl = controls !== undefined && Number(get(controls, 'Count')) !== 0;
  const list = get(range, 'ListFormat');
  const listType = Number(get(list, 'ListType'));
  const listString = get(list, 'ListString');
  const start = Number(get(range, 'Start'));
  const end = Number(get(range, 'End'));
  const inTable = !Number.isSafeInteger(tables) || tables > 0;
  const validListType = Number.isFinite(listType) && listType !== 9999999;
  const numbered = validListType && listType !== 0;
  const numberingUnknown = !inTable && !validListType;
  return {
    index,
    input: {
      text: typeof text === 'string' ? text : '',
      inTable,
      props: {},
      runs: [],
      ...(numbered ? { listLabel: typeof listString === 'string' ? listString : '' } : {}),
      ...(numberingUnknown ? { numberingUnknown: true } : {}),
    },
    ...(inContentControl ? { inContentControl: true } : {}),
    ...(Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start ? { start, end } : {}),
  };
}

type TextPhaseOutcome = TextPhaseResult;

/**
 * Executes the text plan bottom-up. Every edited paragraph is prechecked before the first write
 * (text as read, no field / content control / table); then each edit re-reads its paragraph,
 * writes, and checks the paragraph count and text. Finally every paragraph text must equal the plan.
 */
function runTextPhase(document: unknown, paragraphs: unknown, read: readonly ApplyParagraph[]): TextPhaseOutcome {
  const plan = planTextEdits(read.map((item) => ({
    text: item.input.text,
    inTable: item.input.inTable,
    numbered: item.input.listLabel !== undefined,
    ...(item.input.numberingUnknown === true ? { numberingUnknown: true } : {}),
  })));
  if (plan.edits.length === 0) return { status: 'none', summary: plan.summary };
  // Positions count visible paragraphs only: a paragraph deleted with track changes on stays in
  // `Paragraphs` but reads ''. Re-listed after every edit.
  let shown = visibleParagraphIndices(paragraphs) ?? [];
  const item = (index: number) => call(paragraphs, 'Item', shown[index] ?? -1);
  const textOf = (index: number) => String(get(get(item(index), 'Range'), 'Text'));
  const count = () => {
    shown = visibleParagraphIndices(paragraphs) ?? [];
    return shown.length;
  };
  const trackChanges = get(document, 'TrackRevisions') === true;
  const touched = [...new Set(plan.edits.flatMap((edit) => (edit.kind === 'join-next' ? [edit.at, edit.nextOriginalAt] : [edit.at])))];
  for (const at of touched) {
    if (shown[at] !== read[at]!.index) return { status: 'skipped', reason: 'text-mismatch', summary: plan.summary };
    const range = get(item(at), 'Range');
    const text = String(get(range, 'Text'));
    if (text !== read[at]!.input.text) return { status: 'skipped', reason: 'text-mismatch', summary: plan.summary };
    const structure = ['Fields', 'ContentControls', 'Tables'].map((key) => Number(get(get(range, key), 'Count')));
    const start = Number(get(range, 'Start'));
    // Deleted revision text inside the paragraph would shift the character positions used below.
    if (structure.some((value) => value !== 0) || !Number.isSafeInteger(start) || Number(get(range, 'End')) - start !== text.length) {
      return { status: 'skipped', reason: 'structure', summary: plan.summary };
    }
  }
  if (trackChanges) {
    for (const edit of plan.edits) {
      if (edit.kind !== 'join-next') continue;
      const ownRange = get(item(edit.at), 'Range');
      const nextRange = get(item(edit.nextOriginalAt), 'Range');
      const nextHasOtherEdit = plan.edits.some((other) => other !== edit && other.at === edit.nextOriginalAt);
      if (nextHasOtherEdit || Number(get(nextRange, 'Start')) !== Number(get(ownRange, 'End'))) {
        return { status: 'skipped', reason: 'structure', summary: plan.summary };
      }
    }
  }
  const current = read.map((entry) => entry.input.text);
  try {
    for (const edit of plan.edits) {
      count();
      const range = get(item(edit.at), 'Range');
      const text = String(get(range, 'Text'));
      if (text !== current[edit.at]) return { status: 'failed', summary: plan.summary };
      const start = Number(get(range, 'Start'));
      const end = Number(get(range, 'End'));
      const before = count();
      if (edit.kind === 'delete-paragraph') {
        assign(call(document, 'Range', start, end), 'Text', '');
        current.splice(edit.at, 1);
        if (count() !== before - 1 || (edit.at < current.length && textOf(edit.at) !== current[edit.at])) return { status: 'failed', summary: plan.summary };
      } else if (edit.kind === 'delete-chars') {
        const target = call(document, 'Range', start + edit.from, start + edit.to);
        if (String(get(target, 'Text')) !== text.slice(edit.from, edit.to)) return { status: 'failed', summary: plan.summary };
        assign(target, 'Text', '');
        current[edit.at] = text.slice(0, edit.from) + text.slice(edit.to);
        if (count() !== before || textOf(edit.at) !== current[edit.at]) return { status: 'failed', summary: plan.summary };
      } else if (edit.kind === 'replace-char') {
        const target = call(document, 'Range', start + edit.offset, start + edit.offset + 1);
        if (String(get(target, 'Text')) !== text[edit.offset]) return { status: 'failed', summary: plan.summary };
        assign(target, 'Text', edit.to);
        current[edit.at] = text.slice(0, edit.offset) + edit.to + text.slice(edit.offset + 1);
        if (count() !== before || textOf(edit.at) !== current[edit.at]) return { status: 'failed', summary: plan.summary };
      } else if (edit.kind === 'join-next') {
        const nextText = current[edit.at + 1];
        if (nextText === undefined || !text.endsWith('\r') || nextText.length < 2) return { status: 'failed', summary: plan.summary };
        if (Number(get(get(item(edit.at + 1), 'Range'), 'Start')) !== end) return { status: 'failed', summary: plan.summary };
        const firstChar = nextText[0]!;
        const target = call(document, 'Range', end - 1, end + 1);
        if (String(get(target, 'Text')) !== `\r${firstChar}`) return { status: 'failed', summary: plan.summary };
        assign(target, 'Text', firstChar);
        current[edit.at] = text.slice(0, -1) + nextText;
        current.splice(edit.at + 1, 1);
        if (count() !== before - 1 || textOf(edit.at) !== current[edit.at]) return { status: 'failed', summary: plan.summary };
      } else {
        assign(call(document, 'Range', start, start), 'Text', '\r'.repeat(edit.count));
        current.splice(edit.at, 0, ...Array.from({ length: edit.count }, () => '\r'));
        if (count() !== before + edit.count || textOf(edit.at + edit.count) !== current[edit.at + edit.count]
          || Array.from({ length: edit.count }, (_, k) => textOf(edit.at + k)).some((value) => value !== '\r')) {
          return { status: 'failed', summary: plan.summary };
        }
      }
    }
  } catch {
    return { status: 'failed', summary: plan.summary };
  }
  const total = count();
  if (total !== plan.expectedTexts.length || plan.expectedTexts.some((expected, index) => textOf(index) !== expected)) {
    return { status: 'uncertain', summary: plan.summary };
  }
  return { status: 'done', summary: plan.summary };
}

export async function applyDesktopLayout(runtime: WpsRuntime | null, options: { now?: () => number; pause?: () => Promise<void> } = {}): Promise<ApplyResult> {
  const now = options.now ?? (() => performance.now());
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const began = now();
  const result: ApplyResult = { status: 'refused', paragraphs: 0, blanks: 0, sections: 0, skipped: { table: 0, unknownNumber: 0 }, ms: 0 };
  const finish = (status: ApplyStatus, reason?: ApplyResult['reason']): ApplyResult =>
    ({ ...result, status, ...(reason === undefined ? {} : { reason }), ms: Math.round(now() - began) });

  const document = runtime === null ? null : activeDocument(runtime);
  if (runtime === null || document === null) return finish('refused', 'no-document');
  let identity: string | null;
  let before: string;
  let paragraphs: unknown;
  let total: number;
  try {
    identity = documentIdentity(document);
    before = String(document.Content.Text);
    paragraphs = get(document, 'Paragraphs');
    total = Number(get(paragraphs, 'Count'));
    if (!Number.isSafeInteger(total) || total < 1) return finish('refused', 'unreadable');
    if (total > MAX_APPLY_PARAGRAPHS) return finish('refused', 'too-many');
  } catch {
    return finish('refused', 'unreadable');
  }

  let read: ApplyParagraph[] = [];
  let slice = now();
  // With track changes on, WPS records every write below as a revision; deleted paragraphs are skipped.
  const readAll = async () => {
    const shown = visibleParagraphIndices(paragraphs);
    if (shown === null) throw new Error('paragraphs unreadable');
    const items: ApplyParagraph[] = [];
    for (const index of shown) {
      if (now() - slice > 40) { await pause(); slice = now(); }
      items.push(readApplyParagraph(call(paragraphs, 'Item', index), index));
    }
    return items;
  };
  try {
    read = await readAll();
  } catch {
    return finish('refused', 'unreadable');
  }

  const application = runtime.WpsApplication() as unknown;
  const undo = get(application, 'UndoRecord');
  try { call(undo, 'StartCustomRecord', 'DocReview 套用标准格式'); } catch { /* optional grouping */ }
  // Suppress repaint during the bulk write when WPS exposes ScreenUpdating; always restored.
  const screenUpdating = get(application, 'ScreenUpdating');
  if (screenUpdating === true) { try { assign(application, 'ScreenUpdating', false); } catch { /* optional */ } }
  const restoreScreen = () => { if (screenUpdating === true) { try { assign(application, 'ScreenUpdating', true); } catch { /* ignore */ } } };
  const endRecord = () => { try { call(undo, 'EndCustomRecord'); } catch { /* ignore */ } restoreScreen(); };

  // Text-changing steps first (bottom-up), then re-read the changed structure for the format writes.
  const text = runTextPhase(document, paragraphs, read);
  if (text.status === 'failed' || text.status === 'uncertain') {
    endRecord();
    return { ...finish(text.status, text.status === 'failed' ? 'write-error' : 'text-changed'), text };
  }
  result.text = text;
  if (text.status === 'done') {
    try {
      before = String(document.Content.Text);
      read = await readAll();
    } catch {
      endRecord();
      return finish('uncertain', 'text-changed');
    }
  }
  const roles = classifyForApply(read.map((item) => item.input));
  // Before the paragraph formats: re-applying a list template may bring back the level's indents.
  const numberFonts = writeNumberFonts(paragraphs, read, roles);
  result.numberFonts = { written: numberFonts.written, failed: numberFonts.failed };
  if (numberFonts.labelsChanged) {
    endRecord();
    return finish('uncertain', 'numbering-changed');
  }
  try {
    const sections = get(document, 'Sections');
    const sectionCount = Number(get(sections, 'Count'));
    for (let index = 1; Number.isSafeInteger(sectionCount) && index <= Math.min(sectionCount, 200); index += 1) {
      const setup = get(call(sections, 'Item', index), 'PageSetup');
      for (const [key, value] of Object.entries(PAGE)) {
        const current = Number(get(setup, key));
        if (!Number.isFinite(current) || Math.abs(current - value) > 0.5) assign(setup, key, Math.round(value * 100) / 100);
      }
      result.sections += 1;
    }
    // Contiguous paragraphs with one target (same role baseline, or blank) become one group.
    type Group = { key: string; role: Exclude<ApplyRole, { kind: 'skip' }>; members: number[] };
    let group: Group | null = null;
    const flush = () => {
      const current = group;
      group = null;
      if (current === null) return;
      const first = read[current.members[0]!]!;
      const last = read[current.members.at(-1)!]!;
      let target: unknown;
      if (current.members.length > 1 && first.start !== undefined && last.end !== undefined) {
        const range = call(document, 'Range', first.start, last.end);
        // The group range must hold exactly these paragraphs, no table, and no content control.
        const controls = get(range, 'ContentControls');
        if (String(get(range, 'Text')) !== current.members.map((index) => read[index]!.input.text).join('')
          || Number(get(get(range, 'Tables'), 'Count')) !== 0
          || (controls !== undefined && Number(get(controls, 'Count')) !== 0)) {
          for (const index of current.members) writeOne(index, current.role);
          return;
        }
        target = { Range: range };
      } else {
        for (const index of current.members) writeOne(index, current.role);
        return;
      }
      writeTarget(target, current.role, current.members.length);
    };
    const writeTarget = (target: unknown, role: Group['role'], count: number) => {
      if (role.kind === 'blank') {
        writeParagraphSpacing(get(target, 'Format') ?? get(get(target, 'Range'), 'ParagraphFormat'));
        result.blanks += count;
      } else {
        writeParagraph(target, targetFor(role));
        result.paragraphs += count;
      }
    };
    const writeOne = (index: number, role: Group['role'], splitAt?: number) => {
      const paragraph = call(paragraphs, 'Item', read[index]!.index);
      const pRange = get(paragraph, 'Range');
      // Re-check table and content-control signals on the live paragraph right before writing.
      const tableCount = Number(get(get(pRange, 'Tables'), 'Count'));
      if (tableCount !== 0) { result.skipped.table += 1; return; }
      const controls = get(pRange, 'ContentControls');
      if (controls !== undefined && Number(get(controls, 'Count')) !== 0) {
        result.skipped.contentControl = (result.skipped.contentControl ?? 0) + 1;
        return;
      }
      if (splitAt !== undefined && role.kind !== 'blank') {
        // Run-in heading (2.1.66): whole paragraph takes body face, heading span up to first `。` takes heading face/bold.
        const target = targetFor(role);
        writeParagraph(paragraph, { ...target, eastFont: '仿宋_GB2312', bold: false });
        const range = get(paragraph, 'Range');
        const text = read[index]!.input.text;
        const start = Number(get(range, 'Start'));
        const end = Number(get(range, 'End'));
        let spanWritten = false;
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end - start === text.length) {
          const headRange = call(document, 'Range', start, start + splitAt);
          if (String(get(headRange, 'Text')) === text.slice(0, splitAt)) {
            const headFont = get(headRange, 'Font');
            assign(headFont, 'NameFarEast', target.eastFont);
            assign(headFont, get(headFont, 'NameAscii') === undefined ? 'Name' : 'NameAscii', target.eastFont);
            writeFontColorBlack(headFont);
            if (target.bold !== undefined) assign(headFont, 'Bold', target.bold);
            spanWritten = true;
          }
        }
        if (!spanWritten) result.headingSpansSkipped = (result.headingSpansSkipped ?? 0) + 1;
        result.paragraphs += 1;
        return;
      }
      writeTarget(paragraph, role, 1);
    };
    for (const [index, role] of roles.entries()) {
      if (now() - slice > 40) { await pause(); slice = now(); }
      if (read[index]!.inContentControl === true) {
        flush();
        result.skipped.contentControl = (result.skipped.contentControl ?? 0) + 1;
        continue;
      }
      if (role.kind === 'skip') {
        flush();
        if (role.reason === 'table') result.skipped.table += 1;
        if (role.reason === 'unknown-number') result.skipped.unknownNumber += 1;
        continue;
      }
      const splitAt = role.kind === 'blank' ? undefined : headingSplitAt(role.kind, read[index]!.input.text);
      if (splitAt !== undefined) {
        flush();
        writeOne(index, role, splitAt);
        continue;
      }
      const key = role.kind === 'blank' ? 'blank' : JSON.stringify(targetFor(role));
      const previous = group === null ? undefined : read[(group as Group).members.at(-1)!];
      const contiguous = previous?.end !== undefined && read[index]!.start === previous.end;
      if (group !== null && ((group as Group).key !== key || !contiguous || (group as Group).members.length >= MAX_GROUP_PARAGRAPHS)) flush();
      if (group === null) group = { key, role, members: [index] };
      else (group as Group).members.push(index);
    }
    flush();
  } catch {
    endRecord();
    return finish('failed', 'write-error');
  }
  endRecord();

  try {
    const after = activeDocument(runtime);
    if (after === null || documentIdentity(after) !== identity || String(after.Content.Text) !== before) return finish('uncertain', 'text-changed');
  } catch {
    return finish('uncertain', 'text-changed');
  }
  return finish('applied');
}
