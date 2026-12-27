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
  if (occursOnce(haystack, start, end)) return { start, end };

  const stepLeft = (pos: number, stopAtLineBreak: boolean): number | null => {
    if (pos <= 0) return null;
    const prev = haystack.charCodeAt(pos - 1);
    if (prev === 7 || (stopAtLineBreak && (prev === 10 || prev === 13))) return null;
    // Keep UTF-16 surrogate pairs indivisible.
    if (prev >= 0xdc00 && prev <= 0xdfff && pos >= 2) {
      const high = haystack.charCodeAt(pos - 2);
      if (high >= 0xd800 && high <= 0xdbff) return pos - 2;
    }
    return pos - 1;
  };
  const stepRight = (pos: number, stopAtLineBreak: boolean): number | null => {
    if (pos >= haystack.length) return null;
    const next = haystack.charCodeAt(pos);
    if (next === 7 || (stopAtLineBreak && (next === 10 || next === 13))) return null;
    if (next >= 0xd800 && next <= 0xdbff && pos + 1 < haystack.length) {
      const low = haystack.charCodeAt(pos + 1);
      if (low >= 0xdc00 && low <= 0xdfff) return pos + 2;
    }
    return pos + 1;
  };

  // Prefer staying within the same paragraph first; only cross line breaks if needed (never \u0007).
  for (const stopAtLineBreak of [true, false]) {
    let left = start;
    let right = end;
    let extra = 0;
    while (extra < maxExtra && right - left < MAX_SOURCE_CONTEXT) {
      let grew = false;
      const nextLeft = stepLeft(left, stopAtLineBreak);
      if (nextLeft !== null && right - nextLeft <= MAX_SOURCE_CONTEXT) {
        extra += left - nextLeft;
        left = nextLeft;
        grew = true;
        if (occursOnce(haystack, left, right)) return { start: left, end: right };
      }
      const nextRight = stepRight(right, stopAtLineBreak);
      if (nextRight !== null && nextRight - left <= MAX_SOURCE_CONTEXT) {
        extra += nextRight - right;
        right = nextRight;
        grew = true;
        if (occursOnce(haystack, left, right)) return { start: left, end: right };
      }
      if (!grew) break;
    }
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
