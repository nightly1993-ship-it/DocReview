import type { SavedNumbering } from '../../layout/docx-numbering';
import type { PresentedIssue } from './review-ui';
import { findPreferredOccurrences } from './source-locate';

/**
 * Semantic line numbers in the submitted LF text, never WPS Range offsets.
 * `live-editor` labels come from the editor's own numbering on the verified
 * builds (2.1.59); `saved-docx` labels are computed from the saved file.
 */
export interface ReviewNumbering {
  source: 'saved-docx' | 'live-editor';
  paragraphs: readonly { line: number; level: number; pattern?: string; label?: string }[];
}

/**
 * Local-only: the model asked to change one automatic number (2.1.59). The
 * line is re-located on a fresh read by `rest` (the quoted start of the line
 * after the number); `line` only breaks a tie. Never sent to the model.
 */
export interface NumberingChange {
  line: number;
  oldLabel: string;
  /** Typed replacement; '' removes the number. */
  newLabel: string;
  rest: string;
  /** Full reviewed line text (without label) when it differs from `rest`. */
  lineText?: string;
}

function dataObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  return Reflect.ownKeys(value).every((key) => typeof key === 'string' && keys.includes(key) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'));
}

/** Strict data-only copy for the runtime/model boundary; no document objects. */
export function parseReviewNumbering(value: unknown, text: string): ReviewNumbering | null {
  if (!dataObject(value, ['source', 'paragraphs']) || (value.source !== 'saved-docx' && value.source !== 'live-editor') ||
    !Array.isArray(value.paragraphs)) return null;
  const rows: unknown[] = value.paragraphs;
  if (rows.length > 2000 || Reflect.ownKeys(rows).length !== rows.length + 1) return null;
  const lines = text.split('\n').length;
  const result: ReviewNumbering['paragraphs'][number][] = [];
  let previous = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(rows, String(index));
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return null;
    const row: unknown = descriptor.value;
    if (!dataObject(row, ['line', 'level', 'pattern', 'label'])) return null;
    if (typeof row.line !== 'number' || !Number.isInteger(row.line) || row.line <= previous || row.line > lines ||
      typeof row.level !== 'number' || !Number.isInteger(row.level) || row.level < 0 || row.level > 8) return null;
    if (Object.hasOwn(row, 'pattern') && (typeof row.pattern !== 'string' || row.pattern.length === 0 || row.pattern.length > 64 || [...row.pattern].some((char) => char.charCodeAt(0) < 32))) return null;
    if (Object.hasOwn(row, 'label') && (typeof row.label !== 'string' || row.label.length === 0 || row.label.length > 64 || [...row.label].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) return null;
    result.push({ line: row.line, level: row.level, ...(typeof row.pattern === 'string' ? { pattern: row.pattern } : {}), ...(typeof row.label === 'string' ? { label: row.label } : {}) });
    previous = row.line;
  }
  return { source: value.source, paragraphs: result };
}

/** Read-only model projection. The submitted text and resolver remain untouched. */
export function numberingReadingView(text: string, numbering: ReviewNumbering): string {
  const rows = new Map(numbering.paragraphs.map((row) => [row.line, row]));
  return text.split('\n').map((line, index) => {
    const row = rows.get(index + 1);
    if (row === undefined) return line;
    return `${row.label ?? '〔已有自动编号，具体序号未确认〕'} ${line}`;
  }).join('\n');
}

/**
 * 「查看读取的正文」的开头部分，带上编辑器显示的自动编号（2026-11-11 用户同意；S4 实测：预览显示
 * “总体要求”而不是“一、总体要求”，像是编号没读到）。只用于本地显示，序号紧接正文。
 */
export function numberingPreview(text: string, numbering: ReviewNumbering, maxChars: number): string {
  const rows = new Map(numbering.paragraphs.map((row) => [row.line, row]));
  let out = '';
  const lines = text.split('\n');
  for (let index = 0; index < lines.length && out.length < maxChars; index += 1) {
    const row = rows.get(index + 1);
    out += `${index === 0 ? '' : '\n'}${row === undefined ? '' : row.label ?? '〔自动编号〕'}${lines[index]!}`;
  }
  return out.slice(0, maxChars);
}

