import { parseReviewUsage, type ReviewUsage } from '../provider/usage';
import { findPreferredOccurrences } from './source-locate';

/** Numeric evidence only, page memory only. No copied document text or IDs. */
export interface SourceObservation {
  matches: number;
  chars: number;
  line: number | null;
  tail: number | null;
}
export interface SourceEvidence {
  initial: SourceObservation;
  current: SourceObservation;
  stage: 'review' | 'reveal' | 'accept' | 'verified-write';
}
export function observeSource(text: string, original: string): SourceObservation {
  const positions = findPreferredOccurrences(text, original);
  const start = positions.length === 1 ? positions[0]! : null;
  let line: number | null = null;
  if (start !== null) {
    line = 1;
    for (let i = 0; i < start; i += 1) {
      if (text.charCodeAt(i) === 10) line += 1;
    }
  }
  return {
    matches: positions.length, chars: text.length,
    line,
    tail: start === null ? null : text.length - start - original.length,
  };
}

export const REVIEW_PHASES = ['request', 'first-data', 'answer', 'response', 'parsed'] as const;
export type ReviewPhase = (typeof REVIEW_PHASES)[number];
export interface ReviewPhaseProgress {
  type: 'docreview-review-phase'; requestId: string; phase: ReviewPhase; elapsedMs: number;
}
export function parseReviewPhaseProgress(value: unknown): ReviewPhaseProgress | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 4 || !keys.every((key) => typeof key === 'string' &&
    ['type', 'requestId', 'phase', 'elapsedMs'].includes(key) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'))) return null;
  const r = value as Record<string, unknown>;
  if (r.type !== 'docreview-review-phase' || typeof r.requestId !== 'string' ||
    r.requestId.length === 0 || r.requestId.length > 128 || /[\r\n]/u.test(r.requestId) ||
    !REVIEW_PHASES.includes(r.phase as ReviewPhase) || typeof r.elapsedMs !== 'number' ||
    !Number.isFinite(r.elapsedMs) || r.elapsedMs < 0 || r.elapsedMs > 1_300_000) return null;
  return { type: r.type, requestId: r.requestId, phase: r.phase as ReviewPhase, elapsedMs: r.elapsedMs };
}
export interface ReviewTiming {
  usage?: ReviewUsage;
  totalMs: number;
  preparationMs: number | null;
  roundTripMs: number | null;
  localMs: number | null;
  provider: Partial<Record<ReviewPhase, number>>;
  finished: boolean;
}

export function parseReviewUsageProgress(value: unknown): { requestId: string; usage: ReviewUsage } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 3 || keys.some(k => typeof k !== 'string' || !['type','requestId','usage'].includes(k) || !Object.hasOwn(Object.getOwnPropertyDescriptor(value,k) ?? {}, 'value'))) return null;
  const r = value as Record<string, unknown>;
  if (r.type !== 'docreview-review-usage' || typeof r.requestId !== 'string' || !r.requestId.length || r.requestId.length > 128 || /[\r\n]/u.test(r.requestId)) return null;
  const usage = parseReviewUsage(r.usage);
  return usage ? { requestId: r.requestId, usage } : null;
}
