import { describe, expect, it } from 'vitest';

import type { RuleId } from '../../../src/domain/review';
import { normalizeLineEndings } from '../../../src/document/normalizer';
import type { ValidatedGatewayIssue } from '../../../src/review/gateway/gateway-schema';
import { resolveIssues } from '../../../src/review/core/local-resolver';
import { RuleCatalog } from '../../../src/review/core/rule-catalog';

const catalogResult = RuleCatalog.create([
  { ruleId: 'grammar.comma' as RuleId, title: '逗号', basis: 'GB/T 15834' },
]);
if (!catalogResult.ok) {
  throw new Error('test catalog invalid');
}
const catalog = catalogResult.value;

function snapshot(text: string) {
  return normalizeLineEndings(text);
}

function issue(overrides: Partial<ValidatedGatewayIssue> = {}): ValidatedGatewayIssue {
  return {
    ruleId: 'grammar.comma',
    originalText: 'a, and',
    suggestedText: 'a and',
    explanation: 'x',
    ...overrides,
  };
}

describe('resolveIssues', () => {
  it('resolves a unique exact match with local ranges and controlled basis', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('The a, and b.');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue()],
    });
    expect(report.rejected).toEqual([]);
    expect(report.resolved).toHaveLength(1);
    const resolved = report.resolved[0]!;
    expect(resolved.normalizedRange).toEqual({ start: 4, end: 10 });
    expect(resolved.rawRange).toEqual({ start: 4, end: 10 });
    expect(resolved.title).toBe('逗号');
    expect(resolved.basis).toBe('GB/T 15834');
    expect(resolved.originalText).toBe('a, and');
    expect(resolved.suggestedText).toBe('a and');
    expect(resolved.explanation).toBe('x');
  });

  it('rejects a candidate whose source text is absent', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('nothing here');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue({ originalText: 'missing text' })],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([
      { candidateIndex: 0, reason: 'source-not-found' },
    ]);
  });

  it('rejects a candidate whose source is ambiguous due to overlapping matches', () => {
    // 'ana' occurs at 1 and 3 in 'banana' (overlapping).
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('banana');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue({ originalText: 'ana' })],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([
      { candidateIndex: 0, reason: 'source-ambiguous' },
    ]);
  });

  it('resolves a short identifier nested inside a longer one', () => {
    const text = '编号SZW-ZN-BF-；表ZW-ZN-BF-结束';
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot(text);
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [
        issue({
          originalText: 'ZW-ZN-BF-',
          suggestedText: 'SZW-ZN-BF-',
        }),
      ],
    });
    expect(report.rejected).toEqual([]);
    expect(report.resolved).toHaveLength(1);
    const resolved = report.resolved[0]!;
    expect(resolved.originalText).toContain('ZW-ZN-BF-');
    expect(resolved.originalText).not.toContain('编号SZW-ZN-BF-');
    expect(resolved.suggestedText).toContain('SZW-ZN-BF-');
    expect(normalizedText.slice(resolved.normalizedRange.start, resolved.normalizedRange.end)).toBe(
      resolved.originalText,
    );
    expect(normalizedText.indexOf(resolved.originalText)).toBe(
      normalizedText.lastIndexOf(resolved.originalText),
    );
  });

  it('still rejects two complete identical identifiers', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot(
      'ZW-ZN-BF-；ZW-ZN-BF-',
    );
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [
        issue({ originalText: 'ZW-ZN-BF-', suggestedText: 'SZW-ZN-BF-' }),
      ],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([
      { candidateIndex: 0, reason: 'source-ambiguous' },
    ]);
  });

  it('rejects an unknown rule id', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('a, and');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue({ ruleId: 'not-in-catalog' })],
    });
    expect(report.rejected).toEqual([
      { candidateIndex: 0, reason: 'unknown-rule-id' },
    ]);
  });

  it('rejects a no-change suggestion', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('a, and');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue({ suggestedText: 'a, and' })],
    });
    expect(report.rejected).toEqual([{ candidateIndex: 0, reason: 'no-change' }]);
  });

  it('marks every member of overlapping ranges as range-conflict', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('abc');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [
        issue({ originalText: 'ab', suggestedText: 'x' }),
        issue({ originalText: 'bc', suggestedText: 'y' }),
      ],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([
      { candidateIndex: 0, reason: 'range-conflict' },
      { candidateIndex: 1, reason: 'range-conflict' },
    ]);
  });

  it('keeps non-overlapping resolved candidates together', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('ab cd');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [
        issue({ originalText: 'ab', suggestedText: 'x' }),
        issue({ originalText: 'cd', suggestedText: 'y' }),
      ],
    });
    expect(report.rejected).toEqual([]);
    expect(report.resolved.map((r) => r.candidateIndex)).toEqual([0, 1]);
    expect(report.resolved[0]!.normalizedRange).toEqual({ start: 0, end: 2 });
    expect(report.resolved[1]!.normalizedRange).toEqual({ start: 3, end: 5 });
  });

  it('maps CRLF raw ranges through the boundary map', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('x\r\na, and\r\ny');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue()],
    });
    expect(report.rejected).toEqual([]);
    const resolved = report.resolved[0]!;
    expect(resolved.normalizedRange).toEqual({ start: 2, end: 8 });
    expect(resolved.rawRange).toEqual({ start: 3, end: 9 });
  });

  it('returns an empty report for an empty candidate list', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('a');
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([]);
  });

  it('is deterministic and preserves candidate order in the report', () => {
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot('ab cd ef');
    const candidates = [
      issue({ originalText: 'ef', suggestedText: 'z' }),
      issue({ originalText: 'ab', suggestedText: 'x' }),
      issue({ originalText: 'zzz', suggestedText: 'q' }),
    ];
    const first = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates,
    });
    const second = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates,
    });
    expect(second).toEqual(first);
    expect(first.resolved.map((r) => r.candidateIndex)).toEqual([0, 1]);
    expect(first.rejected.map((r) => r.candidateIndex)).toEqual([2]);
  });

  it('A-19: rejects a resolved context whose expanded suggested text exceeds 2048 chars', () => {
    const text = '编号ZW-；表ZW-结束';
    const { normalizedText, normalizedBoundaryToRawBoundary } = snapshot(text);
    const report = resolveIssues({
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      catalog,
      candidates: [issue({ originalText: 'ZW-', suggestedText: 'X'.repeat(2049) })],
    });
    expect(report.resolved).toEqual([]);
    expect(report.rejected).toEqual([{ candidateIndex: 0, reason: 'source-ambiguous' }]);
  });
});
