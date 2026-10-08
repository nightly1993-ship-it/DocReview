import { afterEach, describe, expect, it, vi } from 'vitest';
import { automaticHeading } from '../../src/layout/automatic-heading';
import { parseDocxParagraphMetrics } from '../../src/layout/docx-paragraph-metrics';
import { parseDocxNumbering } from '../../src/layout/docx-numbering';
import { buildLayoutReport, mergeDocxParagraphMetrics } from '../../src/layout/report';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { parseLayoutApplyResponse } from '../../src/review/messages';
import { numberedP, numberingDocx, NUMBERING_XML, WORD_NS } from '../fixtures/numbering-fixtures';

const files = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
function host(labels = ['一、']) {
  let offset = 0;
  const rows = labels.map((label, i) => {
    const text = `合成段落${String(i)}\r`;
    const row = { pos: offset, len: text.length, text, label,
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
  it.each([['一、', 'h1'], ['（一）', 'h2'], ['(十二)', 'h2'], ['1.', 'h3'], ['１．', 'h3'], ['（1）', 'h4'], ['(2)', 'h4']])('%s matches the whole label', (label, kind) => {
    expect(automaticHeading(label!)).toBe(kind);
  });
  it.each(['1.1', '1.1.', 'A.', '•', '', '一、正文', '（一）正文', '%1、'])('does not invent a heading for %s', label => {
    expect(automaticHeading(label)).toBeUndefined();
  });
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
    expect(await executeOneShotLayoutApply([f.rows[0]!.text.trim()], true)).toMatchObject({ ok: true, applied: 0 });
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
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(f.ranges[1]!.Font).toEqual({});
    expect(f.ranges[2]!.Font.NameFarEast).toBe('仿宋_GB2312');
  });
});

