import { describe, expect, it } from 'vitest';

import { buildLayoutReport } from '../../src/layout/report';
import type { LayoutValues } from '../../src/layout/values';

const MM_VALUES: LayoutValues = {
  pageWidth: 210,
  pageHeight: 297,
  topMargin: 37,
  bottomMargin: 35,
  leftMargin: 28,
  rightMargin: 26,
};

/** Fixed card order: 纸张 / 页面设置 (paragraph formats come from the live reader, 2.1.60). */
const CARD_IDS = ['paper', 'page'];

describe('buildLayoutReport (GB/T 9704-2012 read-only)', () => {
  it('merges measured margins into paper/page cards in the fixed order', () => {
    const report = buildLayoutReport(MM_VALUES);
    expect(report.templateVersion).toBe('GBT-9704-2012');
    expect(report.unit).toBe('mm');
    expect(report.items.map((item) => item.id)).toEqual(CARD_IDS);
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('paper')).toMatchObject({ status: 'match' });
    expect(byId.get('paper')?.observed).toBe('210.0 × 297.0 mm');
    expect(byId.get('paper')?.expected).toBe('A4 210 × 297 mm');
    expect(byId.get('page')).toMatchObject({ status: 'match' });
    expect(byId.get('page')?.observed).toBe(
      '天头 37.0 mm，订口 28.0 mm，下白边 35.0 mm，右白边 26.0 mm',
    );
    expect(byId.get('page')?.expected).toBe(
      '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
    );
    // The split ids must never leak into the report.
    for (const id of [
      'paper-width',
      'paper-height',
      'top-margin',
      'bottom-margin',
      'left-margin',
      'right-margin',
    ]) {
      expect(report.items.map((item) => item.id)).not.toContain(id);
    }
  });

  it('keeps paper matching while page mismatches when only the top margin is off', () => {
    const report = buildLayoutReport({ ...MM_VALUES, topMargin: 40 });
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('paper')?.status).toBe('match');
    expect(byId.get('page')?.status).toBe('mismatch');
    expect(byId.get('page')?.observed).toContain('天头 40.0 mm');
  });

  it('converts pt and twips values to mm before comparing', () => {
    const pt = buildLayoutReport({
      pageWidth: 595.3,
      pageHeight: 841.9,
      topMargin: 104.9,
      bottomMargin: 99.2,
      leftMargin: 79.4,
      rightMargin: 73.7,
    });
    expect(pt.unit).toBe('pt');
    const ptById = new Map(pt.items.map((item) => [item.id, item]));
    expect(ptById.get('paper')?.status).toBe('match');
    expect(ptById.get('page')?.status).toBe('match');

    const twips = buildLayoutReport({
      pageWidth: 11906,
      pageHeight: 16838,
      topMargin: 2098,
      bottomMargin: 1984,
      leftMargin: 1587,
      rightMargin: 1474,
    });
    expect(twips.unit).toBe('twips');
    const twById = new Map(twips.items.map((item) => [item.id, item]));
    expect(twById.get('paper')?.status).toBe('match');
  });

  it('marks paper/page api-unsupported when PageWidth is absent', () => {
    const report = buildLayoutReport({ topMargin: 37, bottomMargin: 35 });
    expect(report.unit).toBe('unknown');
    const byId = new Map(report.items.map((item) => [item.id, item]));
    for (const id of ['paper', 'page']) {
      expect(byId.get(id)?.status, id).toBe('unchecked');
      expect(byId.get(id)?.reason, id).toBe('api-unsupported');
      expect(byId.get(id)?.observed, id).toBeNull();
    }
  });

  it('shows raw readings with unit-unknown when PageWidth is out of every unit band', () => {
    // 21 is not mm (~210), pt (~595), twips (~11906) or px (~794), so the unit
    // is unknown but the observed numbers are still bounded and shown.
    const report = buildLayoutReport({
      pageWidth: 21,
      pageHeight: 29.7,
      topMargin: 3.7,
      bottomMargin: 3.5,
      leftMargin: 2.8,
      rightMargin: 2.6,
    });
    expect(report.unit).toBe('unknown');
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('paper')).toMatchObject({
      status: 'unchecked',
      reason: 'unit-unknown',
    });
    expect(byId.get('paper')?.observed).not.toBeNull();
    expect(byId.get('page')).toMatchObject({
      status: 'unchecked',
      reason: 'unit-unknown',
    });
    expect(byId.get('page')?.observed).not.toBeNull();
  });

  it('detects 96dpi px values: paper matches, margins mismatch', () => {
    // Real OA readings: A4 in 96dpi CSS pixels.
    const report = buildLayoutReport({
      pageWidth: 793.7333333333333,
      pageHeight: 1122.5333333333333,
      topMargin: 96,
      bottomMargin: 96,
      leftMargin: 120,
      rightMargin: 120,
    });
    expect(report.unit).toBe('px');
    const byId = new Map(report.items.map((item) => [item.id, item]));
    // 793.7 px ≈ 210 mm, 1122.5 px ≈ 297 mm: paper matches.
    expect(byId.get('paper')?.status).toBe('match');
    expect(byId.get('paper')?.observed).toBe('210.0 × 297.0 mm');
    // 96 px ≈ 25.4 mm vs 37 mm (top), 120 px ≈ 31.8 mm vs 28 mm (left).
    expect(byId.get('page')?.status).toBe('mismatch');
    expect(byId.get('page')?.observed).toContain('天头 25.4 mm');
    expect(byId.get('page')?.observed).toContain('订口 31.8 mm');
  });

  it('marks page api-unsupported when one margin is missing even with a known unit', () => {
    const report = buildLayoutReport({ ...MM_VALUES, rightMargin: undefined });
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('paper')?.status).toBe('match');
    expect(byId.get('page')?.status).toBe('unchecked');
    expect(byId.get('page')?.reason).toBe('api-unsupported');
    expect(byId.get('page')?.observed).toContain('天头 37.0 mm');
    expect(byId.get('page')?.observed).not.toContain('右白边');
  });

  it('keeps every expected/observed bounded and CR/LF-free for the protocol', () => {
    const report = buildLayoutReport(MM_VALUES);
    for (const item of report.items) {
      expect(item.expected.length).toBeLessThanOrEqual(128);
      expect(item.expected).not.toMatch(/[\r\n]/u);
      if (item.observed !== null) {
        expect(item.observed.length).toBeLessThanOrEqual(128);
        expect(item.observed).not.toMatch(/[\r\n]/u);
      }
    }
  });
});
