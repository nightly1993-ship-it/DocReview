import { describe, expect, it, vi } from 'vitest';

import {
  buildDocxZip,
  compliantDocumentXml,
} from '../fixtures/docx-fixtures';
import {
  parseDocxParagraphMetrics,
} from '../../src/layout/docx-paragraph-metrics';
import { buildLayoutReport, mergeSavedDocx } from '../../src/layout/report';


describe('parseDocxParagraphMetrics', () => {
  it('inflates document, styles and numbering once per check, without caching across checks', async () => {
    const NativeStream = DecompressionStream;
    let inflates = 0;
    vi.stubGlobal('DecompressionStream', class extends NativeStream {
      constructor(format: CompressionFormat) { super(format); inflates += 1; }
    });
    try {
      const bytes = buildDocxZip([
        { name: 'word/document.xml', content: compliantDocumentXml(), method: 8 },
        { name: 'word/styles.xml', content: '<w:styles/>', method: 8 },
        { name: 'word/numbering.xml', content: '<w:numbering/>', method: 8 },
      ]);
      const first = await parseDocxParagraphMetrics(bytes);
      expect(first).toMatchObject({ paragraphs: [{ prefix: '普通正文' }], truncated: false });
      expect(inflates).toBe(3);
      expect(await parseDocxParagraphMetrics(bytes)).toEqual(first);
      expect(inflates).toBe(6);
    } finally { vi.unstubAllGlobals(); }
  });
  it('parses a stored document.xml and extracts bounded paragraph metrics', async () => {
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: compliantDocumentXml() }]),
    );
    expect(result).toEqual({
      paragraphs: [
        {
          prefix: '普通正文',
          fontName: '仿宋_GB2312',
          size: 16,
          alignment: 3,
          lineSpacing: 28,
          firstLineIndent: 2,
          firstLineIndentUnit: 'character',
          spaceBefore: 0,
          spaceAfter: 0,
          spacing: 0,
          scaling: 100,
          widowControl: false,
        },
      ],
      truncated: false,
    });
  });

  it('inflates method 8 with deflate-raw', async () => {
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: compliantDocumentXml('压缩正文'), method: 8 }]),
    );
    expect(result).toMatchObject({
      paragraphs: [{ prefix: '压缩正文', fontName: '仿宋_GB2312', size: 16 }],
      truncated: false,
    });
  });

  it('uses eastAsia before ascii without treating paragraph-mark rPr as text-run formatting', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:pPr><w:rPr><w:rFonts w:eastAsia="楷体_GB2312" w:ascii="Arial"/><w:sz w:val="28"/></w:rPr></w:pPr><w:r><w:t>段落样式</w:t></w:r></w:p>' +
      '<w:p><w:r><w:rPr><w:rFonts w:eastAsia="黑体" w:ascii="Arial"/></w:rPr><w:t>运行样式</w:t></w:r></w:p>' +
      '</w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      paragraphs: [
        { prefix: '段落样式' },
        { prefix: '运行样式', fontName: '黑体' },
      ],
    });
    if (!('error' in result)) {
      expect(result.paragraphs[0]?.fontName).toBeUndefined();
      expect(result.paragraphs[0]?.size).toBeUndefined();
    }
  });

  it('maps alignments, exact spacing, converts before/after twips to points, and keeps twip first-line indent', async () => {
    const xml =
      '<w:document><w:body><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:line="400" w:lineRule="atLeast" w:before="120" w:after="240"/><w:ind w:firstLine="480"/></w:pPr><w:r><w:t>格式段落</w:t></w:r></w:p></w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      paragraphs: [
        {
          prefix: '格式段落',
          alignment: 1,
          firstLineIndent: 480,
          firstLineIndentUnit: 'twip',
          spaceBefore: 6,
          spaceAfter: 12,
        },
      ],
    });
  });

  it('never reports a positive beforeLines/afterLines gap as 0 磅 spacing', async () => {
    const xml =
      '<w:document><w:body><w:p><w:pPr><w:spacing w:beforeLines="50" w:afterLines="100"/></w:pPr><w:r><w:t>行单位段距</w:t></w:r></w:p></w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      paragraphs: [{ prefix: '行单位段距', spaceBefore: 1, spaceAfter: 1 }],
    });
  });

  it('keeps the larger of twip spacing and a positive line-unit gap', async () => {
    const xml =
      '<w:document><w:body><w:p><w:pPr><w:spacing w:before="120" w:beforeLines="100"/></w:pPr><w:r><w:t>双单位段距</w:t></w:r></w:p></w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      paragraphs: [{ prefix: '双单位段距', spaceBefore: 6 }],
    });
  });

  it('marks paragraphs inside w:tbl as inTable and keeps body paragraphs clean', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>正文段落一</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc>' +
      '<w:p><w:r><w:t>表格单元格甲</w:t></w:r></w:p>' +
      '</w:tc><w:tc><w:p><w:r><w:t>表格单元格乙</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>嵌套前表格段</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>嵌套表格段</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '</w:tc></w:tr></w:tbl>' +
      '<w:p><w:r><w:t>表格后正文段</w:t></w:r></w:p>' +
      '</w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.paragraphs.map((p) => [p.prefix, p.inTable === true])).toEqual([
        ['正文段落一', false],
        ['表格单元格甲', true],
        ['表格单元格乙', true],
        ['嵌套前表格段', true],
        ['嵌套表格段', true],
        ['表格后正文段', false],
      ]);
    }
  });

  it('produces an empty prefix for an empty table cell paragraph', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>非空单元格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '</w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.paragraphs.map((p) => [p.prefix, p.inTable === true])).toEqual([
        ['', true],
        ['非空单元格', true],
      ]);
    }
  });

  it('strips CR and LF from the classification prefix', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>第一行\n第二行\r第三行</w:t></w:r></w:p>' +
      '</w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({ paragraphs: [{ prefix: '第一行第二行第三行' }] });
  });

  it('keeps only body paragraphs and does not truncate a 201-paragraph body', async () => {
    const header = '<w:hdr><w:p><w:r><w:t>不可见页眉</w:t></w:r></w:p></w:hdr>';
    const paragraphs = Array.from(
      { length: 201 },
      (_, index) => `<w:p><w:r><w:t>正文${index}</w:t></w:r></w:p>`,
    ).join('');
    const xml = `<w:document>${header}<w:body>${paragraphs}</w:body></w:document>`;
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({ truncated: false });
    if (!('error' in result)) {
      expect(result.paragraphs).toHaveLength(201);
      expect(result.paragraphs[0]?.prefix).toBe('正文0');
      expect(result.paragraphs[200]?.prefix).toBe('正文200');
      expect(result.paragraphs.some((paragraph) => paragraph.prefix.includes('不可见'))).toBe(false);
    }
  });

  it('decodes XML entities and limits the classification prefix to 24 characters', async () => {
    const text = '  一、这是一个很长的段落前缀，后面不应进入结果还有更多字符  ';
    const xml =
      `<w:document><w:body><w:p><w:r><w:t>${text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;')}</w:t></w:r></w:p></w:body></w:document>`;
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({ paragraphs: [{ prefix: '一、这是一个很长的段落前缀，后面不应进入结果还有' }] });
    if (!('error' in result)) {
      expect(result.paragraphs[0]!.prefix.length).toBe(24);
      expect(JSON.stringify(result)).toContain('一、这是一个很长的段落前缀');
      expect(JSON.stringify(result)).not.toContain('更多字符');
    }
  });

  it('fails closed for old .doc, missing body, missing document, and unsupported compression', async () => {
    expect(
      await parseDocxParagraphMetrics(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])),
    ).toEqual({ error: 'not-docx' });
    expect(
      await parseDocxParagraphMetrics(
        buildDocxZip([{ name: 'word/document.xml', content: '<w:document/>' }]),
      ),
    ).toEqual({ error: 'xml-invalid' });
    expect(
      await parseDocxParagraphMetrics(
        buildDocxZip([{ name: 'word/styles.xml', content: '<w:styles/>' }]),
      ),
    ).toEqual({ error: 'document-missing' });
    const unsupported = buildDocxZip([
      { name: 'word/document.xml', content: compliantDocumentXml(), method: 0 },
    ]);
    new DataView(unsupported.buffer).setUint16(8, 12, true);
    expect(await parseDocxParagraphMetrics(unsupported)).toEqual({
      error: 'unsupported-compression',
    });
  });

  it('reads paper size and margins from the last sectPr in twips', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>普通正文</w:t></w:r></w:p>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1587"/>' +
      '</w:sectPr></w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      paragraphs: [{ prefix: '普通正文' }],
      truncated: false,
      page: {
        pageWidth: 11906,
        pageHeight: 16838,
        topMargin: 2098,
        rightMargin: 1474,
        bottomMargin: 1984,
        leftMargin: 1587,
      },
    });
  });

  it('carries the saved page setup into the report when PageSetup cannot be read', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>普通正文</w:t></w:r></w:p>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1587"/>' +
      '</w:sectPr></w:body></w:document>';
    const docx = await parseDocxParagraphMetrics(buildDocxZip([{ name: 'word/document.xml', content: xml }]));
    if ('error' in docx) throw new Error(docx.error);
    // A deployment whose PageSetup properties throw yields no values at all.
    const merged = mergeSavedDocx(buildLayoutReport({}), docx);
    expect(merged.items.find(item => item.id === 'paper')).toMatchObject({ status: 'match', source: 'saved-docx' });
    expect(merged.items.find(item => item.id === 'page')).toMatchObject({ status: 'match', source: 'saved-docx' });
  });

  it('ignores formats recorded only in tracked-change history', async () => {
    // Code review P2: pPrChange/rPrChange hold the previous format, not the current one.
    const xml = '<w:document><w:body><w:p><w:pPr><w:pPrChange w:id="1" w:author="a"><w:pPr><w:jc w:val="center"/>'
      + '<w:spacing w:line="560" w:lineRule="exact"/></w:pPr></w:pPrChange></w:pPr>'
      + '<w:r><w:rPr><w:rPrChange w:id="2" w:author="a"><w:rPr><w:rFonts w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体"/>'
      + '<w:sz w:val="44"/></w:rPr></w:rPrChange></w:rPr><w:t>正文段落</w:t></w:r></w:p></w:body></w:document>';
    const parsed = await parseDocxParagraphMetrics(buildDocxZip([{ name: 'word/document.xml', content: xml }]));
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.paragraphs[0]).toEqual({ prefix: '正文段落' });
  });

  it('keeps the current format when the history differs, and skips deleted runs', async () => {
    const xml = '<w:document><w:body><w:p><w:pPr><w:jc w:val="both"/><w:pPrChange w:id="1" w:author="a"><w:pPr>'
      + '<w:jc w:val="center"/></w:pPr></w:pPrChange></w:pPr>'
      + '<w:del w:id="3" w:author="a"><w:r><w:rPr><w:rFonts w:eastAsia="黑体"/><w:sz w:val="44"/></w:rPr><w:tab/></w:r></w:del>'
      + '<w:r><w:rPr><w:rFonts w:ascii="仿宋_GB2312" w:hAnsi="仿宋_GB2312" w:eastAsia="仿宋_GB2312"/><w:sz w:val="32"/>'
      + '<w:rPrChange w:id="2" w:author="a"><w:rPr><w:sz w:val="44"/></w:rPr></w:rPrChange></w:rPr><w:t>正文段落</w:t></w:r>'
      + '</w:p></w:body></w:document>';
    const parsed = await parseDocxParagraphMetrics(buildDocxZip([{ name: 'word/document.xml', content: xml }]));
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.paragraphs[0]).toMatchObject({ prefix: '正文段落', alignment: 3, fontName: '仿宋_GB2312', size: 16 });
    expect(parsed.paragraphs[0]!.mixedFields).toBeUndefined();
  });

  it('reads the current page setup when the last sectPr carries a tracked change', async () => {
    // The previous setup sits in a nested sectPr inside sectPrChange.
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>普通正文</w:t></w:r></w:p>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1587"/>' +
      '<w:sectPrChange w:id="1" w:author="a"><w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
      '<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/></w:sectPr></w:sectPrChange>' +
      '</w:sectPr></w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      page: {
        pageWidth: 11906,
        pageHeight: 16838,
        topMargin: 2098,
        rightMargin: 1474,
        bottomMargin: 1984,
        leftMargin: 1587,
      },
    });
  });

  it('prefers the last sectPr when a paragraph also carries one', async () => {
    const xml =
      '<w:document><w:body>' +
      '<w:p><w:pPr><w:sectPr><w:pgSz w:w="1" w:h="2"/></w:sectPr></w:pPr>' +
      '<w:r><w:t>前节</w:t></w:r></w:p>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>' +
      '</w:body></w:document>';
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([{ name: 'word/document.xml', content: xml }]),
    );
    expect(result).toMatchObject({
      page: { pageWidth: 11906, pageHeight: 16838 },
    });
  });
});

