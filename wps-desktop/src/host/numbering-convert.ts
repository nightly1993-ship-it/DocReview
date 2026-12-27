/**
 * Changing one automatic number (desktop port of the extension's 2.1.59 conversion).
 *
 * WPS numbers list items itself, so changing “二、” to “三、” cannot be done by
 * editing text. Like the extension, the target and every later item of the
 * same list are frozen into typed numbers: bottom-up, each item's automatic
 * number is removed (`ListFormat.RemoveNumbers`), its paragraph indents are
 * restored, and its current label is typed at the paragraph start; the target
 * then gets the new label instead (nothing for a removal). Items before the
 * target and other lists keep their automatic numbers, so every visible
 * number stays the same except the target's.
 *
 * Everything is checked before the first write (document, text, revisions,
 * target label, structure). After every step the paragraph's text, its list
 * state and all remaining labels are re-read; the final full text must equal
 * the planned one. Any mismatch after a write is `uncertain`: nothing is
 * retried or undone automatically. Nothing is saved.
 */

import { normalizeLineEndings } from '../../../src/document/normalizer';
import { locateNumberingChange, type NumberingChange } from '../../../src/review/core/numbering-context';
import { activeDocument, documentIdentity, type DesktopDocumentSnapshot } from './document-host';
import { readLiveNumbering } from './numbering-read';
import type { WpsRuntime } from './wps-runtime';

export type NumberingConvertRefusal =
  | 'document-changed'
  | 'track-changes'
  | 'revisions'
  | 'not-found'
  | 'complex-structure'
  | 'unsupported';

export type NumberingConvertOutcome =
  | { ok: true; rawTextAfter: string; frozen: number }
  | { ok: false; kind: 'refused'; reason: NumberingConvertRefusal }
  /** The line already carries the old number as typed text: a plain text edit does it. */
  | { ok: false; kind: 'typed'; line: number }
  | { ok: false; kind: 'uncertain' };

export const MAX_FROZEN_ITEMS = 200;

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
  if (typeof fn !== 'function') throw new Error(`missing ${key}`);
  return (fn as (...a: unknown[]) => unknown).apply(target, args);
};

const PT_INDENT_KEYS = ['LeftIndent', 'FirstLineIndent', 'RightIndent'] as const;
const CHAR_INDENT_KEYS = ['CharacterUnitLeftIndent', 'CharacterUnitFirstLineIndent', 'CharacterUnitRightIndent'] as const;
const INDENT_KEYS = [...PT_INDENT_KEYS, ...CHAR_INDENT_KEYS] as const;
const WD_NUMBER_PARAGRAPH = 1;
const WD_UNDEFINED = 9999999;
const MAX_NEW_LABEL_LENGTH = 16;

const refused = (reason: NumberingConvertRefusal): NumberingConvertOutcome => ({ ok: false, kind: 'refused', reason });

function hasControlOrBadSurrogate(value: string, forbidWhitespace = false): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
    if (forbidWhitespace && /\s/u.test(value[i]!)) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) return true;
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function isValidNewLabel(label: string, oldLabel: string): boolean {
  if (label === oldLabel || label.length > MAX_NEW_LABEL_LENGTH) return false;
  return !hasControlOrBadSurrogate(label, true);
}

interface Item { paragraph: number; label: string; text: string; follow: string; indents: Partial<Record<typeof INDENT_KEYS[number], number>> }

