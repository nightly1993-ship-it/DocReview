import { readFile } from 'node:fs/promises';
import { URL, fileURLToPath } from 'node:url';

/** Offline scoring only. Inputs must correspond to synthetic fixture IDs; output never contains text. */
export function scoreBenchmark(dataset, responses) {
  if (dataset.synthetic !== true || !Array.isArray(dataset.cases) || !Array.isArray(responses)) throw new Error('Invalid synthetic benchmark');
  const known = new Map(dataset.cases.map(c => [c.id, c]));
  const seen = new Set();
  let truePositive = 0, falsePositive = 0, expected = 0, uniqueSources = 0, missingSources = 0, predictions = 0, failed = 0;
  const latencies = [], outputs = [];
  for (const response of responses) {
    const sample = known.get(response.caseId);
    if (!sample || seen.has(response.caseId) || !Array.isArray(response.issues) || response.issues.length > 100) throw new Error('Unknown, repeated or invalid case');
    seen.add(response.caseId); expected += sample.expected.length;
    if (response.ok === false) failed++;
    const matched = new Set();
    for (const issue of response.issues) {
      if (typeof issue.originalText !== 'string' || !issue.originalText.trim() || issue.originalText.length > 12000 || typeof issue.suggestedText !== 'string' || issue.suggestedText.length > 12000) throw new Error('Invalid candidate');
      predictions++;
      const start = sample.text.indexOf(issue.originalText);
      if (start < 0) missingSources++;
      else if (sample.text.indexOf(issue.originalText, start + 1) < 0) uniqueSources++;
      // Permit sentence-level quotations when their edit equals one labelled correction exactly.
      const index = sample.expected.findIndex((gold, i) => {
        if (matched.has(i)) return false;
        const offset = issue.originalText.indexOf(gold.originalText);
        return offset >= 0 && gold.suggestedTexts.some(fix => issue.suggestedText === issue.originalText.slice(0,offset) + fix + issue.originalText.slice(offset + gold.originalText.length));
      });
      if (response.ok !== false && start >= 0 && index >= 0) { truePositive++; matched.add(index); } else falsePositive++;
    }
    if (Number.isFinite(response.elapsedMs) && response.elapsedMs >= 0) latencies.push(response.elapsedMs);
    if (Number.isSafeInteger(response.outputTokens) && response.outputTokens >= 0) outputs.push(response.outputTokens);
  }
  const ratio = (a,b) => b ? Math.round(a/b*10000)/10000 : null;
  latencies.sort((a,b) => a-b);
  return { cases: seen.size, totalCases: known.size, failed, predictions, truePositive, falsePositive, missed: expected-truePositive,
    precision: ratio(truePositive,predictions), recall: ratio(truePositive,expected), uniqueSourceRate: ratio(uniqueSources,predictions), missingSources,
    medianMs: latencies.length ? latencies[Math.floor(latencies.length/2)] : null,
    p95Ms: latencies.length ? latencies[Math.ceil(latencies.length*.95)-1] : null,
    meanOutputTokens: outputs.length ? Math.round(outputs.reduce((a,b)=>a+b,0)/outputs.length) : null };
}
export function referenceResponses(dataset) {
  return dataset.cases.map(c => ({ caseId:c.id, ok:true, issues:c.expected.map(e => ({ originalText:e.originalText, suggestedText:e.suggestedTexts[0] })) }));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dataset = JSON.parse(await readFile(new URL('../tests/fixtures/review-benchmark.json', import.meta.url), 'utf8'));
  const path = process.argv[2];
  if (!path) throw new Error('Usage: pnpm eval:review --self-check OR pnpm eval:review synthetic-responses.json');
  const responses = path === '--self-check' ? referenceResponses(dataset) : JSON.parse(await readFile(path,'utf8'));
  console.log(JSON.stringify({ mode:path === '--self-check' ? 'scorer-self-check-not-model-evaluation' : 'supplied-synthetic-responses', ...scoreBenchmark(dataset,responses) },null,2));
}
