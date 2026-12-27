import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import { describeLayoutApplyResult } from '../../src/layout/apply-message';

// 2.1.66（用户 2026-11-03 要求）：一、二、三级标题单独成行时整段按标题；
// 与正文同段时只把开头到第一个句号（含）设为标题字体，其后按正文仿宋；
// 没有句号时整段按标题。三级标题（1.）的标题部分加粗。

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

type Holder = { start: number; end: number; Text: string; Start: number; End: number;
  Font: Record<string, unknown>; ParagraphFormat: Record<string, unknown> };

async function apply(texts: string[], options: { brokenSubRanges?: boolean } = {}) {
  const raws = texts.map(text => `${text}\r`);
  let offset = 0;
  const rows = raws.map(text => { const row = { pos: offset, end: offset + text.length }; offset += text.length; return row; });
  const all = raws.join('');
  const holders: Holder[] = [];
  const holder = (start: number, end: number): Holder => {
    const created = { start, end, Text: all.slice(start, end), Start: start, End: end, Font: {},
      ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } };
    holders.push(created);
    return created;
  };
  const paragraphHolders = rows.map(row => holder(row.pos, row.end));
  const isParagraphSpan = (start: number, end: number): boolean =>
    rows.some(row => row.pos === start) && rows.some(row => row.end === end);
  vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => paragraphHolders[i - 1] ? { Range: paragraphHolders[i - 1] } : undefined } },
    Range: (start: number, end: number) => options.brokenSubRanges && !isParagraphSpan(start, end) ? undefined : holder(start, end),
  } } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([]);
  const outcome = await executeOneShotLayoutApply();
  expect(outcome).toMatchObject({ ok: true });
  // Last write of each font field over a span inside paragraph `index`.
  const fontAt = (index: number, from: number, to: number, field: string): unknown => {
    const row = rows[index]!;
    return holders.filter(h => h.start <= row.pos + from && h.end >= row.pos + to && h.Font[field] !== undefined)
      .at(-1)?.Font[field];
  };
  return { outcome, rows, raws, fontAt, paragraph: (index: number) => paragraphHolders[index]! };
}

describe('apply: heading sharing its paragraph with body text', () => {
  it('sets the heading font only up to the first 。 and the body font after it', async () => {
    const texts = ['关于做好有关工作的通知', '一、总体要求。正文内容如下。', '（一）有效化解行车安全隐患。该车辆使用年限久远。'];
    const { fontAt, paragraph } = await apply(texts);
    expect(fontAt(1, 0, 7, 'NameFarEast')).toBe('黑体');
    expect(fontAt(1, 7, 14, 'NameFarEast')).toBe('仿宋_GB2312');
    expect(fontAt(2, 0, 14, 'NameFarEast')).toBe('楷体_GB2312');
    expect(fontAt(2, 14, 24, 'NameFarEast')).toBe('仿宋_GB2312');
    // Whole-paragraph writes keep size and paragraph format but leave the face to the spans.
    expect(paragraph(1).Font.NameFarEast).toBeUndefined();
    expect(paragraph(1).Font.Size).toBe(16);
    expect(fontAt(1, 0, 7, 'Bold')).toBe(false);
  });

  it('keeps the whole paragraph as a heading when it has no body text after a 。 or no 。 at all', async () => {
    const texts = ['关于做好有关工作的通知', '（一）有效化解行车安全隐患。', '（二）主要做法：', '二、公务用车更新的必要性'];
    const { paragraph } = await apply(texts);
    expect(paragraph(1).Font.NameFarEast).toBe('楷体_GB2312');
    expect(paragraph(2).Font.NameFarEast).toBe('楷体_GB2312');
    expect(paragraph(3).Font.NameFarEast).toBe('黑体');
  });

  it('bolds a third-level heading, and only its heading part when body text follows', async () => {
    const texts = ['关于做好有关工作的通知', '1.加强组织领导', '2.压实工作责任。成立专班统筹推进。', '现将有关事项通知如下。'];
    const { fontAt, paragraph } = await apply(texts);
    expect(paragraph(1).Font).toMatchObject({ NameFarEast: '仿宋_GB2312', Bold: true });
    expect(fontAt(2, 0, 9, 'Bold')).toBe(true);
    expect(fontAt(2, 9, 18, 'Bold')).toBe(false);
    expect(fontAt(2, 9, 18, 'NameFarEast')).toBe('仿宋_GB2312');
    // Body paragraphs and fourth-level headings never get a bold write.
    expect(paragraph(3).Font.Bold).toBeUndefined();
  });

  it('leaves the face unchanged and tells the user when the spans cannot be verified', async () => {
    const texts = ['关于做好有关工作的通知', '（一）有效化解行车安全隐患。该车辆使用年限久远。'];
    const { outcome, fontAt } = await apply(texts, { brokenSubRanges: true });
    expect(fontAt(1, 0, 14, 'NameFarEast')).toBeUndefined();
    expect(outcome).toMatchObject({ summary: expect.stringContaining('标题分段:未完成1段') });
    expect(describeLayoutApplyResult(outcome as { applied: number; summary: string }))
      .toContain('1 段标题与正文同段，未能只把标题部分设为标题字体');
  });
});