export function matchSavedNumbering(saved: SavedNumbering, text: string): ReviewNumbering | null {
  if (!saved.ok) return null;
  const combined = saved.paragraphs.map((paragraph) => paragraph.text).join('\n');
  // Only a host's final paragraph terminator is optional. No trim, fuzzy
  // matching, prefix matching or guessing when unsaved text differs.
  if (text !== combined && text !== `${combined}\n`) return null;
  let line = 1;
  const paragraphs: ReviewNumbering['paragraphs'][number][] = [];
  for (const paragraph of saved.paragraphs) {
    if (paragraph.numbering !== undefined) paragraphs.push({ line, ...paragraph.numbering });
    line += paragraph.text.split('\n').length;
  }
  return parseReviewNumbering({ source: 'saved-docx', paragraphs }, text);
}

const PREFIX = /^[\t \u3000]*(?:(?:[（(][\t \u3000]*(?:[一二三四五六七八九十百千万零〇两壹贰叁肆伍陆柒捌玖拾佰仟]+|[0-9０-９]+|[A-Za-z]+)[\t \u3000]*[)）])|(?:[一二三四五六七八九十百千万零〇两]+[、．.])|(?:[0-9０-９]+(?:[.．][0-9０-９]+)*[、.．)）])|(?:[A-Za-z]{1,4}[.、．)）])|[①-⑳❶-❿•●▪])[\t \u3000]*/u;

export type NumberingWritePlan =
  | { kind: 'none' }
  /** Adds a typed number where none is known: MAIN confirms live that no automatic number is there. */
  | { kind: 'guard' }
  | { kind: 'manual'; reason: string };

/** Independent of AI wording/rule category. Inspect changed paragraph starts. */
export function numberingWritePlan(
  issue: Pick<PresentedIssue, 'originalText' | 'suggestedText'>,
  text: string,
  numbering: ReviewNumbering | null = null,
  knownAutoLines?: ReadonlySet<number>,
  locatedRange?: { readonly start: number; readonly end: number },
): NumberingWritePlan {
  const originalText = issue.originalText.replace(/\r\n?/gu, '\n');
  const suggestedText = issue.suggestedText.replace(/\r\n?/gu, '\n');
  if (originalText.length === 0) return { kind: 'none' };
  let start: number;
  let end: number;
  if (locatedRange !== undefined) {
    if (
      locatedRange.start < 0 ||
      locatedRange.end <= locatedRange.start ||
      locatedRange.end > text.length ||
      text.slice(locatedRange.start, locatedRange.end) !== originalText
    ) {
      return { kind: 'none' };
    }
    start = locatedRange.start;
    end = locatedRange.end;
  } else {
    // Share the exact same preferred-occurrence locator as card creation and
    // LocalResolver (W04): a standalone hit that will be context-expanded must
    // not skip automatic-numbering protection just because raw indexOf sees a
    // second embedded match.
    const preferred = findPreferredOccurrences(text, originalText);
    if (preferred.length !== 1) return { kind: 'none' };
    start = preferred[0]!;
    end = start + originalText.length;
  }
  const paragraphStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', end);
  const paragraphEnd = nextBreak < 0 ? text.length : nextBreak;
  const before = text.slice(paragraphStart, paragraphEnd).split('\n');
  const after = (text.slice(paragraphStart, start) + suggestedText + text.slice(end, paragraphEnd)).split('\n');
  let firstLine = 1;
  for (let i = 0; i < paragraphStart; i += 1) {
    if (text.charCodeAt(i) === 10) firstLine += 1;
  }
  let guard = false;
  for (let index = 0; index < after.length; index += 1) {
    const oldLine = index < before.length ? before[index]! : '';
    const newLine = after[index]!;
    const oldPrefix = PREFIX.exec(oldLine)?.[0] ?? '';
    const newPrefix = PREFIX.exec(newLine)?.[0] ?? '';
    const targetLine = firstLine + index;
    // Newly split lines do not inherit numbering from the next, unrelated paragraph.
    const knownAuto = index < before.length && (knownAutoLines !== undefined
      ? knownAutoLines.has(targetLine)
      : (numbering?.paragraphs.some((row) => row.line === targetLine) ?? false));
    const doubled = newPrefix !== '' && PREFIX.test(newLine.slice(newPrefix.length)) &&
      !(oldPrefix !== '' && PREFIX.test(oldLine.slice(oldPrefix.length)));
    if (newPrefix === '' || !(oldPrefix === '' || doubled || (knownAuto && newPrefix !== oldPrefix))) continue;
    if (knownAuto) return { kind: 'manual', reason: '本段已有自动编号，补写文字序号可能造成重复，已禁止自动接受；其他文字建议仍可处理。' };
    if (doubled) return { kind: 'manual', reason: '建议在段首写了两个序号，可能造成重复编号，请手动核对。' };
    guard = true;
  }
  return guard ? { kind: 'guard' } : { kind: 'none' };
}

