/**
 * Per-character probe for the layout reader (test documents only).
 *
 * Finds the first paragraph whose visible runs have an unreadable font size
 * and lists what WPS returns for each `Characters` item of that paragraph:
 * character codes, raw Size / NameFarEast, field count and story positions.
 * Refuses unless the active document is a `docreview-test-` file, because the
 * output contains the paragraph's characters.
 */

import { activeDocument, documentIdentity } from '../host/document-host';
import type { WpsRuntime } from '../host/wps-runtime';
import { readParagraph, visibleRangeOf } from '../layout/layout-reader';
import { isMockDocument } from '../model/mock-reviewer';

export interface RunProbeCharacter {
  index: number;
  codes: number[];
  size: unknown;
  nameFarEast: unknown;
  fields: unknown;
  start: unknown;
  end: unknown;
}

export type RunProbeResult =
  | { ok: false; reason: 'not-test-document' | 'no-unknown-run' | 'unreadable' }
  | { ok: true; paragraph: number; paragraphFields: unknown; characters: RunProbeCharacter[]; runs: { length: number; size: number | null }[] };

type Obj = Record<string, unknown>;
const get = (target: unknown, key: string): unknown => {
  try {
    return target !== null && typeof target === 'object' ? (target as Obj)[key] : undefined;
  } catch {
    return undefined;
  }
};
const call = (target: unknown, key: string, ...args: unknown[]): unknown => {
  try {
    const fn = get(target, key);
    return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(target, args) : undefined;
  } catch {
    return undefined;
  }
};

export function probeUnknownRuns(runtime: WpsRuntime | null, maxParagraphs = 400): RunProbeResult {
  const document = runtime === null ? null : activeDocument(runtime);
  if (document === null || !isMockDocument(documentIdentity(document))) return { ok: false, reason: 'not-test-document' };
  const paragraphs = get(document, 'Paragraphs');
  const total = Number(get(paragraphs, 'Count'));
  if (!Number.isSafeInteger(total)) return { ok: false, reason: 'unreadable' };
  for (let index = 1; index <= Math.min(total, maxParagraphs); index += 1) {
    const paragraph = call(paragraphs, 'Item', index);
    const input = readParagraph(paragraph, document);
    if (!input.runs.some((run) => run.props.font_size_normal === undefined)) continue;
    const range = get(paragraph, 'Range');
    const visible = visibleRangeOf(document, range, input.text);
    const characters = get(visible, 'Characters');
    const count = Number(get(characters, 'Count'));
    const probed: RunProbeCharacter[] = [];
    for (let k = 1; Number.isSafeInteger(count) && k <= Math.min(count, 300); k += 1) {
      const character = call(characters, 'Item', k);
      const text = get(character, 'Text');
      const font = get(character, 'Font');
      probed.push({
        index: k,
        codes: typeof text === 'string' ? [...text].map((c) => c.codePointAt(0) ?? 0) : [],
        size: get(font, 'Size'),
        nameFarEast: get(font, 'NameFarEast'),
        fields: get(get(character, 'Fields'), 'Count'),
        start: get(character, 'Start'),
        end: get(character, 'End'),
      });
    }
    return {
      ok: true,
      paragraph: index,
      paragraphFields: get(get(range, 'Fields'), 'Count'),
      characters: probed,
      runs: input.runs.map((run) => ({ length: run.content.length, size: run.props.font_size_normal ?? null })),
    };
  }
  return { ok: false, reason: 'no-unknown-run' };
}

export interface NumberingProbeParagraph {
  paragraph: number;
  listType: unknown;
  level: unknown;
  label: unknown;
  /** Font of the list level (the number's own formatting), read several ways. */
  levelFont: Record<string, unknown> | null;
  levelFontVia: 'ListLevels.Item' | 'ListLevels()' | null;
  /** Font of the paragraph mark (what an unset level font falls back to). */
  markFont: Record<string, unknown> | null;
}

