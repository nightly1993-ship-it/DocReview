import { describe, expect, it } from 'vitest';
import { describeLayoutApplyResult, describeLayoutRecheck } from '../../src/layout/apply-message';

describe('visible layout apply result', () => {
  it('says only how many paragraphs were applied when nothing needs attention', () => {
    expect(describeLayoutApplyResult({ applied: 12 })).toBe('已套用标准格式（12 段）。');
    expect(describeLayoutApplyResult({ applied: 3, summary: '落款空行:已符合，页边:0/4',
      counts: { tables: { detected: 2, autofit: 2 } } })).toBe('已套用标准格式（3 段）。');
  });

  it('does not list what was changed successfully (用户 2026-11-03 要求)', () => {
    expect(describeLayoutApplyResult({ applied: 35,
      summary: '全角半角:已改1处，标题空行:已删除2行，落款空行:已调整，结束语空行:已删除1行，落款空格:已删除，页边:4/4' }))
      .toBe('已套用标准格式（35 段）。');
  });

  it('reports signature blank lines only when they could not be adjusted', () => {
    expect(describeLayoutApplyResult({ applied: 3, summary: '落款空行:未调整' }))
      .toContain('落款前后的空行未能自动调整，请手动处理');
  });

  it('reports signature-line spaces left for the user (2.1.61)', () => {
    const skipped = describeLayoutApplyResult({ applied: 5, summary: '落款空行:已符合，落款空格:未删除' });
    expect(skipped).toBe('已套用标准格式（5 段）。落款单位、成文日期或联系人行首尾有空格未能自动删除，请手动删除，否则落款单位无法按成文日期居中。');
    expect(skipped).not.toMatch(/落款空格:|结束语空行:/u);
  });

  it('reports blank lines above the title left for the user (2.1.63)', () => {
    const skipped = describeLayoutApplyResult({ applied: 4, summary: '标题空行:未删除，页边:0/4' });
    expect(skipped).toBe('已套用标准格式（4 段）。标题上方的空行未能自动删除，请手动处理。');
    expect(skipped).not.toContain('标题空行:');
  });

  it('lists tables and numbering left for the user, in that order, without the summary labels', () => {
    const message = describeLayoutApplyResult({ applied: 8, summary: '自动编号:识别5段/未能确认2段，落款空行:未调整',
      counts: { tables: { detected: 3, autofit: 1 } } });
    expect(message).toBe('已套用标准格式（8 段）。落款前后的空行未能自动调整，请手动处理：落款单位与正文之间空 3 行，'
      + '落款单位、日期、联系人之间不空行。2 个表格未能自动调整宽度，请在 WPS 中手动调整。'
      + '2 段自动编号无法确认层级，已跳过，请手动核对。');
    expect(message).not.toMatch(/落款空行:|自动编号:/u);
  });

  // 2026-11-06：写明跳过的是第几段（最多 5 段），便于核对。
  it('names the paragraphs whose numbering could not be confirmed', () => {
    expect(describeLayoutApplyResult({ applied: 8, summary: '自动编号:识别0段/未能确认2段，编号未确认:第12、15段' }))
      .toBe('已套用标准格式（8 段）。第 12、15 段自动编号无法确认层级，已跳过，请手动核对。');
    // More skipped paragraphs than listed: keep the count.
    expect(describeLayoutApplyResult({ applied: 8, summary: '自动编号:识别0段/未能确认7段，编号未确认:第1、2、3、4、5段' }))
      .toBe('已套用标准格式（8 段）。7 段自动编号无法确认层级，已跳过，请手动核对。');
  });

  it('reports width, bold and heading-span items left for the user (2.1.66-2.1.67)', () => {
    expect(describeLayoutApplyResult({ applied: 6, summary: '标题分段:未完成1段，标题加粗:未完成2段，全角半角:已改3处/未改4处' }))
      .toBe('已套用标准格式（6 段）。4 处标点或数字的全角/半角未能自动修改，请在「格式检查」的“全角半角”项中定位后手动修改。'
        + '2 段标题的加粗未能自动调整，请手动设置：一级、二级标题不加粗，三级标题加粗。'
        + '1 段标题与正文同段，未能只把标题部分设为标题字体，请手动设置：标题到第一个句号用标题字体，其后用仿宋_GB2312。');
  });

  it('never reports a negative table count', () => {
    expect(describeLayoutApplyResult({ applied: 1, counts: { tables: { detected: 1, autofit: 2 } } }))
      .toBe('已套用标准格式（1 段）。');
  });

  // 2026-11-11 用户同意的提示优化。
  it('does not claim an apply when no body paragraph was applied', () => {
    expect(describeLayoutApplyResult({ applied: 0 })).toBe('公文中没有可套用标准格式的正文段落。');
    expect(describeLayoutApplyResult({ applied: 0, counts: { tables: { detected: 1, autofit: 0 } } }))
      .toBe('公文中没有可套用标准格式的正文段落。1 个表格未能自动调整宽度，请在 WPS 中手动调整。');
  });

  it('says the reload stop is where the apply was left incomplete', () => {
    expect(describeLayoutApplyResult({ applied: 259, summary: '编辑器重载:第260段' }))
      .toContain('第 260 段起未套用完，请再点一次「套用标准格式」。');
  });

  it('reports font colour paragraphs left for the user (2026-12-10)', () => {
    expect(describeLayoutApplyResult({ applied: 4, summary: '字体颜色:未完成2段' }))
      .toBe('已套用标准格式（4 段）。2 段的字体颜色未能自动改为黑色，请在「格式检查」的“字体颜色”项中定位后手动设为黑色。');
  });
});

describe('re-check conclusion after apply', () => {
  const item = (key: string, label: string, current: string | null = null) => ({ key, label, current });
  it('names what still needs the user instead of only a count', () => {
    expect(describeLayoutRecheck([])).toBe('');
    expect(describeLayoutRecheck([item('live-font', '字体'), item('live-line', '行距')]))
      .toBe('复查后仍有 2 项需要处理：字体、行距，见上方。');
    expect(describeLayoutRecheck(['字体', '字号', '行距', '缩进', '对齐', '段距'].map((label, index) => item(String(index), label))))
      .toBe('复查后仍有 6 项需要处理：字体、字号、行距、缩进等，见上方。');
  });

  it('says that the paper size is never changed when the paper is not A4', () => {
    expect(describeLayoutRecheck([item('page', '纸张与页边距', '215.9 × 279.4 毫米；上 37、左 28、下 35、右 26 毫米')]))
      .toBe('复查后仍有 1 项需要处理：纸张与页边距，见上方。纸张大小不会自动调整，需要时请在 WPS「页面」中设置。');
    expect(describeLayoutRecheck([item('page', '纸张与页边距', '第 2 节：210 × 297 毫米；上 25、左 30、下 25、右 30 毫米')]))
      .toBe('复查后仍有 1 项需要处理：纸张与页边距，见上方。');
    expect(describeLayoutRecheck([item('page', '纸张与页边距')])).not.toContain('纸张大小');
  });
});

it('explains skipped inline object paragraphs even in picture-only documents', () => {
  expect(describeLayoutApplyResult({ applied: 0, summary: '图文跳过:2段' })).toContain('已跳过 2 个含图片或其他对象的段落');
});