/** Manual reason only; a guarded number is writable after MAIN's live check. */
export function numberingWriteReason(
  issue: Pick<PresentedIssue, 'originalText' | 'suggestedText'>,
  text: string,
  numbering: ReviewNumbering | null = null,
): string | null {
  const plan = numberingWritePlan(issue, text, numbering);
  return plan.kind === 'manual' ? plan.reason : null;
}

/** A typed number the plugin may write in place of an automatic one. */
export function isTypedNumberToken(label: string): boolean {
  if (label.length === 0 || label.length > 16 || /\s/u.test(label)) return false;
  const match = PREFIX.exec(label);
  return match !== null && match[0] === label;
}

/**
 * The model quoted an automatic number before the start of its line (as the
 * prompt asks for number changes). Returns the change, a manual reason, or
 * null when the quote is not of that form.
 */
export function detectNumberingChange(
  issue: Pick<PresentedIssue, 'originalText' | 'suggestedText'>,
  text: string,
  numbering: ReviewNumbering | null,
  preSplitLines?: readonly string[],
): { change: NumberingChange } | { manualReason: string } | null {
  if (numbering === null || issue.originalText === issue.suggestedText) return null;
  const lines = preSplitLines ?? text.split('\n');
  const hits = numbering.paragraphs.flatMap((row) => {
    if (row.label === undefined || !issue.originalText.startsWith(row.label) ||
      issue.originalText.length <= row.label.length) return [];
    const rest = issue.originalText.slice(row.label.length);
    return (lines[row.line - 1] ?? '').startsWith(rest) ? [{ row, label: row.label, rest }] : [];
  });
  if (hits.length === 0) return null;
  if (hits.length > 1 || text.includes(issue.originalText)) {
    return { manualReason: '无法唯一确定要修改编号的段落，请在 WPS 中手动修改。' };
  }
  const { row, label, rest } = hits[0]!;
  const fullLine = lines[row.line - 1] ?? '';
  if (!issue.suggestedText.endsWith(rest)) {
    return { manualReason: '这条建议同时修改了自动编号和文字，请分开处理或在 WPS 中手动修改。' };
  }
  const newLabel = issue.suggestedText.slice(0, issue.suggestedText.length - rest.length);
  if (newLabel !== '' && !isTypedNumberToken(newLabel)) {
    return { manualReason: '建议的新编号格式无法识别，请在 WPS 中手动修改。' };
  }
  return { change: { line: row.line, oldLabel: label, newLabel, rest, ...(fullLine !== rest ? { lineText: fullLine } : {}) } };
}

export function protectNumberingSuggestions(
  issues: readonly PresentedIssue[], text: string, numbering: ReviewNumbering | null,
): readonly PresentedIssue[] {
  const preSplitLines = numbering !== null ? text.split('\n') : undefined;
  const knownAutoLines = numbering !== null ? new Set(numbering.paragraphs.map((row) => row.line)) : undefined;
  return issues.map((issue) => {
    if (issue.manualReason !== undefined || issue.numberingChange !== undefined) return issue;
    const change = detectNumberingChange(issue, text, numbering, preSplitLines);
    if (change !== null) {
      return 'change' in change ? { ...issue, numberingChange: change.change } : { ...issue, manualReason: change.manualReason };
    }
    const plan = numberingWritePlan(issue, text, numbering, knownAutoLines);
    if (plan.kind === 'manual') return { ...issue, manualReason: plan.reason };
    return plan.kind === 'guard' || issue.numberingGuard === true ? { ...issue, numberingGuard: true } : issue;
  });
}

/**
 * Where a numbering change applies on a fresh read: the unique line starting
 * with `rest` (still automatic), or with the old number typed in front of it
 * (frozen by an earlier conversion). Ambiguous matches fail closed.
 */
export function locateNumberingChange(
  change: NumberingChange,
  text: string,
): { line: number; typed: boolean } | null {
  const lines = text.split('\n');
  const candidates = lines.flatMap((value, index) =>
    value.startsWith(change.oldLabel + change.rest) ? [{ line: index + 1, typed: true }]
      : value.startsWith(change.rest) ? [{ line: index + 1, typed: false }] : []);
  if (candidates.length !== 1) return null;
  const only = candidates[0]!;
  // A full-line quote is itself the baseline when no longer line was recorded.
  const expected = (only.typed ? change.oldLabel : '') + (change.lineText ?? change.rest);
  return lines[only.line - 1] === expected ? only : null;
}
