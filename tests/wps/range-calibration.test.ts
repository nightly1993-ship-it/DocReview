import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotReveal } from '../../src/wps/one-shot-reveal';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';

// Synthetic host hypothesis, not a capture of the user's WPS internals.
// After a verified first edit, Content and the full Range have the same
// prefix, but subranges use displaced coordinates and Range has a tail.
function host(shift: number, probeMode?: 'unmapped' | 'repeated') {
  const first = '合成机构负责落实。';
  const target = '后续事项须按规定办理。';
  const filler = Array.from({ length: 800 }, (_, i) => `段${String(i).padStart(3, '0')}。`).join('');
  let text = `${first}${filler.slice(0, 1000)}${target}${filler.slice(1000)}`.slice(0, 3755);
  let drift = 0;
  const edits: string[] = [];
  const selections: string[] = [];
  let calls = 0;
  vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
    Content: { get Text() { return text; } },
    Range(start: number, end: number) {
      calls++;
      const full = start === 0 && end > text.length;
      const from = Math.max(0, start - drift);
      const to = Math.max(0, end - drift);
      return {
        get Text() { return full ? text + '尾'.repeat(35) : probeMode !== undefined && drift !== 0 ? (probeMode === 'unmapped' ? '无法建立对应关系' : '尾'.repeat(to - from)) : text.slice(from, to); },
        set Text(value: string) { edits.push(value); text = text.slice(0, from) + value + text.slice(to); drift = shift; },
        Select() { selections.push(text.slice(from, to)); },
      };
    },
  } } });
  return { first, target, text: () => text, edits, selections, calls: () => calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('fresh calibration after a prior revision', () => {
  it.each([35, -35, 96])('locates and writes the next suggestion with a %i coordinate drift', async (shift) => {
    const h = host(shift);
    const firstAfter = h.first + '补'.repeat(35);
    expect((await executeOneShotWrite({ phase: 'write', rawStart: 0, rawEnd: h.first.length, originalText: h.first, suggestedText: firstAfter })).ok).toBe(true);
    expect(h.text().length).toBe(3790);
    const at = h.text().indexOf(h.target);
    const args = { rawStart: at, rawEnd: at + h.target.length, originalText: h.target };
    const before = h.calls();
    expect(await executeOneShotReveal(args)).toEqual({ ok: true });
    expect(h.selections).toEqual([h.target]);
    expect(h.calls() - before).toBeLessThan(20);
    const revised = h.target.replace('须', '应');
    expect((await executeOneShotWrite({ ...args, phase: 'write', suggestedText: revised })).ok).toBe(true);
    expect(h.text()).toContain(revised);
    expect(h.edits).toHaveLength(2);
    // Restore must not use calibration to retarget to the matching text.
    expect(await executeOneShotWrite({ ...args, phase: 'restore', suggestedText: revised })).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(h.edits).toHaveLength(2);
  });

  it('does not infer a correction from a repeated observed substring', async () => {
    const h = host(35, 'repeated');
    await executeOneShotWrite({ phase: 'write', rawStart: 0, rawEnd: h.first.length, originalText: h.first, suggestedText: h.first + '补'.repeat(35) });
    const at = h.text().indexOf(h.target);
    const args = { rawStart: at, rawEnd: at + h.target.length, originalText: h.target };
    expect(await executeOneShotReveal(args)).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(await executeOneShotWrite({ ...args, phase: 'write', suggestedText: h.target.replace('须', '应') })).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(h.edits).toHaveLength(1);
    expect(h.selections).toHaveLength(0);
  });

  it('does not treat a 35-character tail difference alone as permission to move or write', async () => {
    const h = host(35, 'unmapped');
    await executeOneShotWrite({ phase: 'write', rawStart: 0, rawEnd: h.first.length, originalText: h.first, suggestedText: h.first + '补'.repeat(35) });
    const at = h.text().indexOf(h.target);
    const args = { rawStart: at, rawEnd: at + h.target.length, originalText: h.target };
    expect(await executeOneShotReveal(args)).toMatchObject({ ok: false, errorCode: 'range-mismatch', contentLength: 3790, rangeLength: 3825, divergenceIndex: 3790 });
    expect(await executeOneShotWrite({ ...args, phase: 'write', suggestedText: h.target.replace('须', '应') })).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(h.edits).toHaveLength(1);
    expect(h.selections).toHaveLength(0);
  });
});