describe('live check: heading sharing its paragraph with body text', () => {
  // Fonts: 0 仿宋, 1 黑体, 2 楷体. Each paragraph is split into character runs.
  async function live(paragraphs: { text: string; runs: { len: number; font: number; bold?: boolean }[] }[]) {
    vi.useFakeTimers();
    const defaults: Record<string, unknown> = { horizontal_align_mode: 1, first_line_indent_chars: 200, first_line_indent_abs: 640,
      line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
      para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
      list_id: -1, list_level: 0, nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_size_normal: 320,
      spacing: 0, character_scale: 100, bold: false };
    const props = (values: Record<string, unknown> = {}) =>
      Object.assign(values, { getPropVal(this: Record<string, unknown>, key: string): unknown { return this[key] ?? defaults[key]; } });
    const all = [{ text: '关于做好有关工作的通知', runs: [] }, ...paragraphs];
    const texts = all.map(p => `${p.text}\r`);
    let offset = 0;
    const ps: { good: boolean; pos: number; len: number; prop: Record<string, unknown> }[] = [];
    const cs: typeof ps = [];
    all.forEach((p, index) => {
      const len = texts[index]!.length;
      ps.push({ good: true, pos: offset, len, prop: props(index === 0 ? { horizontal_align_mode: 2 } : {}) });
      let at = offset;
      const runs = p.runs.length > 0 ? p.runs : [{ len: p.text.length, font: 0 }];
      runs.forEach((run, i) => {
        const runLen = i === runs.length - 1 ? offset + len - at : run.len;
        cs.push({ good: true, pos: at, len: runLen, prop: props({ font_name_asia_east: run.font, font_name_ascii: run.font,
          ...(index === 0 ? { font_size_normal: 440 } : {}), ...(run.bold === undefined ? {} : { bold: run.bold }) }) });
        at += runLen;
      });
      offset += len;
    });
    const raw = () => texts.join('');
    const logic = { specHidden: { prime: { getText: (s: number, l: number) => raw().slice(s, s + l) },
      getText: (s: number, l: number) => ({ text: raw().slice(s, s + l) }) }, collectPapxs: () => ps, collectChpxs: () => cs };
    const doc = { getMainTextLength: () => raw().length, getDataLogic: () => logic,
      viewSettings: { utils: { isRevisionHiddenChp: () => false } },
      fonttable: { naked_fonts: { vector: ['仿宋_GB2312', '黑体', '楷体_GB2312'].map(name => ({ private: { name } })) } },
      sections: { getSection: () => ({}) } };
    vi.stubGlobal('APP', { data: { doc, api: {}, typoinfo: {} }, fontService: { _fontTable: { getFamilyByName: () => ({}) } } });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
    const result = await executeOneShotLiveLayoutRead();
    return (paragraph: number) => result.items.find(i => i.id === 'live-font')?.details?.find(d => d.paragraph === paragraph + 1);
  }

  it('expects the heading font up to the first 。 and the body font after it', async () => {
    const detail = await live([
      { text: '（一）有效化解行车安全隐患。该车辆使用年限久远。', runs: [{ len: 14, font: 2 }, { len: 10, font: 0 }] },
      { text: '一、总体要求。正文内容如下。', runs: [{ len: 14, font: 1 }] },
    ]);
    expect(detail(1)).toMatchObject({ status: 'match', expected: '标题到第一个句号楷体_GB2312不加粗，其后仿宋_GB2312' });
    expect(detail(2)).toMatchObject({ status: 'mismatch', expected: '标题到第一个句号黑体不加粗，其后仿宋_GB2312' });
  });

  it('expects the whole paragraph in the heading font without body text after a 。', async () => {
    const detail = await live([
      { text: '（一）有效化解行车安全隐患。', runs: [{ len: 14, font: 2 }] },
      { text: '二、主要做法：', runs: [{ len: 7, font: 1 }] },
    ]);
    expect(detail(1)).toMatchObject({ status: 'match', expected: '楷体_GB2312不加粗' });
    expect(detail(2)).toMatchObject({ status: 'match', expected: '黑体不加粗' });
  });

  it('expects first- and second-level headings without bold', async () => {
    const detail = await live([
      { text: '一、总体要求', runs: [{ len: 6, font: 1, bold: true }] },
      { text: '（一）有效化解行车安全隐患。该车辆使用年限久远。', runs: [{ len: 14, font: 2, bold: true }, { len: 10, font: 0, bold: false }] },
    ]);
    expect(detail(1)).toMatchObject({ status: 'mismatch', expected: '黑体不加粗', observed: '黑体，加粗' });
    expect(detail(2)).toMatchObject({ status: 'mismatch', observed: '楷体_GB2312、仿宋_GB2312，部分加粗' });
  });

  it('expects a bold third-level heading part and plain body text after it', async () => {
    const detail = await live([
      { text: '1.加强组织领导', runs: [{ len: 8, font: 0, bold: true }] },
      { text: '2.压实工作责任', runs: [{ len: 8, font: 0, bold: false }] },
      { text: '3.压实工作责任。成立专班统筹推进。', runs: [{ len: 9, font: 0, bold: true }, { len: 9, font: 0, bold: false }] },
      { text: '4.压实工作责任。成立专班统筹推进。', runs: [{ len: 18, font: 0, bold: true }] },
    ]);
    expect(detail(1)).toMatchObject({ status: 'match', expected: '仿宋_GB2312加粗', observed: '仿宋_GB2312，加粗' });
    expect(detail(2)).toMatchObject({ status: 'mismatch', observed: '仿宋_GB2312，未加粗' });
    expect(detail(3)).toMatchObject({ status: 'match', expected: '标题到第一个句号仿宋_GB2312加粗，其后仿宋_GB2312',
      observed: '仿宋_GB2312，部分加粗' });
    expect(detail(4)).toMatchObject({ status: 'mismatch' });
  });
});