export function convertNumberingChange(
  runtime: WpsRuntime | null,
  snapshot: DesktopDocumentSnapshot,
  change: NumberingChange,
): NumberingConvertOutcome {
  const document = runtime === null ? null : activeDocument(runtime);
  let paragraphs: unknown;
  let target: Item;
  let later: Item[];
  let others: { paragraph: number; label: string }[];
  let expected: string;
  const rangeOf = (index: number) => get(call(paragraphs, 'Item', index), 'Range');
  const listOf = (index: number) => get(rangeOf(index), 'ListFormat');
  const labelOf = (index: number) => String(get(listOf(index), 'ListString'));
  // List identity: the span of the List object the paragraph belongs to.
  const listKey = (index: number) => {
    const range = get(get(listOf(index), 'List'), 'Range');
    const start = Number(get(range, 'Start'));
    const end = Number(get(range, 'End'));
    return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start ? `${start}-${end}` : null;
  };
  // Word/WPS TrailingCharacter: 0 tab (dropped per 2026-11-06 rule), 1 space, 2 nothing.
  const followOf = (index: number): string => {
    try {
      const list = listOf(index);
      const levelNum = Number(get(list, 'ListLevelNumber'));
      if (!Number.isInteger(levelNum) || levelNum < 1 || levelNum > 9) return '';
      const trailing = get(call(get(get(list, 'ListTemplate'), 'ListLevels'), 'Item', levelNum), 'TrailingCharacter');
      return trailing === 1 ? ' ' : '';
    } catch {
      return '';
    }
  };
  const readIndents = (index: number): Partial<Record<typeof INDENT_KEYS[number], number>> | null => {
    const format = get(call(paragraphs, 'Item', index), 'Format');
    if (format === null || typeof format !== 'object') return null;
    const out: Partial<Record<typeof INDENT_KEYS[number], number>> = {};
    for (const key of INDENT_KEYS) {
      const raw = get(format, key);
      if (raw === undefined) continue;
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw === WD_UNDEFINED) return null;
      out[key] = raw;
    }
    return out;
  };

  // 1. Prechecks: nothing is written unless all pass.
  try {
    if (document === null || snapshot.identity === null || documentIdentity(document) !== snapshot.identity
      || String(document.Content.Text) !== snapshot.rawText) return refused('document-changed');
    if (document.TrackRevisions !== false) return refused('track-changes');
    if (Number(document.Revisions?.Count) !== 0) return refused('revisions');
    if (typeof document.Range !== 'function') return refused('unsupported');
    if (!isValidNewLabel(change.newLabel, change.oldLabel)) return refused('unsupported');
    const located = locateNumberingChange(change, snapshot.normalizedText);
    if (located === null) return refused('not-found');
    if (located.typed) return { ok: false, kind: 'typed', line: located.line };
    const live = readLiveNumbering(runtime, snapshot);
    const index = live?.paragraphOfLine.get(located.line);
    if (live === null || index === undefined) return refused('not-found');
    paragraphs = document.Paragraphs;
    if (labelOf(index) !== change.oldLabel) return refused('not-found');
    const key = listKey(index);
    if (key === null) return refused('unsupported');
    const numbered = [...live.paragraphOfLine.values()];
    const keys = new Map<number, string>();
    for (const paragraph of numbered) {
      if (paragraph <= index) continue;
      const candidateKey = listKey(paragraph);
      if (candidateKey === null) return refused('unsupported');
      keys.set(paragraph, candidateKey);
    }
    const textOf = (paragraph: number) => String(get(rangeOf(paragraph), 'Text'));
    const buildItem = (paragraph: number, label: string): Item | null => {
      const text = textOf(paragraph);
      const indents = readIndents(paragraph);
      if (indents === null) return null;
      return { paragraph, label, text, follow: followOf(paragraph), indents };
    };
    const builtTarget = buildItem(index, change.oldLabel);
    if (builtTarget === null) return refused('unsupported');
    target = builtTarget;
    later = [];
    for (const paragraph of numbered) {
      if (paragraph <= index || keys.get(paragraph) !== key) continue;
      const built = buildItem(paragraph, labelOf(paragraph));
      if (built === null) return refused('unsupported');
      later.push(built);
    }
    if (later.length + 1 > MAX_FROZEN_ITEMS) return refused('complex-structure');
    const touched = new Set([index, ...later.map((item) => item.paragraph)]);
    others = numbered.filter((paragraph) => !touched.has(paragraph)).map((paragraph) => ({ paragraph, label: labelOf(paragraph) }));
    for (const item of [target, ...later]) {
      const range = rangeOf(item.paragraph);
      const structure = ['Fields', 'ContentControls', 'Tables'].map((name) => Number(get(get(range, name), 'Count')));
      if (structure.some((value) => value !== 0) || item.label.length === 0 || !Number.isSafeInteger(Number(get(range, 'Start')))) {
        return refused('complex-structure');
      }
      // Reject inline shapes / control chars / malformed surrogates (preserve trailing \r).
      const body = item.text.replace(/\r$/u, '');
      if (hasControlOrBadSurrogate(body)) return refused('unsupported');
      if (typeof get(listOf(item.paragraph), 'RemoveNumbers') !== 'function') return refused('unsupported');
    }

    // The planned full text: computed inside the precheck try/catch before any write.
    const starts = new Map<number, number>();
    let offset = 0;
    const total = Number(get(paragraphs, 'Count'));
    for (let i = 1; i <= total; i += 1) {
      starts.set(i, offset);
      offset += String(get(rangeOf(i), 'Text')).length;
    }
    const insertions = [
      ...later.map((item) => ({ at: starts.get(item.paragraph)!, text: `${item.label}${item.follow}` })),
      { at: starts.get(target.paragraph)!, text: change.newLabel.length > 0 ? `${change.newLabel}${target.follow}` : '' },
    ].sort((a, b) => b.at - a.at);
    expected = snapshot.rawText;
    for (const insertion of insertions) expected = expected.slice(0, insertion.at) + insertion.text + expected.slice(insertion.at);
  } catch {
    return refused('document-changed');
  }

  // 2. Bottom-up: later items first, then the target.
  const freeze = (item: Item, typed: string): boolean => {
    call(listOf(item.paragraph), 'RemoveNumbers', WD_NUMBER_PARAGRAPH);
    if (Number(get(listOf(item.paragraph), 'ListType')) !== 0 || String(get(rangeOf(item.paragraph), 'Text')) !== item.text) return false;
    const after = get(call(paragraphs, 'Item', item.paragraph), 'Format');
    if (after === null || typeof after !== 'object') return false;
    // Restore point indents first, then non-zero character-unit indents so units do not clobber each other.
    for (const key of PT_INDENT_KEYS) {
      const value = item.indents[key];
      if (value !== undefined && get(after, key) !== value) (after as Obj)[key] = value;
    }
    for (const key of CHAR_INDENT_KEYS) {
      const value = item.indents[key];
      if (value !== undefined && value !== 0 && get(after, key) !== value) (after as Obj)[key] = value;
    }
    const verified = get(call(paragraphs, 'Item', item.paragraph), 'Format');
    for (const key of INDENT_KEYS) {
      const expectedIndent = item.indents[key];
      if (expectedIndent === undefined) continue;
      // When a non-zero character-unit axis is restored, its companion pt axis may be recalculated by WPS.
      const ptHasCharOverride =
        (key === 'LeftIndent' && (item.indents.CharacterUnitLeftIndent ?? 0) !== 0)
        || (key === 'FirstLineIndent' && (item.indents.CharacterUnitFirstLineIndent ?? 0) !== 0)
        || (key === 'RightIndent' && (item.indents.CharacterUnitRightIndent ?? 0) !== 0);
      if (ptHasCharOverride) continue;
      const actual = get(verified, key);
      if (typeof actual !== 'number' || !Number.isFinite(actual) || Math.abs(actual - expectedIndent) > 0.05) return false;
    }
    if (typed.length > 0) {
      const start = Number(get(rangeOf(item.paragraph), 'Start'));
      (call(document, 'Range', start, start) as Obj).Text = typed;
    }
    return String(get(rangeOf(item.paragraph), 'Text')) === typed + item.text;
  };
  const keptList = (list: { paragraph: number; label: string }[]) =>
    list.every((entry) => Number(get(listOf(entry.paragraph), 'ListType')) !== 0 && labelOf(entry.paragraph) === entry.label);
  try {
    const remainingLater = [...later];
    for (const item of [...later].reverse()) {
      remainingLater.pop();
      const typed = `${item.label}${item.follow}`;
      if (!freeze(item, typed) || !keptList(others) || !keptList(remainingLater)
        || Number(get(listOf(target.paragraph), 'ListType')) === 0 || labelOf(target.paragraph) !== target.label) {
        return { ok: false, kind: 'uncertain' };
      }
    }
    const targetTyped = change.newLabel.length > 0 ? `${change.newLabel}${target.follow}` : '';
    if (!freeze(target, targetTyped) || !keptList(others)) return { ok: false, kind: 'uncertain' };
    const after = String(document!.Content.Text);
    if (after !== expected || normalizeLineEndings(after).normalizedText.split('\n').length !== snapshot.normalizedText.split('\n').length) {
      return { ok: false, kind: 'uncertain' };
    }
    // WPS does not repaint after RemoveNumbers on its own (WPS test: the view kept the old number
    // until the next click, also with ScreenUpdating toggled); a caret at the changed paragraph does.
    try {
      const start = Number(get(rangeOf(target.paragraph), 'Start'));
      call(call(document, 'Range', start, start), 'Select');
    } catch {
      // Display only; the change itself is verified.
    }
    return { ok: true, rawTextAfter: after, frozen: later.length };
  } catch {
    return { ok: false, kind: 'uncertain' };
  }
}
