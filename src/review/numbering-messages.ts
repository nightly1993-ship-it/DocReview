/**
 * Messages for the live numbering read and the automatic-number conversion
 * (2.1.59). Both are bound to the editor document a session read, like
 * writes. Every value crossing the runtime boundary is parsed strictly: the
 * injected MAIN result is untrusted, and a malformed conversion result cannot
 * prove that nothing was written.
 */

import type { LiveNumberingParagraph, OneShotNumberingReadOutcome } from '../wps/one-shot-numbering-read';
import type {
  NumberingConvertRefusal,
  OneShotNumberingConvertArgs,
  OneShotNumberingConvertOutcome,
} from '../wps/one-shot-numbering-convert';
import { MAX_TEXT_LENGTH } from '../wps/read-protocol';

/** Live read result, or why nothing was injected or returned. */
export type NumberingReadOutcome =
  | OneShotNumberingReadOutcome
  | { ok: false; errorCode: 'target-changed' | 'target-ambiguous' | 'inject-failed' };

/** Conversion result; target errors are refused before injection. */
export type NumberingConvertOutcome =
  | OneShotNumberingConvertOutcome
  | { ok: false; errorCode: 'target-changed' | 'target-ambiguous' };

export const NUMBERING_CONVERT_REFUSALS: Readonly<Record<NumberingConvertRefusal, true>> = {
  'unverified-editor': true, 'not-editable': true, view: true, 'state-changed': true, table: true,
  objects: true, follow: true, 'level-format': true, size: true, unsupported: true,
};

const MAX_NUMBERED_PARAGRAPHS = 2000;
const MAX_CONVERTED = 200;
const MAX_TABLE_LINES = 20_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function hasExactOwnDataKeys(record: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(record);
  return keys.length === expected.length && keys.every((key) => {
    if (typeof key !== 'string' || !expected.includes(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
  });
}

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_TEXT_LENGTH;

/** 1–64 characters, no control characters. */
export function isNumberLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 &&
    ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/** A typed replacement number: empty (remove) or ≤16 characters without whitespace or controls. */
export function isTypedNumberLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 16 && !/\s/u.test(value) &&
    ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

function reviewedText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH && !value.includes('\r');
}

export function parseNumberingReadRequest(record: Record<string, unknown>): { text: string } | null {
  return reviewedText(record.text) ? { text: record.text } : null;
}

export function parseNumberingConvertRequest(input: unknown): OneShotNumberingConvertArgs | null {
  if (!isPlainObject(input) || !hasExactOwnDataKeys(input, ['text', 'line', 'oldLabel', 'newLabel'])) return null;
  const { text, line, oldLabel, newLabel } = input;
  if (!reviewedText(text) || !positiveInteger(line) || line > text.split('\n').length ||
    !isNumberLabel(oldLabel) || !isTypedNumberLabel(newLabel) || newLabel === oldLabel) return null;
  return { text, line, oldLabel, newLabel };
}

function parseParagraphs(value: unknown): LiveNumberingParagraph[] | null {
  if (!Array.isArray(value) || value.length > MAX_NUMBERED_PARAGRAPHS) return null;
  const out: LiveNumberingParagraph[] = [];
  let previous = 0;
  for (const row of value as unknown[]) {
    if (!isPlainObject(row)) return null;
    const keys = Object.hasOwn(row, 'pattern') ? ['line', 'level', 'label', 'pattern'] : ['line', 'level', 'label'];
    if (!hasExactOwnDataKeys(row, keys) || !positiveInteger(row.line) || row.line <= previous ||
      typeof row.level !== 'number' || !Number.isInteger(row.level) || row.level < 0 || row.level > 8 ||
      !isNumberLabel(row.label) || (Object.hasOwn(row, 'pattern') && !isNumberLabel(row.pattern))) return null;
    out.push({ line: row.line, level: row.level, label: row.label,
      ...(typeof row.pattern === 'string' ? { pattern: row.pattern } : {}) });
    previous = row.line;
  }
  return out;
}

/** Ascending LF line numbers (lines inside tables). */
function parseLines(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_TABLE_LINES) return null;
  let previous = 0;
  for (const line of value as unknown[]) {
    if (!positiveInteger(line) || line <= previous) return null;
    previous = line;
  }
  return [...(value as number[])];
}

const BACKGROUND_ONLY_NUMBERING_CODES = new Set(['target-changed', 'target-ambiguous', 'inject-failed']);

