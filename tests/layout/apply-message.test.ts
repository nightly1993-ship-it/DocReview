import { describe, expect, it } from 'vitest';
import { describeLayoutApplyResult } from '../../src/layout/apply-message';

describe('visible layout apply result', () => {
  it('says only how many paragraphs were applied when nothing needs attention', () => {
    expect(describeLayoutApplyResult({ applied: 12 })).toBe('已套用标准格式（12 段）。');
    expect(describeLayoutApplyResult({ applied: 3, summary: '落款空行:已符合，页边:0/4',
      counts: { tables: { detected: 2, autofit: 2 } } })).toBe('已套用标准格式（3 段）。');
  });

  it('reports how the signature blank lines were handled', () => {
    expect(describeLayoutApplyResult({ applied: 3, summary: '落款空行:已调整，页边:0/4' }))
      .toBe('已套用标准格式（3 段）。落款前后的空行已调整：与正文之间空 3 行，落款各行之间不空行。');
    expect(describeLayoutApplyResult({ applied: 3, summary: '落款空行:未调整' }))
      .toContain('落款前后的空行未能自动调整，请手动处理');
  });

  it('lists tables and numbering left for the user, in that order, without the summary labels', () => {
    const message = describeLayoutApplyResult({ applied: 8, summary: '自动编号:识别5段/未能确认2段，落款空行:未调整',
      counts: { tables: { detected: 3, autofit: 1 } } });
    expect(message).toBe('已套用标准格式（8 段）。落款前后的空行未能自动调整，请手动处理：落款单位与正文之间空 3 行，'
      + '落款单位、日期、联系人之间不空行。2 个表格未能自动调整宽度，请在 WPS 中手动调整。'
      + '2 段自动编号无法确认层级，已跳过，请手动核对。');
    expect(message).not.toMatch(/落款空行:|自动编号:/u);
  });

  it('never reports a negative table count', () => {
    expect(describeLayoutApplyResult({ applied: 1, counts: { tables: { detected: 1, autofit: 2 } } }))
      .toBe('已套用标准格式（1 段）。');
  });
});
