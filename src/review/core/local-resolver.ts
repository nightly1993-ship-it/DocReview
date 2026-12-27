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
} from '../../domain/review';
import { mapNormalizedRangeToRaw } from '../../document/normalizer';
import type { ValidatedGatewayIssue } from '../gateway/gateway-schema';
import type { RuleCatalog } from './rule-catalog';
import {
  expandToUniqueSlice,
  findPreferredOccurrences,
  MAX_SOURCE_CONTEXT,
} from './source-locate';

export interface ResolveIssuesInput {
  /** Normalized snapshot text (the local source of truth). */
  normalizedText: string;
  /** Boundary map produced by the same normalizeLineEndings call. */
  boundaryMap: readonly number[];
  catalog: RuleCatalog;
  candidates: readonly ValidatedGatewayIssue[];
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

    const positions = findPreferredOccurrences(
      normalizedText,
      candidate.originalText,
    );
    if (positions.length === 0) {
      rejected.push({ candidateIndex: i, reason: 'source-not-found' });
      continue;
    }
    if (positions.length > 1) {
      rejected.push({ candidateIndex: i, reason: 'source-ambiguous' });
      continue;
    }

    const start = positions[0]!;
    const needleEnd = start + candidate.originalText.length;
    const expanded = expandToUniqueSlice(normalizedText, start, needleEnd);
    if (expanded === null) {
      rejected.push({ candidateIndex: i, reason: 'source-ambiguous' });
      continue;
    }
    const expandedOriginal = normalizedText.slice(expanded.start, expanded.end);
    const inner = start - expanded.start;
    const expandedSuggested =
      expandedOriginal.slice(0, inner) +
      candidate.suggestedText +
      expandedOriginal.slice(inner + candidate.originalText.length);
    if (expandedSuggested.length > MAX_SOURCE_CONTEXT) {
      rejected.push({ candidateIndex: i, reason: 'source-ambiguous' });
      continue;
    }
    const normalizedRange: TextRange = expanded;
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
      originalText: expandedOriginal,
      suggestedText: expandedSuggested,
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