describe('attachment list after 附件： is not a third-level heading (2.1.67)', () => {
  it('apply: keeps attachment names plain while a real 1. heading is bold', async () => {
    const texts = ['关于做好有关工作的通知', '1.加强组织领导', '特此报告。', '附件：', '1.总经理办公会议纪要', '2.联审联签表'];
    const { paragraph } = await apply(texts);
    expect(paragraph(1).Font.Bold).toBe(true);
    expect(paragraph(4).Font).toMatchObject({ NameFarEast: '仿宋_GB2312' });
    expect(paragraph(4).Font.Bold).toBeUndefined();
    expect(paragraph(5).Font.Bold).toBeUndefined();
  });

  const liveFont = async (texts: string[]) => {
      vi.useFakeTimers();
      const defaults: Record<string, unknown> = { horizontal_align_mode: 1, first_line_indent_chars: 200, first_line_indent_abs: 640,
        line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
        para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
        list_id: -1, list_level: 0, nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_size_normal: 320,
        spacing: 0, character_scale: 100, bold: false };
      const props = (values: Record<string, unknown> = {}) =>
        Object.assign(values, { getPropVal(this: Record<string, unknown>, key: string): unknown { return this[key] ?? defaults[key]; } });
      let offset = 0;
      const ps = texts.map((text, i) => { const p = { good: true, pos: offset, len: text.length,
        prop: props(i === 0 ? { horizontal_align_mode: 2 } : {}) }; offset += text.length; return p; });
      const cs = ps.map((p, i) => ({ ...p, prop: props(i === 0 ? { font_size_normal: 440 } : {}) }));
      const raw = () => texts.join('');
      const logic = { specHidden: { prime: { getText: (s: number, l: number) => raw().slice(s, s + l) },
        getText: (s: number, l: number) => ({ text: raw().slice(s, s + l) }) }, collectPapxs: () => ps, collectChpxs: () => cs };
      const doc = { getMainTextLength: () => raw().length, getDataLogic: () => logic,
        viewSettings: { utils: { isRevisionHiddenChp: () => false } },
        fonttable: { naked_fonts: { vector: [{ private: { name: '仿宋_GB2312' } }] } }, sections: { getSection: () => ({}) } };
      vi.stubGlobal('APP', { data: { doc, api: {}, typoinfo: {} }, fontService: { _fontTable: { getFamilyByName: () => ({}) } } });
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
      const result = await executeOneShotLiveLayoutRead();
      return (paragraph: number) => result.items.find(i => i.id === 'live-font')?.details?.find(d => d.paragraph === paragraph);
  };

  it('live check: expects attachment names in plain 仿宋 and does not ask for bold', async () => {
    const detail = await liveFont(['关于做好有关工作的通知\r', '特此报告。\r', '附件：\r', '1.总经理办公会议纪要\r', '2.联审联签表\r']);
    expect(detail(4)).toMatchObject({ status: 'match', expected: '仿宋_GB2312' });
    expect(detail(5)).toMatchObject({ status: 'match', expected: '仿宋_GB2312' });
  });

  // 2026-11-03 实测：附件之间夹空行时，空行后的“2.”被当成三级标题加粗。
  it('live check: a blank line between attachments keeps the next number in the list', async () => {
    const detail = await liveFont(['关于做好有关工作的通知\r', '特此报告。\r', '附件：1.总经理办公会议纪要\r', '\r',
      '2.联审联签表\r', '\r', '4.不接续的序号\r']);
    expect(detail(5)).toMatchObject({ status: 'match', expected: '仿宋_GB2312' });
    expect(detail(7)).toMatchObject({ status: 'mismatch', expected: '仿宋_GB2312加粗' });
  });

  // 2026-11-04 用户决定：表题居中、不缩进。
  it('live check: expects a table caption centred without indent', async () => {
    const detail = await liveFont(['关于做好有关工作的通知\r', '表1：车辆信息统计表\r', '表1显示，车辆较旧。\r']);
    void detail;
    const result = await executeOneShotLiveLayoutRead();
    const row = (id: string, paragraph: number) => result.items.find(i => i.id === id)?.details?.find(d => d.paragraph === paragraph);
    expect(row('live-alignment', 2)).toMatchObject({ status: 'mismatch', expected: '居中' });
    expect(row('live-indent', 2)).toMatchObject({ status: 'mismatch', expected: '0字' });
    expect(row('live-alignment', 3)).toMatchObject({ expected: '两端对齐' });
  });

  it('apply: centres a table caption without indent and keeps a sentence about the table as body text', async () => {
    const { paragraph } = await apply(['关于做好有关工作的通知', '表1：车辆信息统计表', '表1显示，车辆较旧。']);
    const aligned = (index: number) => (paragraph(index).ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn>).mock.calls.at(-1);
    expect(paragraph(1).ParagraphFormat).toMatchObject({ FirstLineIndent: 0 });
    expect(aligned(1)).toEqual(aligned(0));
    expect(aligned(2)).not.toEqual(aligned(0));
    expect(paragraph(1).Font).toMatchObject({ NameFarEast: '仿宋_GB2312' });
    expect(paragraph(2).ParagraphFormat).not.toMatchObject({ FirstLineIndent: 0 });
  });

  it('apply: a blank line between attachments keeps the next number plain', async () => {
    const { paragraph } = await apply(['关于做好有关工作的通知', '特此报告。', '附件：', '1.总经理办公会议纪要', '',
      '2.联审联签表', '', '4.不接续的序号']);
    expect(paragraph(5).Font.Bold).toBeUndefined();
    expect(paragraph(5).Font).toMatchObject({ NameFarEast: '仿宋_GB2312' });
    expect(paragraph(7).Font.Bold).toBe(true);
  });
});
