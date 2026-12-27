/**
 * Line-ending normalization and raw boundary mapping.
 * Pure text processing with no I/O, network, or browser dependencies.
 */

import type { TextRange } from '../domain/review';

export interface NormalizedSnapshot {
  normalizedText: string;
  /**
   * normalizedBoundaryToRawBoundary[i] is the raw-text UTF-16 code-unit
   * boundary that corresponds to normalized boundary i. The array length is
   * normalizedText.length + 1.
   */
  normalizedBoundaryToRawBoundary: readonly number[];
}

/** Comparison/display path: no offsets are needed, so allocate no boundary map. */
export function normalizeLineEndingsText(rawText: string): string {
  return rawText.replace(/\r\n?/gu, '\n');
}

/**
 * Normalizes line endings only:
 * - \r\n becomes \n
 * - a lone \r becomes \n
 * - every other UTF-16 code unit is preserved exactly (no trimming, no
 *   whitespace collapsing, no Unicode normalization, no case changes).
 */
export function normalizeLineEndings(rawText: string): NormalizedSnapshot {
  const firstCr = rawText.indexOf('\r');
  if (firstCr === -1) {
    const boundaryToRaw = new Array<number>(rawText.length + 1);
    for (let i = 0; i <= rawText.length; i += 1) boundaryToRaw[i] = i;
    return {
      normalizedText: rawText,
      normalizedBoundaryToRawBoundary: boundaryToRaw,
    };
  }
  const chunks: string[] = [];
  const boundaryToRaw: number[] = [0];
  let chunkStart = 0;
  let rawIndex = 0;

  while (rawIndex < rawText.length) {
    const crAt = rawText.indexOf('\r', rawIndex);
    if (crAt === -1) {
      chunks.push(rawText.slice(chunkStart));
      for (let i = rawIndex + 1; i <= rawText.length; i += 1) boundaryToRaw.push(i);
      break;
    }
    if (crAt > chunkStart) {
      chunks.push(rawText.slice(chunkStart, crAt));
    }
    for (let i = rawIndex + 1; i <= crAt; i += 1) boundaryToRaw.push(i);
    chunks.push('\n');
    if (rawText.charCodeAt(crAt + 1) === 10) {
      // The produced newline starts before \r and ends after \n.
      boundaryToRaw.push(crAt + 2);
      rawIndex = crAt + 2;
    } else {
      boundaryToRaw.push(crAt + 1);
      rawIndex = crAt + 1;
    }
    chunkStart = rawIndex;
  }

  return {
    normalizedText: chunks.join(''),
    normalizedBoundaryToRawBoundary: boundaryToRaw,
  };
}

/**
 * Converts a normalized half-open range into the corresponding raw range via
 * the boundary map.
 *
 * Preconditions:
 * - boundaryMap has length normalizedLength + 1 (the output of
 *   normalizeLineEndings for the same snapshot);
 * - range.start and range.end are integers with
 *   0 <= range.start <= range.end <= normalizedLength.
 *
 * Violating a precondition throws RangeError. The resolver only passes ranges
 * derived from indexOf results, which always satisfy the preconditions.
 */
export function mapNormalizedRangeToRaw(
  boundaryMap: readonly number[],
  normalizedLength: number,
  range: TextRange,
): TextRange {
  if (
    boundaryMap.length !== normalizedLength + 1 ||
    !Number.isInteger(range.start) ||
    !Number.isInteger(range.end) ||
    range.start < 0 ||
    range.end < range.start ||
    range.end > normalizedLength
  ) {
    throw new RangeError(
      `invalid normalized range ${range.start}-${range.end} or boundary map`,
    );
  }
  return { start: boundaryMap[range.start]!, end: boundaryMap[range.end]! };
}
