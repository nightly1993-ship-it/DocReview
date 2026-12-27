import { afterEach, describe, expect, it, vi } from 'vitest';
import corpus from './review-corpus.json';
import { normalizeLineEndings } from '../../src/document/normalizer';
import { organizeParagraphReview } from '../../src/review/core/paragraph-review';
import { createOfficialRuleCatalog } from '../../src/review/core/official-rule-catalog';
import { manualReviewReason } from '../../src/review/core/review-ui';
import { resolveIssues } from '../../src/review/core/local-resolver';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';
import { protectNumberingSuggestions } from '../../src/review/core/numbering-context';
import { plainBoundaryMetadata } from '../fixtures/boundary-host';

// Synthetic documents only: never loads OA, a credential, or a model endpoint.
describe('pilot review scenario corpus', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(corpus)('$id $purpose', async (scenario) => {
    const catalog = createOfficialRuleCatalog();
    let text = scenario.rawText;
    let writeCount = 0;
    vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
      TrackRevisions: false, Shapes: { Count: 0 },
      Content: { get Text() { return text; } },
      Range: (start: number, end: number) => ({
        ...plainBoundaryMetadata(text.slice(start, end)),
        get Text() { return text.slice(start, end); },
        set Text(value: string) {
          writeCount++;
          text = text.slice(0, start) + value + text.slice(end);
        },
      }),
    } } });
    const normalized = normalizeLineEndings(text).normalizedText;
    const cards = organizeParagraphReview(protectNumberingSuggestions(scenario.issues.map((issue, candidateIndex) => ({
      ...issue, candidateIndex, title: '合成案例', basis: '测试专用',
    })), normalized, null), normalized, catalog);
    expect(cards.map((card) => card.candidateIndex)).toEqual(scenario.expectedOrder);
    let acceptedCards = 0;
    for (const card of cards) {
      const expectedManual = (scenario.manual as Record<string, string>)[String(card.candidateIndex)];
      // 2.1.59: a new paragraph-start number is writable only after MAIN
      // confirms live that no automatic number is there. This host has no
      // native model, so the guarded write is refused before any assignment.
      const expectedGuard = ((scenario as { guarded?: Record<string, string> }).guarded ?? {})[String(card.candidateIndex)];
      const reason = manualReviewReason(card);
      if (expectedManual !== undefined) {
        expect(reason).toContain(expectedManual);
        continue;
      }
      expect(reason).toBeNull();
      expect(card.numberingGuard === true).toBe(expectedGuard !== undefined);
      const fresh = normalizeLineEndings(text);
      const resolved = resolveIssues({
        normalizedText: fresh.normalizedText,
        boundaryMap: fresh.normalizedBoundaryToRawBoundary,
        catalog, candidates: [card],
      });
      expect(resolved.rejected).toEqual([]);
      expect(resolved.resolved).toHaveLength(1);
      const target = resolved.resolved[0]!;
      const outcome = await executeOneShotWrite({
        phase: 'write', rawStart: target.rawRange.start, rawEnd: target.rawRange.end,
        originalText: card.originalText, suggestedText: card.suggestedText,
        ...(card.numberingGuard === true ? { numberingGuard: true as const } : {}),
      });
      if (expectedGuard !== undefined) {
        expect(outcome).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: expectedGuard });
        continue;
      }
      expect(outcome).toMatchObject({ ok: true, textAfter: text });
      acceptedCards++;
    }
    expect(text).toBe(scenario.expectedText);
    // 2.1.67: separate changes inside one card are assigned one by one.
    expect(writeCount).toBe((scenario as { expectedWrites?: number }).expectedWrites ?? acceptedCards);
  });
});
