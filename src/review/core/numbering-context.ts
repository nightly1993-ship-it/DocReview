import type { SavedNumbering } from '../../layout/docx-numbering';
import type { PresentedIssue } from './review-ui';

/** Semantic line numbers in the submitted LF text, never WPS Range offsets. */
export interface ReviewNumbering {
  source: 'saved-docx';
  paragraphs: readonly { line: number; level: number; pattern?: string; label?: string }[];
}

function dataObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  return Reflect.ownKeys(value).every((key) => typeof key === 'string' && keys.includes(key) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'));
}

/** Strict data-only copy for the runtime/model boundary; no document objects. */
export function parseReviewNumbering(value: unknown, text: string): ReviewNumbering | null {
  if (!dataObject(value, ['source', 'paragraphs']) || value.source !== 'saved-docx' || !Array.isArray(value.paragraphs)) return null;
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
  return { source: 'saved-docx', paragraphs: result };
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

/** Independent of AI wording/rule category. Inspect changed paragraph starts. */
export function numberingWriteReason(
  issue: Pick<PresentedIssue, 'originalText' | 'suggestedText'>,
  text: string,
  numbering: ReviewNumbering | null = null,
): string | null {
  if (issue.originalText.length === 0) return null;
  const start = text.indexOf(issue.originalText);
  if (start < 0 || text.indexOf(issue.originalText, start + 1) >= 0) return null;
  const end = start + issue.originalText.length;
  const paragraphStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', end);
  const paragraphEnd = nextBreak < 0 ? text.length : nextBreak;
  const before = text.slice(paragraphStart, paragraphEnd).split('\n');
  const after = (text.slice(paragraphStart, start) + issue.suggestedText + text.slice(end, paragraphEnd)).split('\n');
  const firstLine = text.slice(0, paragraphStart).split('\n').length;
  for (let index = 0; index < after.length; index += 1) {
    const oldLine = before[index] ?? '';
    const newLine = after[index]!;
    const oldPrefix = PREFIX.exec(oldLine)?.[0] ?? '';
    const newPrefix = PREFIX.exec(newLine)?.[0] ?? '';
    const knownAuto = numbering?.paragraphs.some((row) => row.line === firstLine + index) ?? false;
    const doubled = newPrefix !== '' && PREFIX.test(newLine.slice(newPrefix.length)) &&
      !(oldPrefix !== '' && PREFIX.test(oldLine.slice(oldPrefix.length)));
    if (newPrefix !== '' && (oldPrefix === '' || doubled || (knownAuto && newPrefix !== oldPrefix))) {
      return knownAuto
        ? '本段已有自动编号，补写文字序号可能造成重复，已禁止自动接受；其他文字建议仍可处理。'
        : '本条涉及新增段首序号；纯文本无法确认当前自动编号状态，请在编辑器中核对，避免重复编号。';
    }
  }
  return null;
}

export function protectNumberingSuggestions(
  issues: readonly PresentedIssue[], text: string, numbering: ReviewNumbering | null,
): readonly PresentedIssue[] {
  return issues.map((issue) => {
    const reason = numberingWriteReason(issue, text, numbering);
    return reason === null ? issue : { ...issue, manualReason: reason };
  });
}
