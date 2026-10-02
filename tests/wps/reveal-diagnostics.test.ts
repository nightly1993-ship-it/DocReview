import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotReveal } from '../../src/wps/one-shot-reveal';
import { parseOneShotRevealOutcome, parseRevealOutcomeResponse } from '../../src/review/messages';

afterEach(() => vi.unstubAllGlobals());

describe('reveal diagnostics across the MAIN/background/sidebar boundaries', () => {
  it('preserves the real range failure without sending source excerpts', async () => {
    const content = '前言。目标句子。结尾。';
    const rangeText = `前言。目标${'甲'.repeat(30)}句子。结尾。`;
    const select = vi.fn();
    const write = vi.fn();
    vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
      Content: { Text: content },
      Range: () => ({ get Text() { return rangeText; }, set Text(v: string) { write(v); }, Select: select }),
    } } });
    const outcome = await executeOneShotReveal({ rawStart: 3, rawEnd: 7, originalText: '目标句子' });
    const parsed = parseOneShotRevealOutcome(outcome);
    expect(parsed).toMatchObject({ ok: false, errorCode: 'range-mismatch', stage: 'range', divergenceIndex: 5 });
    expect(parseRevealOutcomeResponse({ ok: true, reveal: parsed })).toEqual({ ok: true, reveal: parsed });
    expect(JSON.stringify(outcome)).not.toContain('目标');
    expect(JSON.stringify(outcome)).not.toContain('contentContext');
    expect(JSON.stringify(outcome)).not.toContain('rangeContext');
    expect(select).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it.each([-1, 1.5, Infinity, 100_000_001, '5'])('rejects invalid divergence index %s', (divergenceIndex) => {
    expect(parseOneShotRevealOutcome({ ok: false, errorCode: 'range-mismatch', stage: 'range', divergenceIndex })).toBeNull();
  });

  it('rejects getters without invoking them', () => {
    const getter = vi.fn(() => 5);
    const outcome = { ok: false, errorCode: 'range-mismatch', stage: 'range' };
    Object.defineProperty(outcome, 'divergenceIndex', { get: getter, enumerable: true });
    expect(parseOneShotRevealOutcome(outcome)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
  });

  it('continues to reject unexpected text diagnostics', () => {
    expect(parseOneShotRevealOutcome({ ok: false, errorCode: 'range-mismatch', contentContext: '不应传递' })).toBeNull();
  });
});
