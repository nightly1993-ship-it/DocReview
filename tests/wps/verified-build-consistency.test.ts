import { expect, it } from 'vitest';
import revision from '../../src/wps/revision-stable-read.ts?raw';
import reveal from '../../src/wps/one-shot-reveal.ts?raw';
import write from '../../src/wps/one-shot-write.ts?raw';
import numberRead from '../../src/wps/one-shot-numbering-read.ts?raw';
import numberConvert from '../../src/wps/one-shot-numbering-convert.ts?raw';
import layoutRead from '../../src/wps/one-shot-live-layout-read.ts?raw';
import layoutApply from '../../src/wps/one-shot-layout-apply.ts?raw';

// Chrome injects these functions without their module scope. Keep the local
// copies aligned with the reader, whose positive and partial sets are tested separately.
function matcher(source: string) {
  const body = source.match(/const matchesVerifiedBuild = [^;]+;/u)?.[0];
  expect(body).toBeDefined();
  return body!.replace(/\s+/gu, ' ');
}
it('uses the same complete build sets for reads, selections and mutations', () => {
  const expected = matcher(revision);
  for (const source of [reveal, write, numberRead, numberConvert, layoutRead, layoutApply]) {
    expect(matcher(source)).toBe(expected);
  }
});
