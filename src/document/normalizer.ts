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

/**
 * Normalizes line endings only:
 * - \r\n becomes \n
 * - a lone \r becomes \n
 * - every other UTF-16 code unit is preserved exactly (no trimming, no
 *   whitespace collapsing, no Unicode normalization, no case changes).
 */
export function normalizeLineEndings(rawText: string): NormalizedSnapshot {
  const normalized: string[] = [];
  const boundaryToRaw: number[] = [0];
  let rawIndex = 0;

  while (rawIndex < rawText.length) {
    const codeUnit = rawText[rawIndex]!;
    if (codeUnit === '\r') {
      if (rawText[rawIndex + 1] === '\n') {
        normalized.push('\n');
        // The produced newline starts before \r and ends after \n.
        boundaryToRaw.push(rawIndex + 2);
        rawIndex += 2;
      } else {
        normalized.push('\n');
        boundaryToRaw.push(rawIndex + 1);
        rawIndex += 1;
      }
    } else {
      normalized.push(codeUnit);
      boundaryToRaw.push(rawIndex + 1);
      rawIndex += 1;
    }
  }

  return {
    normalizedText: normalized.join(''),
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
