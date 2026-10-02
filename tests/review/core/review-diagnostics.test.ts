import { describe, expect, it } from 'vitest';
import { observeSource, parseReviewPhaseProgress } from '../../../src/review/core/review-diagnostics';

describe('bounded in-memory review diagnostics', () => {
  it('observes missing, unique, and duplicate sources without retaining text', () => {
    expect(observeSource('正文\ntest\n结束', 'test')).toEqual({ matches: 1, chars: 10, line: 2, tail: 3 });
    expect(observeSource('正文', 'test')).toEqual({ matches: 0, chars: 2, line: null, tail: null });
    expect(observeSource('test\ntest', 'test').matches).toBe(2);
    expect(JSON.stringify(observeSource('秘密正文', '秘密'))).not.toContain('秘密');
  });
  it('rejects extra data, invalid phases, getters and invalid durations without evaluating them', () => {
    const valid = { type: 'docreview-review-phase', requestId: 'req', phase: 'response', elapsedMs: 1200 };
    expect(parseReviewPhaseProgress(valid)).toEqual(valid);
    for (const bad of [{ ...valid, text: '正文' }, { ...valid, phase: 'save' },
      ...[-1, Infinity, NaN, 1_300_001, '20'].map((elapsedMs) => ({ ...valid, elapsedMs })),
      { ...valid, get elapsedMs() { throw new Error('must not invoke'); } }]) {
      expect(parseReviewPhaseProgress(bad)).toBeNull();
    }
  });
});