export function parseNumberingReadOutcome(
  value: unknown,
  options?: { fromMain?: boolean },
): NumberingReadOutcome | null {
  if (!isPlainObject(value)) return null;
  if (value.ok === true) {
    const withTables = Object.hasOwn(value, 'tableLines');
    if (!hasExactOwnDataKeys(value, withTables ? ['ok', 'paragraphs', 'tableLines'] : ['ok', 'paragraphs'])) return null;
    const paragraphs = parseParagraphs(value.paragraphs);
    if (paragraphs === null) return null;
    if (!withTables) return { ok: true, paragraphs };
    const tableLines = parseLines(value.tableLines);
    return tableLines === null ? null : { ok: true, paragraphs, tableLines };
  }
  if (value.ok !== false || !hasExactOwnDataKeys(value, ['ok', 'errorCode'])) return null;
  if (options?.fromMain === true && BACKGROUND_ONLY_NUMBERING_CODES.has(value.errorCode as string)) return null;
  return ['unverified-editor', 'text-mismatch', 'unsupported', 'unknown', 'target-changed', 'target-ambiguous', 'inject-failed']
    .includes(value.errorCode as string) ? { ok: false, errorCode: value.errorCode as never } : null;
}

export function parseNumberingConvertOutcome(
  value: unknown,
  options?: { fromMain?: boolean },
): NumberingConvertOutcome | null {
  if (!isPlainObject(value)) return null;
  if (value.ok === true) {
    if (!hasExactOwnDataKeys(value, ['ok', 'converted']) || !Array.isArray(value.converted) ||
      value.converted.length === 0 || value.converted.length > MAX_CONVERTED) return null;
    const converted: { line: number; label: string }[] = [];
    let previous = 0;
    for (const row of value.converted as unknown[]) {
      // A frozen label keeps its follow space; the requested one may be empty.
      if (!isPlainObject(row) || !hasExactOwnDataKeys(row, ['line', 'label']) || !positiveInteger(row.line) ||
        row.line <= previous || typeof row.label !== 'string' || row.label.length > 65 ||
        [...row.label].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
      converted.push({ line: row.line, label: row.label });
      previous = row.line;
    }
    return { ok: true, converted };
  }
  if (value.ok !== false) return null;
  if (value.errorCode === 'numbering-unsupported') {
    return hasExactOwnDataKeys(value, ['ok', 'errorCode', 'reason']) && typeof value.reason === 'string' &&
      Object.hasOwn(NUMBERING_CONVERT_REFUSALS, value.reason)
      ? { ok: false, errorCode: 'numbering-unsupported', reason: value.reason as NumberingConvertRefusal } : null;
  }
  if (!hasExactOwnDataKeys(value, ['ok', 'errorCode'])) return null;
  if (options?.fromMain === true && BACKGROUND_ONLY_NUMBERING_CODES.has(value.errorCode as string)) return null;
  return ['no-wps-api', 'verify-failed', 'target-changed', 'target-ambiguous'].includes(value.errorCode as string)
    ? { ok: false, errorCode: value.errorCode as never } : null;
}

export function parseNumberingReadResponse(value: unknown): { ok: true; numberingRead: NumberingReadOutcome } | null {
  if (!isPlainObject(value) || value.ok !== true || !hasExactOwnDataKeys(value, ['ok', 'numberingRead'])) return null;
  const outcome = parseNumberingReadOutcome(value.numberingRead);
  return outcome === null ? null : { ok: true, numberingRead: outcome };
}

export function parseNumberingConvertResponse(value: unknown): { ok: true; numberingConvert: NumberingConvertOutcome } | null {
  if (!isPlainObject(value) || value.ok !== true || !hasExactOwnDataKeys(value, ['ok', 'numberingConvert'])) return null;
  const outcome = parseNumberingConvertOutcome(value.numberingConvert);
  return outcome === null ? null : { ok: true, numberingConvert: outcome };
}

/**
 * Checks that a successful conversion receipt actually matches the requested
 * target line, requested replacement label, and valid non-empty frozen labels
 * for any subsequent items of the same list.
 */
export function isMatchingNumberingConvertPlan(
  converted: readonly { line: number; label: string }[],
  request: Pick<OneShotNumberingConvertArgs, 'line' | 'newLabel'>,
  totalLines: number,
): boolean {
  if (converted.length === 0) return false;
  const first = converted[0]!;
  if (first.line !== request.line) return false;
  let previous = 0;
  for (let index = 0; index < converted.length; index += 1) {
    const item = converted[index]!;
    if (item.line <= previous || item.line < request.line || item.line > totalLines) return false;
    previous = item.line;
    if (index === 0) {
      if (request.newLabel === '') {
        if (item.label !== '') return false;
      } else if (item.label !== request.newLabel && item.label !== `${request.newLabel} `) {
        return false;
      }
      continue;
    }
    const trimmed = item.label.trim();
    if (!isNumberLabel(trimmed) || (item.label !== trimmed && item.label !== `${trimmed} `)) return false;
  }
  return true;
}
