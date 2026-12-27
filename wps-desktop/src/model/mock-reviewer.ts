/**
 * Mock review for testing the accept path without a model or network.
 *
 * Deterministic suggestions for a fixed list of typos, plus one reminder
 * without replacement text, built from the request text alone; when the
 * request carries automatic numbers, an automatic “二、” is asked to become
 * “三、” (the prompt's number-change form). Guarded: it
 * only answers while the active document's file name starts with
 * `docreview-test-` (the synthetic test corpus), so it can never produce
 * cards for a real document. Nothing leaves the task pane.
 */

import type { ReviewNumbering } from '../../../src/review/core/numbering-context';
import type { ValidatedGatewayIssue } from '../../../src/review/gateway/gateway-schema';
import type { DeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';

export const MOCK_DOCUMENT_PREFIX = 'docreview-test-';

export const MOCK_TYPOS: readonly (readonly [string, string])[] = [
  ['文挡', '文档'], ['贯切', '贯彻'], ['既使', '即使'], ['按排', '安排'], ['部暑', '部署'],
];

const CONTEXT = 6;
/** Paragraph, cell, line and page breaks split quotes (a model quote never spans them here). */
const SEGMENT_BREAKS = ['\n', '\u0007', '\u000b', '\f'];
const segments = (text: string): string[] =>
  SEGMENT_BREAKS.reduce<string[]>((parts, mark) => parts.flatMap((part) => part.split(mark)), [text]);

export function isMockDocument(identity: string | null): boolean {
  if (identity === null) return false;
  const name = identity.split(/[\\/]/u).pop() ?? '';
  return name.startsWith(MOCK_DOCUMENT_PREFIX);
}

/** Suggestions the mock reviewer returns for a normalized document text. */
export function mockIssues(text: string, numbering?: ReviewNumbering): ValidatedGatewayIssue[] {
  const issues: ValidatedGatewayIssue[] = [];
  const lines = text.split('\n');
  for (const row of numbering?.paragraphs ?? []) {
    const head = (lines[row.line - 1] ?? '').slice(0, 2);
    if (row.label !== '二、' || head.length < 2) continue;
    issues.push({ ruleId: 'official-format', originalText: `二、${head}`, suggestedText: `三、${head}`, explanation: '（模拟核稿）编号应顺延为“三、”。' });
  }
  for (const segment of segments(text)) {
    for (const [wrong, right] of MOCK_TYPOS) {
      let at = segment.indexOf(wrong);
      while (at >= 0) {
        const start = Math.max(0, at - CONTEXT);
        const end = Math.min(segment.length, at + wrong.length + CONTEXT);
        const quote = segment.slice(start, end);
        issues.push({
          ruleId: 'typo-correction',
          originalText: quote,
          suggestedText: quote.replace(wrong, right),
          explanation: `（模拟核稿）“${wrong}”应为“${right}”。`,
        });
        at = segment.indexOf(wrong, at + wrong.length);
      }
    }
    const line = segment.trim();
    if (line.startsWith('特此')) {
      issues.push({ ruleId: 'typo-correction', originalText: line, suggestedText: line, explanation: '（模拟核稿）请核实结束语是否需要。' });
    }
  }
  return issues;
}

export function createMockReviewer(activeIdentity: () => string | null): DeepSeekReviewer {
  return {
    review: async (request) => {
      if (!isMockDocument(activeIdentity())) return { ok: false, error: 'no-key' };
      return { ok: true, value: { schemaVersion: 1, requestId: request.requestId, issues: mockIssues(request.text, request.numbering) } };
    },
    chat: async () => ({ ok: false, error: 'upstream-failed' }),
  };
}
