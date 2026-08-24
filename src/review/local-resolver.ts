/**
 * Local resolution of validated Gateway candidates against a local snapshot.
 * Positions are derived only from the local normalized snapshot and its
 * boundary map; no model offset or basis text participates.
 */

import type {
  CandidateRejectionReason,
  RejectedCandidate,
  ResolutionReport,
  ResolvedIssue,
  TextRange,
} from '../domain/review';
import { mapNormalizedRangeToRaw } from '../document/normalizer';
import type { ValidatedGatewayIssue } from './gateway-schema';
import type { RuleCatalog } from './rule-catalog';

export interface ResolveIssuesInput {
  /** Normalized snapshot text (the local source of truth). */
  normalizedText: string;
  /** Boundary map produced by the same normalizeLineEndings call. */
  boundaryMap: readonly number[];
  catalog: RuleCatalog;
  candidates: readonly ValidatedGatewayIssue[];
}

/** Exact, case-sensitive occurrences; overlapping matches are found by advancing one code unit. */
function findAllOccurrences(haystack: string, needle: string): readonly number[] {
  if (needle.length === 0) {
    return [];
  }
  const positions: number[] = [];
  let index = haystack.indexOf(needle, 0);
  while (index !== -1) {
    positions.push(index);
    index = haystack.indexOf(needle, index + 1);
  }
  return positions;
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Resolves every candidate and returns a deterministic report. A rejected
 * candidate never becomes actionable. A structurally valid empty candidate
 * list yields zero resolved issues.
 */
export function resolveIssues(input: ResolveIssuesInput): ResolutionReport {
  const { normalizedText, boundaryMap, catalog, candidates } = input;

  const resolved: ResolvedIssue[] = [];
  const rejected: RejectedCandidate[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i]!;

    const rule = catalog.get(candidate.ruleId);
    if (rule === undefined) {
      rejected.push({ candidateIndex: i, reason: 'unknown-rule-id' });
      continue;
    }

    if (candidate.suggestedText === candidate.originalText) {
      rejected.push({ candidateIndex: i, reason: 'no-change' });
      continue;
    }

    const positions = findAllOccurrences(normalizedText, candidate.originalText);
    if (positions.length === 0) {
      rejected.push({ candidateIndex: i, reason: 'source-not-found' });
      continue;
    }
    if (positions.length > 1) {
      rejected.push({ candidateIndex: i, reason: 'source-ambiguous' });
      continue;
    }

    const start = positions[0]!;
    const normalizedRange: TextRange = {
      start,
      end: start + candidate.originalText.length,
    };
    const rawRange = mapNormalizedRangeToRaw(
      boundaryMap,
      normalizedText.length,
      normalizedRange,
    );

    resolved.push({
      candidateIndex: i,
      ruleId: rule.ruleId,
      title: rule.title,
      basis: rule.basis,
      originalText: candidate.originalText,
      suggestedText: candidate.suggestedText,
      explanation: candidate.explanation,
      normalizedRange,
      rawRange,
    });
  }

  // Cross-candidate overlap: every member of an overlapping group is marked
  // range-conflict. No first-wins behavior.
  const conflicted = new Set<number>();
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      if (rangesOverlap(resolved[i]!.normalizedRange, resolved[j]!.normalizedRange)) {
        conflicted.add(i);
        conflicted.add(j);
      }
    }
  }

  const finalResolved: ResolvedIssue[] = [];
  for (let i = 0; i < resolved.length; i++) {
    if (conflicted.has(i)) {
      rejected.push({
        candidateIndex: resolved[i]!.candidateIndex,
        reason: 'range-conflict' as CandidateRejectionReason,
      });
    } else {
      finalResolved.push(resolved[i]!);
    }
  }

  finalResolved.sort((a, b) => a.candidateIndex - b.candidateIndex);
  rejected.sort((a, b) => a.candidateIndex - b.candidateIndex);

  return { resolved: finalResolved, rejected };
}