describe('段距样式继承解析（A28：未标注但生效的段距）', () => {
  const stylesXml = (body: string): string =>
    `<w:styles>${body}</w:styles>`;
  const paragraph = (pPr: string, text: string): string =>
    `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const documentXml = (...paragraphs: string[]): string =>
    `<w:document><w:body>${paragraphs.join('')}</w:body></w:document>`;

  it('无直接段距时从 pStyle 样式继承磅值并标注来源', async () => {
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([
        {
          name: 'word/document.xml',
          content: documentXml(
            paragraph('<w:pStyle w:val="Heading2"/>', '（一）总体要求'),
          ),
        },
        {
          name: 'word/styles.xml',
          content: stylesXml(
            '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="260" w:after="260"/></w:pPr></w:style>',
          ),
        },
      ]),
    );
    expect(result).toMatchObject({
      paragraphs: [
        {
          prefix: '（一）总体要求',
          spaceBefore: 13,
          spaceAfter: 13,
          spaceBeforeSource: '样式(heading 2):13磅',
          spaceAfterSource: '样式(heading 2):13磅',
        },
      ],
    });
  });

  it('样式行单位段距继承为 0.5行（有效值按≥1磅折算，展示保留行值）', async () => {
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([
        {
          name: 'word/document.xml',
          content: documentXml(
            paragraph('<w:pStyle w:val="H"/>', '（一）行单位'),
          ),
        },
        {
          name: 'word/styles.xml',
          content: stylesXml(
            '<w:style w:type="paragraph" w:styleId="H"><w:name w:val="标题 2"/><w:pPr><w:spacing w:beforeLines="50" w:afterLines="50"/></w:pPr></w:style>',
          ),
        },
      ]),
    );
    expect(result).toMatchObject({
      paragraphs: [
        {
          spaceBefore: 1,
          spaceAfter: 1,
          spaceBeforeLines: 0.5,
          spaceAfterLines: 0.5,
          spaceBeforeSource: '样式(标题 2):0.5行',
        },
      ],
    });
  });

  it('basedOn 链逐级回退到默认样式与文档默认；直接值优先且仅补缺失一边', async () => {
    const result = await parseDocxParagraphMetrics(
      buildDocxZip([
        {
          name: 'word/document.xml',
          content: documentXml(
            paragraph('<w:pStyle w:val="Child"/><w:spacing w:before="40"/>', '混合来源'),
          ),
        },
        {
          name: 'word/styles.xml',
          content: stylesXml(
            '<w:style w:type="paragraph" w:styleId="Child"><w:name w:val="child"/><w:basedOn w:val="Parent"/><w:pPr/></w:style>' +
              '<w:style w:type="paragraph" w:styleId="Parent"><w:name w:val="parent"/><w:pPr><w:spacing w:after="100"/></w:pPr></w:style>' +
              '<w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="normal"/><w:pPr/></w:style>' +
              '<w:docDefaults><w:pPrDefault><w:pPr><w:spacing w:before="20"/></w:pPr></w:pPrDefault></w:docDefaults>',
          ),
        },
      ]),
    );
    expect(result).toMatchObject({
      paragraphs: [
        {
          spaceBefore: 2,
          spaceAfter: 5,
          spaceAfterSource: '样式(parent):5磅',
        },
      ],
    });
  });

  it('basedOn 环链安全终止；无 styles.xml 时保持原行为（未标注、无来源）', async () => {
    const cyclic = await parseDocxParagraphMetrics(
      buildDocxZip([
        {
          name: 'word/document.xml',
          content: documentXml(paragraph('<w:pStyle w:val="A"/>', '环形')),
        },
        {
          name: 'word/styles.xml',
          content: stylesXml(
            '<w:style w:type="paragraph" w:styleId="A"><w:name w:val="a"/><w:basedOn w:val="B"/><w:pPr/></w:style>' +
              '<w:style w:type="paragraph" w:styleId="B"><w:name w:val="b"/><w:basedOn w:val="A"/><w:pPr><w:spacing w:before="60"/></w:pPr></w:style>',
          ),
        },
      ]),
    );
    expect(cyclic).toMatchObject({
      paragraphs: [{ spaceBefore: 3, spaceBeforeSource: '样式(b):3磅' }],
    });
    const noStyles = await parseDocxParagraphMetrics(
      buildDocxZip([
        {
          name: 'word/document.xml',
          content: documentXml(paragraph('<w:pStyle w:val="A"/>', '无样式表')),
        },
      ]),
    );
    expect(noStyles).toMatchObject({ paragraphs: [{ prefix: '无样式表' }] });
    expect(
      (noStyles as unknown as { paragraphs: Array<Record<string, unknown>> }).paragraphs[0],
    ).not.toHaveProperty('spaceBefore');
    expect(
      (noStyles as unknown as { paragraphs: Array<Record<string, unknown>> }).paragraphs[0],
    ).not.toHaveProperty('spaceBeforeSource');
  });
});