export type NumberingProbeResult =
  | { ok: false; reason: 'not-test-document' | 'no-numbered-paragraph' | 'unreadable' }
  | { ok: true; paragraphs: NumberingProbeParagraph[] };

const FONT_KEYS = ['Name', 'NameFarEast', 'NameAscii', 'NameOther', 'Size', 'Bold'] as const;
function fontValues(font: unknown): Record<string, unknown> | null {
  if (font === null || typeof font !== 'object') return null;
  return Object.fromEntries(FONT_KEYS.map((key) => [key, get(font, key)]));
}

/** Numbered paragraphs of a test document: list level and what WPS reports for the number's font. */
export function probeNumbering(runtime: WpsRuntime | null, maxParagraphs = 400, maxNumbered = 12): NumberingProbeResult {
  const document = runtime === null ? null : activeDocument(runtime);
  if (document === null || !isMockDocument(documentIdentity(document))) return { ok: false, reason: 'not-test-document' };
  const paragraphs = get(document, 'Paragraphs');
  const total = Number(get(paragraphs, 'Count'));
  if (!Number.isSafeInteger(total)) return { ok: false, reason: 'unreadable' };
  const found: NumberingProbeParagraph[] = [];
  for (let index = 1; index <= Math.min(total, maxParagraphs) && found.length < maxNumbered; index += 1) {
    const range = get(call(paragraphs, 'Item', index), 'Range');
    const list = get(range, 'ListFormat');
    const listType = get(list, 'ListType');
    if (listType === 0 || listType === undefined) continue;
    const level = get(list, 'ListLevelNumber');
    const levels = get(get(list, 'ListTemplate'), 'ListLevels');
    let levelObject = call(levels, 'Item', level);
    let via: NumberingProbeParagraph['levelFontVia'] = levelObject === undefined ? null : 'ListLevels.Item';
    if (levelObject === undefined && typeof levels === 'function') {
      try { levelObject = (levels as (n: unknown) => unknown)(level); via = 'ListLevels()'; } catch { levelObject = undefined; }
    }
    const end = Number(get(range, 'End'));
    const mark = Number.isSafeInteger(end) && end > 0 ? call(document, 'Range', end - 1, end) : undefined;
    found.push({
      paragraph: index, listType, level, label: get(list, 'ListString'),
      levelFont: fontValues(get(levelObject, 'Font')), levelFontVia: levelObject === undefined ? null : via,
      markFont: fontValues(get(mark, 'Font')),
    });
  }
  return found.length === 0 ? { ok: false, reason: 'no-numbered-paragraph' } : { ok: true, paragraphs: found };
}

export interface NumberFontWriteAttempt {
  strategy: string;
  /** Level font read through a fresh ListFormat after the attempt. */
  after: Record<string, unknown> | null;
  persisted: boolean;
  /** Every numbered paragraph's label is unchanged. */
  labelsKept: boolean;
  error?: string;
}

export type NumberFontWriteProbeResult =
  | { ok: false; reason: 'not-test-document' | 'no-numbered-paragraph' | 'unreadable' }
  | { ok: true; paragraph: number; level: unknown; before: Record<string, unknown> | null; attempts: NumberFontWriteAttempt[] };

/**
 * Tries ways of setting a list level's number font on the first numbered paragraph whose level font
 * is not 仿宋_GB2312 18 pt (a probe value), re-reading through a fresh ListFormat after each. Test
 * documents only; it changes the document (undo in WPS).
 */
