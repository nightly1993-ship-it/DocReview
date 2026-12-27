import { describe, expect, it } from 'vitest';
import { parseDocxNumbering } from '../../src/layout/docx-numbering';
import { matchSavedNumbering } from '../../src/review/core/numbering-context';
import { buildDocxZip } from '../fixtures/docx-fixtures';
import { numberedP, numberingDocx, NUMBERING_XML, WORD_NS } from '../fixtures/numbering-fixtures';

describe('saved DOCX automatic numbering', () => {
  it('reads numbered and unnumbered paragraphs without adding labels to text', async () => {
    const result = await parseDocxNumbering(numberingDocx(numberedP('预算管理') + numberedP('普通正文', '') + '<w:p/>'));
    expect(result).toEqual({ ok: true, paragraphs: [
      { text: '预算管理', numbering: { level: 0, pattern: '（%1）', label: '（一）' } }, { text: '普通正文' }, { text: '' },
    ] });
    expect(matchSavedNumbering(result, '预算管理\n普通正文\n')).toEqual({ source: 'saved-docx', paragraphs: [{ line: 1, level: 0, pattern: '（%1）', label: '（一）' }] });
  });

  it('inherits numbering through basedOn, uses definition pStyle level and honors numId=0', async () => {
    const styles = `<w:styles xmlns:w="${WORD_NS}">
      <w:style w:type="paragraph" w:styleId="ListChild"><w:pPr><w:numPr><w:numId w:val="7"/><w:ilvl w:val="8"/></w:numPr></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Derived"><w:basedOn w:val="ListChild"/></w:style></w:styles>`;
    const result = await parseDocxNumbering(numberingDocx(
      numberedP('继承二级', '<w:pStyle w:val="Derived"/>') +
      numberedP('取消编号', '<w:pStyle w:val="Derived"/><w:numPr><w:numId w:val="0"/></w:numPr>') +
      numberedP('直接一级', '<w:pStyle w:val="Derived"/><w:numPr><w:ilvl w:val="0"/></w:numPr>'), styles));
    expect(result).toEqual({ ok: true, paragraphs: [
      { text: '继承二级', numbering: { level: 1, pattern: '%1.%2', label: '一.1' } },
      { text: '取消编号' },
      { text: '直接一级', numbering: { level: 0, pattern: '（%1）', label: '（一）' } },
    ] });
  });

  it('detects default paragraph numbering and applies the instance start override', async () => {
    const styles = `<w:styles xmlns:w="${WORD_NS}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:pPr><w:numPr><w:numId w:val="8"/></w:numPr></w:pPr></w:style></w:styles>`;
    const result = await parseDocxNumbering(numberingDocx(numberedP('重新开始', ''), styles));
    expect(result).toEqual({ ok: true, paragraphs: [{ text: '重新开始', numbering: { level: 0, pattern: '%1、', label: '5、' } }] });
  });

  it('preserves exact text, spaces, entities, split runs, tabs and breaks', async () => {
    const body = numberedP(' A&amp;B ') + '<w:p><w:r><w:t>一</w:t><w:tab/><w:t>二</w:t><w:br/><w:t>三</w:t></w:r></w:p>' + numberedP('末段');
    const result = await parseDocxNumbering(numberingDocx(body));
    const text = ' A&B \n一\t二\n三\n末段';
    expect(matchSavedNumbering(result, text)?.paragraphs.map((row) => row.line)).toEqual([1, 4]);
    expect(matchSavedNumbering(result, text + '\n')).not.toBeNull();
    for (const changed of [text.trim(), text.replace('末段', '新段'), text.replace('一\t二', '一 二'), text + '\n\n']) {
      expect(matchSavedNumbering(result, changed)).toBeNull();
    }
  });

  it('does not confuse manual text numbers with automatic list properties', async () => {
    const result = await parseDocxNumbering(numberingDocx(numberedP('（一）手工编号', '')));
    expect(matchSavedNumbering(result, '（一）手工编号')).toEqual({ source: 'saved-docx', paragraphs: [] });
  });

  it.each(['moveFrom', 'moveTo', 'fldChar', 'instrText', 'txbxContent', 'altChunk'])('rejects unsupported %s projection', async (tag) => {
    expect(await parseDocxNumbering(numberingDocx(numberedP('正文') + `<w:${tag}/>`))).toEqual({ ok: false, reason: 'unsupported', detail: 'complex-content' });
  });

  it('reads tracked run insertions and deletions as the final view', async () => {
    const tracked = '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr><w:rPr><w:ins w:id="1"/></w:rPr></w:pPr>' +
      '<w:ins w:id="2"><w:r><w:t>投资后</w:t></w:r></w:ins><w:del w:id="3"><w:r><w:delText>已删除</w:delText></w:r></w:del>' +
      '<w:r><w:rPr><w:b/><w:rPrChange w:id="4"><w:rPr/></w:rPrChange></w:rPr><w:t>评价</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:pPrChange w:id="5"><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="8"/></w:numPr></w:pPr></w:pPrChange></w:pPr>' +
      '<w:ins w:id="6"><w:r><w:t>普通正文</w:t></w:r></w:ins></w:p>' + numberedP('第二项');
    const result = await parseDocxNumbering(numberingDocx(tracked));
    expect(result).toEqual({ ok: true, paragraphs: [
      { text: '投资后评价', numbering: { level: 0, pattern: '（%1）', label: '（一）' } },
      { text: '普通正文' },
      { text: '第二项', numbering: { level: 0, pattern: '（%1）', label: '（二）' } },
    ] });
    expect(matchSavedNumbering(result, '投资后评价\n普通正文\n第二项\n')?.paragraphs.map((row) => [row.line, row.label]))
      .toEqual([[1, '（一）'], [3, '（二）']]);
    // Deleted text never re-enters the projection used for the match.
    expect(matchSavedNumbering(result, '投资后已删除评价\n普通正文\n第二项')).toBeNull();
  });

  it('rejects a deleted paragraph mark, which merges paragraphs in the final view', async () => {
    const merged = '<w:p><w:pPr><w:rPr><w:del w:id="1"/></w:rPr></w:pPr><w:r><w:t>前段</w:t></w:r></w:p>' + numberedP('后段');
    expect(await parseDocxNumbering(numberingDocx(merged))).toEqual({ ok: false, reason: 'unsupported', detail: 'complex-content' });
  });

  it('rejects missing/cyclic styles, missing numbering definitions and malformed XML', async () => {
    const circular = `<w:styles xmlns:w="${WORD_NS}"><w:style w:styleId="A"><w:basedOn w:val="B"/></w:style><w:style w:styleId="B"><w:basedOn w:val="A"/></w:style></w:styles>`;
    for (const bytes of [
      numberingDocx(numberedP('正文', '<w:pStyle w:val="A"/>')),
      numberingDocx(numberedP('正文', '<w:pStyle w:val="A"/>'), circular),
      numberingDocx(numberedP('正文'), undefined, `<w:numbering xmlns:w="${WORD_NS}"/>`),
      numberingDocx('<w:p><w:r></w:p>'),
      numberingDocx(numberedP('正文'), undefined, NUMBERING_XML.replace(WORD_NS, 'https://invalid.example')),
      numberingDocx(numberedP('正文'), undefined, '<!DOCTYPE x>' + NUMBERING_XML),
    ]) expect((await parseDocxNumbering(bytes)).ok).toBe(false);
  });

  it('rejects duplicate archive parts and oversized XML', async () => {
    expect((await parseDocxNumbering(buildDocxZip([
      { name: 'word/document.xml', content: '<x/>' }, { name: 'word/document.xml', content: '<x/>' },
    ]))).ok).toBe(false);
    expect((await parseDocxNumbering(numberingDocx(numberedP('x'.repeat(1_000_001))))).ok).toBe(false);
  });
});

