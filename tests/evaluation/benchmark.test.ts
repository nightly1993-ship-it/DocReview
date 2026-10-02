import { expect, it } from 'vitest';
import dataset from '../fixtures/review-benchmark.json';
import { referenceResponses, scoreBenchmark } from '../../scripts/review-benchmark.mjs';
it('validates the synthetic labelled sources and scores the reference exactly', () => {
  expect(new Set(dataset.cases.map(c => c.id)).size).toBe(dataset.cases.length);
  for (const c of dataset.cases) for (const gold of c.expected) {
    expect(c.text.split(gold.originalText).length).toBe(2);
    expect(gold.suggestedTexts.every(t => t !== gold.originalText)).toBe(true);
  }
  expect(scoreBenchmark(dataset, referenceResponses(dataset))).toMatchObject({ cases:12, recall:1, precision:1, uniqueSourceRate:1, missingSources:0 });
});
it('counts duplicate corrections, invented quotes, misses, ambiguity and failures', () => {
  const responses = referenceResponses(dataset);
  responses[0]!.issues.push(responses[0]!.issues[0]!, { originalText:'不存在的文字',suggestedText:'虚构' });
  responses[8]!.issues = [{ originalText:'按排', suggestedText:'安排' }];
  expect(scoreBenchmark(dataset,responses)).toMatchObject({ falsePositive:3, missingSources:1, missed:2 });
  expect(() => scoreBenchmark(dataset,[responses[0]!,responses[0]!])).toThrow();
});