export function probeNumberFontWrite(runtime: WpsRuntime | null): NumberFontWriteProbeResult {
  const document = runtime === null ? null : activeDocument(runtime);
  if (document === null || !isMockDocument(documentIdentity(document))) return { ok: false, reason: 'not-test-document' };
  const paragraphs = get(document, 'Paragraphs');
  const total = Number(get(paragraphs, 'Count'));
  if (!Number.isSafeInteger(total)) return { ok: false, reason: 'unreadable' };
  const numbered: number[] = [];
  for (let index = 1; index <= Math.min(total, 400); index += 1) {
    const type = get(get(get(call(paragraphs, 'Item', index), 'Range'), 'ListFormat'), 'ListType');
    if (type !== 0 && type !== undefined) numbered.push(index);
  }
  if (numbered.length === 0) return { ok: false, reason: 'no-numbered-paragraph' };
  const target = numbered[0]!;
  const listOf = () => get(get(call(paragraphs, 'Item', target), 'Range'), 'ListFormat');
  const level = get(listOf(), 'ListLevelNumber');
  const freshFont = () => fontValues(get(call(get(get(listOf(), 'ListTemplate'), 'ListLevels'), 'Item', level), 'Font'));
  const labels = () => numbered.map((index) => String(get(get(get(call(paragraphs, 'Item', index), 'Range'), 'ListFormat'), 'ListString')));
  const labelsBefore = labels();
  const before = freshFont();
  const PROBE = { name: '仿宋_GB2312', size: 18 };
  const setFont = (font: unknown) => {
    const holder = font as Record<string, unknown>;
    holder.Name = PROBE.name;
    holder.NameAscii = PROBE.name;
    holder.NameFarEast = PROBE.name;
    holder.Size = PROBE.size;
  };
  const attempts: NumberFontWriteAttempt[] = [];
  const attempt = (strategy: string, run: () => void): boolean => {
    let error: string | undefined;
    try { run(); } catch (caught) { error = caught instanceof Error ? caught.name : 'unknown'; }
    const after = freshFont();
    const persisted = after?.NameFarEast === PROBE.name && after?.Size === PROBE.size;
    attempts.push({ strategy, after, persisted, labelsKept: labels().join('|') === labelsBefore.join('|'), ...(error === undefined ? {} : { error }) });
    return persisted;
  };
  const levelOf = (template: unknown) => call(get(template, 'ListLevels'), 'Item', level);
  if (attempt('ListFormat.ListTemplate (same object)', () => setFont(get(levelOf(get(listOf(), 'ListTemplate')), 'Font')))) {
    return { ok: true, paragraph: target, level, before, attempts };
  }
  const lists = get(document, 'Lists');
  const listCount = Number(get(lists, 'Count'));
  if (attempt(`Document.Lists (${String(listCount)})`, () => {
    for (let k = 1; Number.isSafeInteger(listCount) && k <= Math.min(listCount, 50); k += 1) {
      const list = call(lists, 'Item', k);
      const range = get(list, 'Range');
      const start = Number(get(range, 'Start')), end = Number(get(range, 'End'));
      const own = get(get(call(paragraphs, 'Item', target), 'Range'), 'Start');
      if (Number(own) < start || Number(own) >= end) continue;
      setFont(get(levelOf(get(get(range, 'ListFormat'), 'ListTemplate')), 'Font'));
      return;
    }
    throw new Error('NoList');
  })) return { ok: true, paragraph: target, level, before, attempts };
  if (attempt('ApplyListTemplate(copy, continue, whole list)', () => {
    const list = listOf();
    const template = get(list, 'ListTemplate');
    setFont(get(levelOf(template), 'Font'));
    call(list, 'ApplyListTemplate', template, true, 0);
  })) return { ok: true, paragraph: target, level, before, attempts };
  attempt('ApplyListTemplateWithLevel(copy, continue, whole list, behavior 2)', () => {
    const list = listOf();
    const template = get(list, 'ListTemplate');
    setFont(get(levelOf(template), 'Font'));
    call(list, 'ApplyListTemplateWithLevel', template, true, 0, 2, level);
  });
  return { ok: true, paragraph: target, level, before, attempts };
}

