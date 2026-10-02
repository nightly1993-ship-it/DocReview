/**
 * Shared source matching for review cards, Accept, and read-only jump.
 * Isolated and MAIN both require a substring-unique write payload; this module
 * only decides which needle occurrence is eligible before that expansion.
 */

export const MAX_UNIQUE_EXPAND = 64;
export const MAX_SOURCE_CONTEXT = 2048;

function isAsciiTokenChar(character: string | undefined): boolean {
  if (character === undefined) return false;
  const code = character.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 45 ||
    code === 46 ||
    code === 95
  );
}

export function findAllOccurrences(haystack: string, needle: string): number[] {
  if (needle.length === 0) return [];
  const positions: number[] = [];
  let index = haystack.indexOf(needle, 0);
  while (index !== -1) {
    positions.push(index);
    index = haystack.indexOf(needle, index + 1);
  }
  return positions;
}

export function isStandaloneMatch(
  haystack: string,
  start: number,
  length: number,
): boolean {
  if (length <= 0 || start < 0 || start + length > haystack.length) return false;
  const before = start === 0 ? undefined : haystack[start - 1];
  const after =
    start + length >= haystack.length ? undefined : haystack[start + length];
  return !isAsciiTokenChar(before) && !isAsciiTokenChar(after);
}

/** Prefer whole-token hits when any exist; otherwise keep every substring. */
export function findPreferredOccurrences(
  haystack: string,
  needle: string,
): number[] {
  const all = findAllOccurrences(haystack, needle);
  const standalone = all.filter((start) =>
    isStandaloneMatch(haystack, start, needle.length),
  );
  return standalone.length > 0 ? standalone : all;
}

function occursOnce(haystack: string, start: number, end: number): boolean {
  if (end <= start) return false;
  const slice = haystack.slice(start, end);
  const first = haystack.indexOf(slice);
  return first !== -1 && haystack.indexOf(slice, first + 1) === -1;
}

/** Grow a unique token hit until the window itself is substring-unique. */
export function expandToUniqueSlice(
  haystack: string,
  start: number,
  end: number,
  maxExtra: number = MAX_UNIQUE_EXPAND,
): { start: number; end: number } | null {
  if (start < 0 || end > haystack.length || end <= start) return null;
  let left = start;
  let right = end;
  if (occursOnce(haystack, left, right)) return { start: left, end: right };
  let extra = 0;
  while (extra < maxExtra && right - left < MAX_SOURCE_CONTEXT) {
    let grew = false;
    if (left > 0) {
      left -= 1;
      extra += 1;
      grew = true;
      if (occursOnce(haystack, left, right)) return { start: left, end: right };
    }
    if (right < haystack.length && right - left < MAX_SOURCE_CONTEXT) {
      right += 1;
      extra += 1;
      grew = true;
      if (occursOnce(haystack, left, right)) return { start: left, end: right };
    }
    if (!grew) break;
  }
  return null;
}

export function locatePreferredUnique(
  haystack: string,
  needle: string,
): { start: number; end: number } | null {
  if (needle.length === 0) return null;
  const preferred = findPreferredOccurrences(haystack, needle);
  if (preferred.length !== 1) return null;
  const start = preferred[0]!;
  return expandToUniqueSlice(haystack, start, start + needle.length);
}
