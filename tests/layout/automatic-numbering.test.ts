import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDocxNumbering } from '../../src/layout/docx-numbering';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { parseLayoutApplyResponse } from '../../src/review/messages';
import { numberedP, numberingDocx } from '../fixtures/numbering-fixtures';

const files = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
function host(labels = ['一、']) {
  let offset = 0;
  const rows = labels.map((label, i) => {
    const text = `合成段落${String(i)}\r`;
    const row = { pos: offset, len: text.length, text, label, good: true,
      prop: { list_id: 7, list_level: 0 } as Record<string, unknown> };
    offset += text.length;
    return row;
  });
  const text = rows.map(r => r.text).join('');
  const ranges = rows.map(r => ({ Text: r.text, Start: r.pos, End: r.pos + r.len,
    Font: {} as Record<string, unknown>, ParagraphFormat: {} as Record<string, unknown> }));
  const logic = {
    specHidden: { getText: (p: number, len: number) => ({ text: text.slice(p, p + len) }) },
    collectPapxs: (p: number, len: number) => rows.filter(r => r.pos < p + len && r.pos + r.len > p),
  };
  const doc = { getMainTextLength: () => text.length, getDataLogic: () => logic };
  const service = { doc, dataLogic: logic,
    getAutoNumNodeByPos: vi.fn((p: number) => {
      const r = rows.find(r => r.pos === p)!;
      return { pos: r.pos, end: r.pos + r.len, level: r.prop.list_level,
        rawListId: r.prop.list_id, listId: 99, isVirtual: false, label: r.label };
    }),
    formatAutoNumNode: vi.fn((n: { label: string }) => n.label),
  };
  const app = { data: { doc, autonum: service } };
  const api = { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => ranges[i - 1] ? { Range: ranges[i - 1] } : undefined } },
  } } };
  vi.stubGlobal('APP', app); vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(files.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  return { rows, ranges, logic, doc, app, service, api };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('automatic heading classification', () => {
  it('reads all four kinds from live labels without rewriting text or list metadata', async () => {
    const f = host(['一、', '（一）', '1.', '（1）']);
    const before = JSON.stringify(f.rows);
    const result = await executeOneShotLayoutApply();
    expect(parseLayoutApplyResponse(result)).not.toBeNull();
    expect(result).toMatchObject({ ok: true, applied: 4, counts: { title: { detected: 0 } } });
    expect(f.ranges.map(r => r.Font.NameFarEast)).toEqual(['黑体', '楷体_GB2312', '仿宋_GB2312', '仿宋_GB2312']);
    expect(f.ranges.every(r => r.Font.Size === 16)).toBe(true);
    expect(f.ranges.map(r => r.Text)).toEqual(f.rows.map(r => r.text));
    expect(JSON.stringify(f.rows)).toBe(before);
    // rawListId is the paragraph's instance; listId may refer to its base list.
    expect(f.service.getAutoNumNodeByPos).toHaveBeenCalled();
    if (result.ok) expect(result.summary).toContain('识别4段');
  });
  it('uses the public read-only ListString on an unrecognized deployment', async () => {
    const f = host(['（一）']); vi.mocked(performance.getEntriesByType).mockReturnValue([]);
    Object.assign(f.ranges[0]!, { ListFormat: Promise.resolve({ ListString: '（一）', ListType: 3 }) });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, applied: 1 });
    expect(f.ranges[0]!.Font.NameFarEast).toBe('楷体_GB2312');
    expect(f.service.getAutoNumNodeByPos).not.toHaveBeenCalled();
  });
  it.each(['range', 'text', 'node', 'label', 'service', 'level'])('skips unresolved native numbering: %s', async mode => {
    const f = host();
    if (mode === 'range') f.ranges[0]!.Start += 1;
    if (mode === 'text') f.ranges[0]!.Text = '外部修改\r';
    if (mode === 'node') f.service.getAutoNumNodeByPos.mockImplementation(() => { throw new Error('not-ready'); });
    if (mode === 'label') f.rows[0]!.label = '1.1';
    if (mode === 'service') f.service.dataLogic = { ...f.logic };
    if (mode === 'level') f.rows[0]!.prop.list_level = 9;
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, applied: 0 });
    expect(f.ranges[0]!.Font).toEqual({});
    if (result.ok) expect(result.summary).toContain('未能确认1段');
  });
  it('rechecks a label change with identical paragraph text before writing', async () => {
    const f = host();
    f.service.formatAutoNumNode.mockReturnValueOnce('一、').mockReturnValue('（一）');
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(f.ranges[0]!.Font).toEqual({});
  });
  it('skips table paragraphs before reading numbering', async () => {
    const f = host();
    // The current editor's own table marker decides (2.1.60), not a saved-file prefix.
    f.rows[0]!.prop.nest_level = 1;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, applied: 0 });
    expect(f.service.getAutoNumNodeByPos).not.toHaveBeenCalled();
    expect(f.ranges[0]!.Font).toEqual({});
  });
  it('handles canceled lists without interpreting old numbering', async () => {
    const f = host(); f.rows[0]!.prop.list_id = -1;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(f.service.getAutoNumNodeByPos).not.toHaveBeenCalled();
    expect(f.ranges[0]!.Font.NameFarEast).toBe('方正小标宋简体');
  });
  it('excludes a queued body paragraph that acquires numbering without a text change', async () => {
    const f = host(['一、', '一、', '一、']);
    f.rows.forEach(r => { r.prop.list_id = -1; });
    const paragraphs = f.api.Application.ActiveDocument.Content.Paragraphs;
    const item = paragraphs.Item;
    let reads = 0;
    paragraphs.Item = (index) => {
      if (index === 2 && ++reads === 2) f.rows[1]!.prop.list_id = 7;
      return item(index);
    };
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(f.ranges[1]!.Font).toEqual({});
    expect(f.ranges[2]!.Font.NameFarEast).toBe('仿宋_GB2312');
  });
});