describe('numbered reading labels', () => {
  const p = (level: number, id = 7): string => numberedP('合成正文', `<w:numPr><w:ilvl w:val="${String(level)}"/><w:numId w:val="${String(id)}"/></w:numPr>`);
  async function labels(body: string, xml = NUMBERING_XML, styles?: string): Promise<(string | undefined)[]> {
    const result = await parseDocxNumbering(numberingDocx(body, styles, xml));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('fixture');
    return result.paragraphs.map((paragraph) => paragraph.numbering?.label);
  }

  it('continues across unnumbered paragraphs and keeps concrete lists independent', async () => {
    expect(await labels(p(0) + numberedP('间隔', '') + p(0) + p(0, 8) + p(0) + p(0, 8))).toEqual(['（一）', undefined, '（二）', '5、', '（三）', '6、']);
  });

  it('restarts children after the preceding level; preserves parent counters', async () => {
    expect(await labels(p(0) + p(1) + p(1) + p(0) + p(1))).toEqual(['（一）', '一.1', '一.2', '（二）', '二.1']);
  });

  it('honors never-restart and explicit ancestor restart', async () => {
    const never = NUMBERING_XML.replace('<w:pStyle', '<w:lvlRestart w:val="0"/><w:pStyle');
    expect(await labels(p(0) + p(1) + p(0) + p(1), never)).toEqual(['（一）', '一.1', '（二）', '二.2']);
    const extra = '<w:lvl w:ilvl="2"><w:start w:val="4"/><w:lvlRestart w:val="1"/><w:lvlText w:val="%3)"/></w:lvl>';
    const explicit = NUMBERING_XML.replace('</w:abstractNum>', extra + '</w:abstractNum>');
    expect(await labels(p(0) + p(2) + p(1) + p(2) + p(0) + p(2), explicit)).toEqual(['（一）', '4)', '一.1', '5)', '（二）', '4)']);
  });

  it('honors startOverride without a lvl override and reuses it on restart', async () => {
    const xml = NUMBERING_XML.replace('<w:abstractNumId w:val="9"/></w:num>', '<w:abstractNumId w:val="9"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="5"/></w:lvlOverride></w:num>');
    expect(await labels(p(0) + p(1) + p(1) + p(0) + p(1), xml)).toEqual(['（一）', '一.5', '一.6', '（二）', '二.5']);
  });

  it.each([
    ['chineseCounting', '10', '十'], ['chineseCounting', '101', '一百零一'],
    ['chineseCounting', '110', '一百一十'], ['chineseCounting', '1001', '一千零一'],
    ['decimal', '12', '12'], ['decimalZero', '2', '02'], ['decimalFullWidth', '12', '１２'],
    ['upperLetter', '2', 'B'], ['lowerLetter', '3', 'c'], ['upperRoman', '14', 'XIV'], ['lowerRoman', '9', 'ix'],
  ])('formats %s start %s', async (kind, start, expected) => {
    const xml = NUMBERING_XML.replace('chineseCounting', kind).replace('<w:start w:val="1"/>', `<w:start w:val="${start}"/>`);
    expect(await labels(p(0), xml)).toEqual([`（${expected}）`]);
  });

  it('uses decimal for legal numbering and zero when no start is specified', async () => {
    expect(await labels(p(0) + p(1), NUMBERING_XML.replace('<w:pStyle', '<w:isLgl/><w:pStyle'))).toEqual(['（一）', '1.1']);
    expect(await labels(p(0), NUMBERING_XML.replace('<w:start w:val="1"/>', ''))).toEqual(['（零）']);
  });

  it('keeps known numbering without inventing unsupported values or font-dependent glyphs', async () => {
    for (const xml of [
      NUMBERING_XML.replace('chineseCounting', 'custom'),
      NUMBERING_XML.replace('<w:start w:val="1"/>', '<w:start w:val="bad"/>'),
      NUMBERING_XML.replace('<w:pStyle', '<w:lvlRestart w:val="bad"/><w:pStyle'),
      NUMBERING_XML.replace('<w:lvlText w:val="（%1）"/>', '<w:lvlText w:val="\uf0b7"/>'),
      NUMBERING_XML.replace('<w:lvlText w:val="（%1）"/>', '<w:lvlText w:val="（%1）"/><w:lvlPicBulletId w:val="1"/>'),
      NUMBERING_XML.replace('w:abstractNumId="9"', 'w:abstractNumId="9" w:restartNumberingAfterBreak="1"'),
    ]) {
      const result = await parseDocxNumbering(numberingDocx(p(0), undefined, xml));
      expect(result).toMatchObject({ ok: true, paragraphs: [{ numbering: { level: 0 } }] });
      if (result.ok) expect(result.paragraphs[0]?.numbering).not.toHaveProperty('label');
    }
  });

  it('reads literal Unicode bullets', async () => {
    const xml = NUMBERING_XML.replace('chineseCounting', 'bullet').replace('（%1）', '•');
    expect(await labels(p(0) + p(0), xml)).toEqual(['•', '•']);
  });

  it('resolves numbering style links but rejects circular links and duplicate levels', async () => {
    const linked = NUMBERING_XML.replace('</w:numbering>', '<w:abstractNum w:abstractNumId="10"><w:numStyleLink w:val="List"/></w:abstractNum><w:num w:numId="10"><w:abstractNumId w:val="10"/></w:num></w:numbering>');
    const styles = `<w:styles xmlns:w="${WORD_NS}"><w:style w:type="numbering" w:styleId="List"><w:pPr><w:numPr><w:numId w:val="7"/></w:numPr></w:pPr></w:style></w:styles>`;
    expect(await labels(p(0, 10) + p(0, 10), linked, styles)).toEqual(['（一）', '（二）']);
    expect(await parseDocxNumbering(numberingDocx(p(0, 10), styles.replace('w:val="7"', 'w:val="10"'), linked))).toMatchObject({ ok: false, detail: 'definitions' });
    expect(await parseDocxNumbering(numberingDocx(p(0), undefined, NUMBERING_XML.replace('</w:abstractNum>', '<w:lvl w:ilvl="0"/></w:abstractNum>')))).toMatchObject({ ok: false, detail: 'definitions' });
  });

  it('restarts deeper levels when a higher level increments and supports chineseCountingThousand', async () => {
    const threeLevel = `<w:numbering xmlns:w="${WORD_NS}">
      <w:abstractNum w:abstractNumId="9">
        <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCountingThousand"/><w:lvlText w:val="%1、"/></w:lvl>
        <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="（%2）"/></w:lvl>
        <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%3."/></w:lvl>
      </w:abstractNum>
      <w:num w:numId="7"><w:abstractNumId w:val="9"/></w:num>
    </w:numbering>`;
    // Jump directly from level 2 back to level 0: level 2 must restart to 1.
    expect(await labels(p(0) + p(1) + p(2) + p(2) + p(0) + p(2), threeLevel))
      .toEqual(['一、', '（一）', '1.', '2.', '二、', '1.']);
  });
});
