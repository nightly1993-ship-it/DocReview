/**
 * M1 domain types: branded local identifiers, text ranges, and resolution results.
 * This module only declares types and brand markers. It has no I/O, network, or
 * browser dependencies.
 */

/** Request id: 1-64 ASCII characters matching [A-Za-z0-9_-]+. */
export type RequestId = string & { readonly __brand: 'DocReviewRequestId' };

/** Controlled rule id: matches [a-z0-9][a-z0-9._-]*. */
export type RuleId = string & { readonly __brand: 'DocReviewRuleId' };

/** Local document-session id. Never appears in any Gateway payload. */
export type DocumentSessionId = string & {
  readonly __brand: 'DocReviewDocumentSessionId';
};

/** Approved profile id: 1-64 characters. */
export type ProfileId = string & { readonly __brand: 'DocReviewProfileId' };

/**
 * Half-open range [start, end) over UTF-16 code-unit boundaries.
 * Offsets are code-unit indices, not grapheme cluster indices.
 */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * An actionable issue after local resolution. Every field is derived from the
 * local snapshot and the local controlled rule catalog; no model offset, issue
 * id, basis, or range is accepted from the model.
 */
export interface ResolvedIssue {
  candidateIndex: number;
  ruleId: RuleId;
  title: string;
  basis: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
  normalizedRange: TextRange;
  rawRange: TextRange;
}

/**
 * Why a single candidate was rejected. Rejected candidates never become
 * actionable.
 */
export type CandidateRejectionReason =
  | 'unknown-rule-id'
  | 'source-not-found'
  | 'source-ambiguous'
  | 'no-change'
  | 'range-conflict';

export interface RejectedCandidate {
  candidateIndex: number;
  reason: CandidateRejectionReason;
}

/** Deterministic resolution output: resolved issues plus rejected candidates. */
export interface ResolutionReport {
  resolved: readonly ResolvedIssue[];
  rejected: readonly RejectedCandidate[];
}