describe('saved automatic numbering in format checks', () => {
  it('classifies a level-zero Chinese parenthesized list as h2, keeping original text', async () => {
    const parsed = await parseDocxParagraphMetrics(numberingDocx(numberedP('工作要求')));
    expect(parsed).toMatchObject({ paragraphs: [{ prefix: '工作要求', numberingKind: 'h2' }] });
    if ('error' in parsed) throw new Error('fixture');
    const report = mergeDocxParagraphMetrics(buildLayoutReport({}), parsed.paragraphs, false);
    expect(report.items.find(i => i.id === 'h2')?.observed).not.toBeNull();
    expect(report.items.find(i => i.id === 'body')?.status).toBe('unchecked');
    expect(JSON.stringify(report)).not.toContain('工作要求');
  });
  it('uses the current numPr and ignores historical pPrChange, without relaxing AI text projection', async () => {
    const bytes = numberingDocx(numberedP('工作要求', '<w:numPr><w:numId w:val="7"/></w:numPr><w:pPrChange><w:pPr><w:numPr><w:numId w:val="8"/></w:numPr></w:pPr></w:pPrChange>'));
    expect(await parseDocxParagraphMetrics(bytes)).toMatchObject({ paragraphs: [{ numberingKind: 'h2' }] });
    expect(await parseDocxNumbering(bytes)).toMatchObject({ ok: false, detail: 'complex-content' });
  });
  it('keeps paragraph correlation across moved-from and deleted text, without relaxing AI text projection', async () => {
    // Saved paragraphs drop tracked history; the numbering side must project the same text.
    const moved = '<w:p><w:moveFrom w:id="1" w:author="a"><w:r><w:t>移走</w:t><w:softHyphen/></w:r></w:moveFrom><w:r><w:t>正文段落</w:t></w:r></w:p>';
    const deleted = '<w:p><w:del w:id="2" w:author="a"><w:r><w:noBreakHyphen/><w:delText>删去</w:delText></w:r></w:del><w:r><w:t>另一段</w:t></w:r></w:p>';
    const bytes = numberingDocx(numberedP('工作要求') + moved + deleted);
    const parsed = await parseDocxParagraphMetrics(bytes);
    if ('error' in parsed) throw new Error('fixture');
    expect(parsed.paragraphs.map(p => [p.prefix, p.numberingKind])).toEqual([
      ['工作要求', 'h2'], ['正文段落', undefined], ['另一段', undefined],
    ]);
    expect(await parseDocxNumbering(bytes)).toMatchObject({ ok: false, detail: 'complex-content' });
  });
  it('keeps paragraph correlation across empty, self-closing and table paragraphs', async () => {
    const bytes = numberingDocx('<w:p/>' + numberedP('工作要求') + '<w:tbl><w:tr><w:tc>' + numberedP('表内编号') + '</w:tc></w:tr></w:tbl>');
    const parsed = await parseDocxParagraphMetrics(bytes);
    expect(parsed).toMatchObject({ paragraphs: [{ prefix: '' }, { prefix: '工作要求', numberingKind: 'h2' }, { prefix: '表内编号', numberingKind: 'h2', inTable: true }] });
  });
  it.each([
    ['noBreakHyphen', '\u2011', true],
    ['noBreakHyphen', '\u2011', false],
    ['softHyphen', '\u00ad', true],
    ['softHyphen', '\u00ad', false],
  ] as const)('keeps numbering correlation for %s (%s, self-closing: %s)', async (element, character, selfClosing) => {
    const token = selfClosing ? `<w:${element}/>` : `<w:${element}></w:${element}>`;
    const withHyphen = (properties?: string) => numberedP('占位', properties)
      .replace('<w:t>占位</w:t>', `<w:t>前&amp;文</w:t>${token}<w:t>后文</w:t>`);
    const bytes = numberingDocx(withHyphen() + withHyphen('') + numberedP('下一标题'));
    const parsed = await parseDocxParagraphMetrics(bytes);
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.paragraphs.map(p => [p.prefix, p.numberingKind])).toEqual([
      [`前&文${character}后文`, 'h2'], [`前&文${character}后文`, undefined], ['下一标题', 'h2'],
    ]);
    expect(await parseDocxNumbering(bytes)).toMatchObject({ ok: true, paragraphs: [
      { text: `前&文${character}后文` }, { text: `前&文${character}后文` }, { text: '下一标题' },
    ] });
  });
  it.each([
    ['noBreakHyphen', '\u2011'], ['softHyphen', '\u00ad'],
  ])('counts %s toward the 24-character prefix without losing numbering', async (element, character) => {
    const before = '甲'.repeat(23);
    const body = numberedP('占位').replace('<w:t>占位</w:t>',
      `<w:t>${before}</w:t><w:${element}/><w:t>后文</w:t>`);
    expect(await parseDocxParagraphMetrics(numberingDocx(body))).toMatchObject({
      paragraphs: [{ prefix: `${before}${character}`, numberingKind: 'h2' }],
    });
  });
  it('inherits a numbering style and honors numId=0 cancellation', async () => {
    const styles = `<w:styles xmlns:w="${WORD_NS}"><w:style w:type="paragraph" w:styleId="List"><w:pPr><w:numPr><w:numId w:val="7"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Child"><w:basedOn w:val="List"/></w:style></w:styles>`;
    const parsed = await parseDocxParagraphMetrics(numberingDocx(numberedP('继承', '<w:pStyle w:val="Child"/>') + numberedP('取消', '<w:pStyle w:val="Child"/><w:numPr><w:numId w:val="0"/></w:numPr>'), styles));
    if ('error' in parsed) throw new Error('fixture');
    expect(parsed.paragraphs[0]?.numberingKind).toBe('h2');
    expect(parsed.paragraphs[1]?.numberingKind).toBeUndefined();
  });
  it('does not report unresolved definitions or multilevel labels as compliant body text', async () => {
    for (const xml of [NUMBERING_XML.replace('（%1）', '%1.%2'), `<w:numbering xmlns:w="${WORD_NS}"/>`]) {
      const parsed = await parseDocxParagraphMetrics(numberingDocx(numberedP('工作要求'), undefined, xml));
      if ('error' in parsed) throw new Error('fixture');
      expect(parsed.paragraphs[0]?.numberingKind).toBe('unknown');
      const report = mergeDocxParagraphMetrics(buildLayoutReport({}), parsed.paragraphs, false);
      expect(report.items.find(i => i.id === 'h1')).toMatchObject({ status: 'unchecked', observed: expect.stringContaining('自动编号') });
    }
  });
  it('honors legal decimal numbering and rejects hidden/picture/legacy labels', async () => {
    const legal = NUMBERING_XML.replace('<w:start w:val="1"/>', '<w:isLgl/><w:start w:val="1"/>');
    expect(await parseDocxParagraphMetrics(numberingDocx(numberedP('要求'), undefined, legal)))
      .toMatchObject({ paragraphs: [{ numberingKind: 'h4' }] });
    for (const xml of [
      NUMBERING_XML.replace('<w:lvlText w:val="（%1）"/>', '<w:lvlText w:val="（%1）" w:null="1"/>'),
      NUMBERING_XML.replace('<w:start w:val="1"/>', '<w:lvlPicBulletId w:val="1"/><w:start w:val="1"/>'),
      NUMBERING_XML.replace('<w:start w:val="1"/>', '<w:legacy/><w:start w:val="1"/>'),
    ]) expect(await parseDocxParagraphMetrics(numberingDocx(numberedP('要求'), undefined, xml)))
      .toMatchObject({ paragraphs: [{ numberingKind: 'unknown' }] });
  });
});