describe('saved numbering for the AI review fallback', () => {
  it('uses the current numPr and ignores historical pPrChange', async () => {
    const bytes = numberingDocx(numberedP('工作要求', '<w:numPr><w:numId w:val="7"/></w:numPr><w:pPrChange><w:pPr><w:numPr><w:numId w:val="8"/></w:numPr></w:pPr></w:pPrChange>'));
    expect(await parseDocxNumbering(bytes)).toEqual({ ok: true, paragraphs: [
      { text: '工作要求', numbering: { level: 0, pattern: '（%1）', label: '（一）' } },
    ] });
  });
  it('fails closed on moved text', async () => {
    const moved = '<w:p><w:moveFrom w:id="1" w:author="a"><w:r><w:t>移走</w:t><w:softHyphen/></w:r></w:moveFrom><w:r><w:t>正文段落</w:t></w:r></w:p>';
    expect(await parseDocxNumbering(numberingDocx(numberedP('工作要求') + moved))).toMatchObject({ ok: false, detail: 'complex-content' });
  });
  it.each([
    ['noBreakHyphen', '\u2011', true],
    ['noBreakHyphen', '\u2011', false],
    ['softHyphen', '\u00ad', true],
    ['softHyphen', '\u00ad', false],
  ] as const)('keeps %s (%s, self-closing: %s) in the projected text', async (element, character, selfClosing) => {
    const token = selfClosing ? `<w:${element}/>` : `<w:${element}></w:${element}>`;
    const withHyphen = (properties?: string) => numberedP('占位', properties)
      .replace('<w:t>占位</w:t>', `<w:t>前&amp;文</w:t>${token}<w:t>后文</w:t>`);
    const bytes = numberingDocx(withHyphen() + withHyphen('') + numberedP('下一标题'));
    expect(await parseDocxNumbering(bytes)).toMatchObject({ ok: true, paragraphs: [
      { text: `前&文${character}后文` }, { text: `前&文${character}后文` }, { text: '下一标题' },
    ] });
  });
});