export interface NumberingConvertProbeResult {
  ok: boolean;
  reason?: 'not-test-document' | 'no-numbered-paragraph' | 'unreadable';
  /** Every numbered paragraph: label, level and list identity candidates. */
  lists?: { paragraph: number; label: unknown; level: unknown; listStart: unknown; listEnd: unknown; listParagraphs: unknown }[];
  target?: number;
  before?: { text: unknown; format: Record<string, unknown> };
  afterRemove?: { listType: unknown; label: unknown; text: unknown; format: Record<string, unknown>; otherLabels: unknown[]; error?: string };
  afterInsert?: { text: unknown; listType: unknown; firstCharFont: Record<string, unknown> | null; error?: string };
}

const FORMAT_KEYS = ['LeftIndent', 'FirstLineIndent', 'CharacterUnitLeftIndent', 'CharacterUnitFirstLineIndent'] as const;

/**
 * Freezes the last automatic number of a test document into typed text the way a number change
 * would (RemoveNumbers, then the old label typed at the paragraph start) and reports what WPS did.
 * Test documents only; it changes the document (undo in WPS).
 */
export function probeNumberingConvert(runtime: WpsRuntime | null): NumberingConvertProbeResult {
  const document = runtime === null ? null : activeDocument(runtime);
  if (document === null || !isMockDocument(documentIdentity(document))) return { ok: false, reason: 'not-test-document' };
  const paragraphs = get(document, 'Paragraphs');
  const total = Number(get(paragraphs, 'Count'));
  if (!Number.isSafeInteger(total)) return { ok: false, reason: 'unreadable' };
  const rangeOf = (index: number) => get(call(paragraphs, 'Item', index), 'Range');
  const formatOf = (index: number) => {
    const format = get(call(paragraphs, 'Item', index), 'Format');
    return Object.fromEntries(FORMAT_KEYS.map((key) => [key, get(format, key)]));
  };
  const lists: NonNullable<NumberingConvertProbeResult['lists']> = [];
  for (let index = 1; index <= Math.min(total, 400); index += 1) {
    const list = get(rangeOf(index), 'ListFormat');
    const type = get(list, 'ListType');
    if (type === 0 || type === undefined) continue;
    const owner = get(list, 'List');
    lists.push({
      paragraph: index, label: get(list, 'ListString'), level: get(list, 'ListLevelNumber'),
      listStart: get(get(owner, 'Range'), 'Start'), listEnd: get(get(owner, 'Range'), 'End'),
      listParagraphs: get(get(owner, 'ListParagraphs'), 'Count'),
    });
  }
  if (lists.length === 0) return { ok: false, reason: 'no-numbered-paragraph' };
  const target = lists.at(-1)!.paragraph;
  const label = String(lists.at(-1)!.label);
  const result: NumberingConvertProbeResult = { ok: true, lists, target, before: { text: get(rangeOf(target), 'Text'), format: formatOf(target) } };
  let error: string | undefined;
  try {
    call(get(rangeOf(target), 'ListFormat'), 'RemoveNumbers', 1);
  } catch (caught) {
    error = caught instanceof Error ? caught.name : 'unknown';
  }
  const after = get(rangeOf(target), 'ListFormat');
  result.afterRemove = {
    listType: get(after, 'ListType'), label: get(after, 'ListString'), text: get(rangeOf(target), 'Text'), format: formatOf(target),
    otherLabels: lists.slice(0, -1).map((row) => get(get(rangeOf(row.paragraph), 'ListFormat'), 'ListString')),
    ...(error === undefined ? {} : { error }),
  };
  error = undefined;
  try {
    const start = Number(get(rangeOf(target), 'Start'));
    const insertAt = call(document, 'Range', start, start);
    (insertAt as Record<string, unknown>).Text = label;
  } catch (caught) {
    error = caught instanceof Error ? caught.name : 'unknown';
  }
  const start = Number(get(rangeOf(target), 'Start'));
  const first = call(document, 'Range', start, start + 1);
  result.afterInsert = {
    text: get(rangeOf(target), 'Text'), listType: get(get(rangeOf(target), 'ListFormat'), 'ListType'),
    firstCharFont: fontValues(get(first, 'Font')), ...(error === undefined ? {} : { error }),
  };
  return result;
}
