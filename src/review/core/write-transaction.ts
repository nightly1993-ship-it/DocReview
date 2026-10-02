/**
 * M4 write-transaction helpers for the Isolated coordinator. All pure and
 * dependency-free so the accept flow is unit-testable without a browser:
 *
 * - maps a LocalResolver rejection reason to a write error code;
 * - computes the expected normalized text after a single replacement;
 * - verifies a post-write re-read against that expectation.
 *
 * The one-shot WPS mutation lives in `src/wps/one-shot-write.ts`; this module
 * never touches WPS, storage, network, or the DOM.
 */

import type { CandidateRejectionReason } from '../../domain/review';
import type { TextRange } from '../../domain/review';
import {
  mapNormalizedRangeToRaw,
  normalizeLineEndings,
} from '../../document/normalizer';
import {
  expandToUniqueSlice,
  findPreferredOccurrences,
} from './source-locate';

export type WriteErrorCode =
  | 'not-trusted'
  | 'document-changed'
  | 'source-not-found'
  | 'source-ambiguous'
  | 'no-change'
  | 'target-ambiguous'
  | 'range-mismatch'
  | 'boundary-unsupported'
  | 'write-failed'
  | 'verify-failed'
  | 'restore-failed'
  | 'uncertain'
  | 'write-locked'
  | 'payload-invalid'
  | 'internal-error'
  | 'inject-failed';

export type WriteStatus =
  | 'idle'
  | 'writing'
  | 'verified'
  | 'restored'
  | 'failed'
  | 'uncertain';

/**
 * Write-path session check. Whole-document raw/normalized drift is not a
 * write gate: Accept relocates the issue in the fresh text and MAIN still
 * verifies the unique Range. A different page session stays document-changed.
 */
export function isReviewedSessionCurrent(
  identity: { documentSessionId: string } | null,
  sessionId: string,
): boolean {
  return identity !== null && identity.documentSessionId === sessionId;
}

/** Maps a LocalResolver rejection reason to the M4 write error code. */
export function mapRejectionReason(
  reason: CandidateRejectionReason | undefined,
): WriteErrorCode {
  switch (reason) {
    case 'source-not-found':
      return 'source-not-found';
    case 'source-ambiguous':
      return 'source-ambiguous';
    case 'no-change':
      return 'no-change';
    case 'unknown-rule-id':
      return 'source-not-found';
    case 'range-conflict':
      return 'source-ambiguous';
    default:
      return 'source-not-found';
  }
}

/**
 * Expected normalized document text after replacing `normalizedRange` with
 * `suggestedText`. Only the single range changes; everything else is kept.
 */
export function expectedAfterNormalized(
  normalizedText: string,
  normalizedRange: TextRange,
  suggestedText: string,
): string {
  return (
    normalizedText.slice(0, normalizedRange.start) +
    suggestedText +
    normalizedText.slice(normalizedRange.end)
  );
}

/** True when the fresh re-read matches the expected post-write text. */
export function isWriteVerified(
  normalizedAfter: string,
  expectedNormalized: string,
): boolean {
  return normalizedAfter === expectedNormalized;
}

/** True when the restore re-read returns the original fresh snapshot text. */
/**
 * Locate `originalText` uniquely in the fresh raw WPS string, trying LF / CR /
 * CRLF variants. Returns the raw [start, end) to pass to Range().
 */
/** Drop leading/trailing CR/LF so a replace does not eat the paragraph mark. */
/**
 * Smallest middle span that turns originalText into suggestedText.
 * Indices are within originalText / suggestedText, not the full document.
 */
