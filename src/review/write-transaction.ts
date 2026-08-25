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

import type { CandidateRejectionReason } from '../domain/review';
import type { TextRange } from '../domain/review';

export type WriteErrorCode =
  | 'not-trusted'
  | 'document-changed'
  | 'source-not-found'
  | 'source-ambiguous'
  | 'no-change'
  | 'target-ambiguous'
  | 'range-mismatch'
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

export function locateUniqueRawRange(
  rawText: string,
  originalText: string,
): { start: number; end: number } | null {
  if (originalText.length === 0) return null;
  const needles = [originalText];
  if (originalText.includes('\n')) {
    needles.push(originalText.replace(/\n/g, '\r'));
    needles.push(originalText.replace(/\n/g, '\r\n'));
  }
  let match: { start: number; end: number } | null = null;
  for (const needle of needles) {
    const first = rawText.indexOf(needle);
    if (first === -1) continue;
    if (rawText.indexOf(needle, first + 1) !== -1) return null;
    const next = { start: first, end: first + needle.length };
    if (match !== null && (match.start !== next.start || match.end !== next.end)) {
      return null;
    }
    match = next;
  }
  return match;
}

export function isRestoreVerified(
  normalizedAfter: string,
  freshNormalized: string,
): boolean {
  return normalizedAfter === freshNormalized;
}
