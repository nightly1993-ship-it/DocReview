import { describe, expect, it } from 'vitest';

import { GBT_9704_2012_TEMPLATE } from '../../src/layout/gbt-9704-2012';
import { detectPageUnit, toMillimetres } from '../../src/layout/units';

describe('GB/T 9704-2012 template', () => {
  it('records A4 paper and type-area-derived white edges with ±1 mm tolerance', () => {
    const measured = GBT_9704_2012_TEMPLATE.measured;
    expect(measured.find((item) => item.id === 'paper-width')).toMatchObject({
      expectedMm: 210,
      toleranceMm: 1,
    });
    expect(measured.find((item) => item.id === 'paper-height')).toMatchObject({
      expectedMm: 297,
      toleranceMm: 1,
    });
    // 297 − 37 (top) − 225 (type area) = 35 mm bottom white edge.
    expect(measured.find((item) => item.id === 'bottom-margin')).toMatchObject({
      expectedMm: 35,
      toleranceMm: 1,
    });
    // 210 − 28 (left) − 156 (type area) = 26 mm right white edge.
    expect(measured.find((item) => item.id === 'right-margin')).toMatchObject({
      expectedMm: 26,
      toleranceMm: 1,
    });
    expect(measured.find((item) => item.id === 'top-margin')?.expectedMm).toBe(37);
    expect(measured.find((item) => item.id === 'left-margin')?.expectedMm).toBe(28);
  });

});

describe('PageSetup unit detection', () => {
  it('maps the A4 width bands to mm, pt, twips, and px', () => {
    expect(detectPageUnit(210)).toBe('mm');
    expect(detectPageUnit(200)).toBe('mm');
    expect(detectPageUnit(220)).toBe('mm');
    expect(detectPageUnit(595.3)).toBe('pt');
    expect(detectPageUnit(580)).toBe('pt');
    expect(detectPageUnit(610)).toBe('pt');
    expect(detectPageUnit(11905.5)).toBe('twips');
    expect(detectPageUnit(11800)).toBe('twips');
    expect(detectPageUnit(12050)).toBe('twips');
    expect(detectPageUnit(793.7333333333333)).toBe('px');
    expect(detectPageUnit(780)).toBe('px');
    expect(detectPageUnit(810)).toBe('px');
  });

  it('returns unknown for missing, non-finite, or out-of-band widths', () => {
    expect(detectPageUnit(undefined)).toBe('unknown');
    expect(detectPageUnit(NaN)).toBe('unknown');
    expect(detectPageUnit(0)).toBe('unknown');
    expect(detectPageUnit(300)).toBe('unknown');
    // 700 sits between the pt band (580-610) and the px band (780-810): it
    // must stay unknown rather than being misclassified.
    expect(detectPageUnit(700)).toBe('unknown');
  });

  it('converts px to millimetres at 96dpi', () => {
    expect(toMillimetres(793.7333333333333, 'px')).toBeCloseTo(210, 1);
  });

  it('converts pt and twips to millimetres', () => {
    expect(toMillimetres(210, 'mm')).toBeCloseTo(210, 6);
    expect(toMillimetres(595.3, 'pt')).toBeCloseTo(210, 1);
    expect(toMillimetres(11905.5, 'twips')).toBeCloseTo(210, 1);
  });
});