export function minimalReplaceSpan(
  originalText: string,
  suggestedText: string,
): { originalStart: number; originalEnd: number; insertText: string } {
  let prefix = 0;
  const limit = Math.min(originalText.length, suggestedText.length);
  while (prefix < limit && originalText[prefix] === suggestedText[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < originalText.length - prefix &&
    suffix < suggestedText.length - prefix &&
    originalText[originalText.length - 1 - suffix] ===
      suggestedText[suggestedText.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    originalStart: prefix,
    originalEnd: originalText.length - suffix,
    insertText: suggestedText.slice(prefix, suggestedText.length - suffix),
  };
}

export function shrinkRangeExcludingBreaks(
  rawText: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let nextStart = start;
  let nextEnd = end;
  while (
    nextStart < nextEnd &&
    (rawText[nextStart] === '\r' || rawText[nextStart] === '\n')
  ) {
    nextStart += 1;
  }
  while (
    nextEnd > nextStart &&
    (rawText[nextEnd - 1] === '\r' || rawText[nextEnd - 1] === '\n')
  ) {
    nextEnd -= 1;
  }
  return { start: nextStart, end: nextEnd };
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (needle.length === 0) return [];
  const positions: number[] = [];
  let index = haystack.indexOf(needle, 0);
  while (index !== -1) {
    positions.push(index);
    index = haystack.indexOf(needle, index + 1);
  }
  return positions;
}

function originalTextNeedles(originalText: string): string[] {
  const needles = [originalText];
  if (originalText.includes('\n')) {
    needles.push(originalText.replace(/\n/g, '\r'));
    needles.push(originalText.replace(/\n/g, '\r\n'));
  }
  if (originalText.includes('\r') && !originalText.includes('\n')) {
    needles.push(originalText.replace(/\r/g, '\n'));
  }
  return needles.filter((needle, index) => needles.indexOf(needle) === index);
}

export function locateUniqueRawRange(
  rawText: string,
  originalText: string,
): { start: number; end: number } | null {
  if (originalText.length === 0) return null;
  const needles = originalTextNeedles(originalText);
  let match: { start: number; end: number } | null = null;
  for (const needle of needles) {
    const preferred = findPreferredOccurrences(rawText, needle);
    if (preferred.length === 0) continue;
    if (preferred.length !== 1) return null;
    const start = preferred[0]!;
    const expanded = expandToUniqueSlice(rawText, start, start + needle.length);
    if (expanded === null) return null;
    if (match !== null && (match.start !== expanded.start || match.end !== expanded.end)) {
      return null;
    }
    match = expanded;
  }
  return match;
}

/**
 * Read-only jump locator: first raw occurrence, including when the snippet
 * appears more than once. Accept/write still uses locateUniqueRawRange.
 */
const REVEAL_FOLD_SPACE = /[\u3000\u00a0\u2000-\u200A\u202F\u205F \t\n\r]/u;
const REVEAL_MIN_FOLDED = 4;

function foldRevealChar(character: string): string | undefined {
  if (REVEAL_FOLD_SPACE.test(character)) return undefined;
  switch (character) {
    case '，':
    case '、':
      return ',';
    case '。':
      return '.';
    case '：':
      return ':';
    case '；':
      return ';';
    case '（':
      return '(';
    case '）':
      return ')';
    case '“':
    case '”':
    case '"':
    case '‘':
    case '’':
    case "'":
    case '「':
    case '」':
    case '『':
    case '』':
      return undefined;
    default:
      return character;
  }
}

function foldRevealWithMap(text: string): { folded: string; rawAt: number[] } {
  let folded = '';
  const rawAt: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (character.charCodeAt(0) === 7) continue;
    if (character === '\r' && text[index + 1] === '\n') {
      index += 1;
      continue;
    }
    const foldedChar = foldRevealChar(character);
    if (foldedChar === undefined) continue;
    folded += foldedChar;
    rawAt.push(index);
  }
  return { folded, rawAt };
}

function locateFoldedRevealRange(
  rawText: string,
  originalText: string,
): { start: number; end: number; occurrenceCount: number } | null {
  const needleSource = foldRevealWithMap(originalText.trim());
  const foldedNeedle = needleSource.folded.replace(/[.,;:]+$/u, '');
  if (foldedNeedle.length < REVEAL_MIN_FOLDED) return null;
  const haystack = foldRevealWithMap(rawText);
  const positions = findAllOccurrences(haystack.folded, foldedNeedle);
  if (positions.length === 0) return null;
  const foldedStart = positions[0]!;
  const rawStart = haystack.rawAt[foldedStart];
  const rawLast = haystack.rawAt[foldedStart + foldedNeedle.length - 1];
  if (rawStart === undefined || rawLast === undefined) return null;
  return {
    start: rawStart,
    end: rawLast + 1,
    occurrenceCount: positions.length,
  };
}

export function locateRevealRawRange(
  rawText: string,
  originalText: string,
): { start: number; end: number; occurrenceCount: number } | null {
  if (originalText.length === 0) return null;
  const trimmed = originalText.trim();
  for (const source of [originalText, trimmed]) {
    if (source.length === 0) continue;
    for (const needle of originalTextNeedles(source)) {
      const positions = findPreferredOccurrences(rawText, needle);
      if (positions.length === 0) continue;
      let start = positions[0]!;
      let end = start + needle.length;
      if (positions.length === 1) {
        const expanded = expandToUniqueSlice(rawText, start, end);
        if (expanded !== null) {
          start = expanded.start;
          end = expanded.end;
        }
      }
      return {
        start,
        end,
        occurrenceCount: positions.length,
      };
    }
  }
  const snapshot = normalizeLineEndings(rawText);
  for (const source of [originalText, trimmed]) {
    if (source.length === 0) continue;
    for (const needle of originalTextNeedles(source)) {
      const normalizedNeedle = needle.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const positions = findPreferredOccurrences(
        snapshot.normalizedText,
        normalizedNeedle,
      );
      if (positions.length === 0) continue;
      let start = positions[0]!;
      let end = start + normalizedNeedle.length;
      if (positions.length === 1) {
        const expanded = expandToUniqueSlice(
          snapshot.normalizedText,
          start,
          end,
        );
        if (expanded !== null) {
          start = expanded.start;
          end = expanded.end;
        }
      }
      const rawRange = mapNormalizedRangeToRaw(
        snapshot.normalizedBoundaryToRawBoundary,
        snapshot.normalizedText.length,
        { start, end },
      );
      return {
        start: rawRange.start,
        end: rawRange.end,
        occurrenceCount: positions.length,
      };
    }
  }
  return locateFoldedRevealRange(rawText, originalText);
}

export function isRestoreVerified(
  normalizedAfter: string,
  freshNormalized: string,
): boolean {
  return normalizedAfter === freshNormalized;
}
