/**
 * Shared validation for the optional bounded table-prefix list sent with the
 * `docreview-layout-apply` request. Empty table cells produce empty prefixes
 * that are useless as skip keys (MAIN already skips empty `readPrefix`), so
 * they are dropped here rather than failing the whole apply. This module keeps
 * the Content Script sender and the Background validator on the same rule.
 */

import { LAYOUT_PARAGRAPH_SAFETY_CAP } from './values';

const MAX_TABLE_PREFIXES = LAYOUT_PARAGRAPH_SAFETY_CAP;
const MAX_TABLE_PREFIX_LENGTH = 24;
const LINE_BREAK = /[\r\n]/u;

/** True for a non-empty, CR/LF-free prefix of at most 24 UTF-16 units. */
export function isUsableTablePrefix(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_TABLE_PREFIX_LENGTH &&
    !LINE_BREAK.test(value)
  );
}

/**
 * Validates and sanitizes the wire `tablePrefixes` value.
 *
 * - `undefined` -> `[]` (no prefixes);
 * - non-array, too many items, or any non-string item -> `null` (`payload-invalid`);
 * - otherwise -> only usable prefixes (empty/CR-LF/too-long strings dropped).
 */
export function sanitizeTablePrefixes(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TABLE_PREFIXES) return null;
  const prefixes: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    if (isUsableTablePrefix(item)) prefixes.push(item);
  }
  return prefixes;
}
