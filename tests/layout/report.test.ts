import { describe, expect, it } from 'vitest';

import {
  buildLayoutReport,
  markDocxUnavailable,
  mergeDocxParagraphMetrics,
} from '../../src/layout/report';
import type { LayoutValues, ParagraphMetrics } from '../../src/layout/values';

const MM_VALUES: LayoutValues = {
  pageWidth: 210,
  pageHeight: 297,
  topMargin: 37,
  bottomMargin: 35,
  leftMargin: 28,
  rightMargin: 26,
};

/** Fixed card order: 纸张 / 页面设置 / 正文 / 四级标题 / 公文标题. */
const CARD_IDS = ['paper', 'page', 'body', 'h1', 'h2', 'h3', 'h4', 'doc-title'];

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

describe('docx layout report merge', () => {
  it('overlays paper and page cards from saved docx sectPr when WPS values are missing', () => {
    const merged = mergeDocxParagraphMetrics(
      buildLayoutReport({}),
      [{ prefix: '普通正文', fontName: '仿宋_GB2312', size: 16 }],
      false,
      {
        pageWidth: 11906,
        pageHeight: 16838,
        topMargin: 2098,
        leftMargin: 1587,
        bottomMargin: 1984,
        rightMargin: 1474,
      },
    );
    const byId = new Map(merged.items.map((item) => [item.id, item]));
    expect(merged.unit).toBe('twips');
    expect(byId.get('paper')).toMatchObject({
      status: 'match',
      source: 'saved-docx',
    });
    expect(byId.get('paper')?.observed).toMatch(/210\.\d × 297\.\d mm/u);
    expect(byId.get('page')).toMatchObject({
      status: 'match',
      source: 'saved-docx',
    });
    expect(byId.get('page')?.observed).toContain('天头');
  });

  it('replaces style checks with saved docx metrics and preserves page cards', () => {
    const base = buildLayoutReport(MM_VALUES);
    const merged = mergeDocxParagraphMetrics(base, [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        alignment: 3,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
        spacing: 0,
        scaling: 100,
        widowControl: false,
      },
      {
        prefix: '一、标题',
        fontName: '黑体',
        size: 16,
        alignment: 0,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
        spacing: 0,
        scaling: 100,
        widowControl: false,
      },
      {
        prefix: '关于工作的通知',
        fontName: '方正小标宋简体',
        size: 22,
        alignment: 1,
      },
    ]);
    const byId = new Map(merged.items.map((item) => [item.id, item]));
    expect(merged.source).toBe('saved-docx');
    expect(byId.get('paper')?.status).toBe('match');
    expect(byId.get('body')).toMatchObject({
      status: 'match',
      source: 'saved-docx',
    });
    expect(byId.get('body')?.observed).toContain('取消孤行控制');
    expect(byId.get('body')?.observed).toContain('字符间距');
    expect(byId.get('body')?.observed).not.toContain('docx 不含');
    expect(byId.get('h1')).toMatchObject({
      status: 'match',
      source: 'saved-docx',
    });
    expect(byId.get('doc-title')).toMatchObject({ status: 'match', source: 'saved-docx' });
  });

  it('fails closed when body-char has no docx-capable evidence', () => {
    const base = buildLayoutReport(MM_VALUES);
    const merged = mergeDocxParagraphMetrics(base, [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        alignment: 3,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
      },
    ]);
    const body = merged.items.find((item) => item.id === 'body');
    expect(body).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
      source: 'saved-docx',
    });
    expect(body?.observed).toContain('未标注');
    expect(body?.observed).not.toContain('docx 不含');
  });

  it('reports a mismatch from available saved docx fields', () => {
    const merged = mergeDocxParagraphMetrics(buildLayoutReport(MM_VALUES), [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        alignment: 2,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
      },
    ]);
    const body = merged.items.find((item) => item.id === 'body');
    expect(body).toMatchObject({ status: 'mismatch', source: 'saved-docx' });
    expect(body?.observed).toContain('右对齐');
    expect(body?.observed).toContain('未标注');
    expect(body?.observed).not.toContain('docx 不含');
  });

  it('ignores unmarked saved docx paragraph spacing when an alignment mismatch is present', () => {
    const merged = mergeDocxParagraphMetrics(buildLayoutReport(MM_VALUES), [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        alignment: 2,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
      },
    ]);
    const body = merged.items.find((item) => item.id === 'body');
    expect(body).toMatchObject({ status: 'mismatch', source: 'saved-docx' });
    expect(body?.observed).toContain('对齐：右对齐');
    expect(body?.observed).toContain('段前：未标注');
    expect(body?.observed).toContain('段后：未标注');
  });

  it('keeps saved docx unchecked when a required capable field is unmarked', () => {
    const merged = mergeDocxParagraphMetrics(buildLayoutReport(MM_VALUES), [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
      },
    ]);
    const body = merged.items.find((item) => item.id === 'body');
    expect(body).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
      source: 'saved-docx',
    });
    expect(body?.observed).toContain('对齐：未标注');
    expect(body?.observed).toContain('未标注');
    expect(body?.observed).not.toContain('docx 不含');
  });

  it('keeps a saved docx heading unchecked when alignment is unmarked', () => {
    const merged = mergeDocxParagraphMetrics(buildLayoutReport(MM_VALUES), [
      {
        prefix: '一、标题',
        fontName: '黑体',
        size: 16,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
        spaceBefore: 0,
        spaceAfter: 0,
      },
    ]);
    const heading = merged.items.find((item) => item.id === 'h1');
    expect(heading).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
      source: 'saved-docx',
    });
    expect(heading?.observed).toContain('对齐：未标注');
  });

  it('marks only style cards unchecked when the saved docx channel is unavailable', () => {
    const report = markDocxUnavailable(buildLayoutReport(MM_VALUES), 'timeout');
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('paper')?.status).toBe('match');
    for (const id of ['body', 'h1', 'h2', 'h3', 'h4', 'doc-title']) {
      expect(byId.get(id)?.status, id).toBe('unchecked');
      expect(byId.get(id)?.reason, id).toBe('timeout');
      expect(byId.get(id)?.source, id).toBeUndefined();
    }
  });

  it('keeps partial missing fields unchecked for the non-docx probe path', () => {
    const report = buildLayoutReport(MM_VALUES, [
      {
        prefix: '普通正文',
        fontName: '仿宋_GB2312',
        size: 16,
        alignment: 3,
        firstLineIndent: 2,
        firstLineIndentUnit: 'character',
        lineSpacing: 28,
      },
    ]);
    const body = report.items.find((item) => item.id === 'body');
    expect(body).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
    });
  });

  it('marks a truncated docx sample as incomplete instead of claiming a match', () => {
    const report = mergeDocxParagraphMetrics(
      buildLayoutReport(MM_VALUES),
      [
        {
          prefix: '普通正文',
          fontName: '仿宋_GB2312',
          size: 16,
          alignment: 3,
          firstLineIndent: 2,
          firstLineIndentUnit: 'character',
          lineSpacing: 28,
          spaceBefore: 0,
          spaceAfter: 0,
          spacing: 0,
          scaling: 100,
          widowControl: false,
        },
      ],
      true,
    );
    expect(report.truncated).toBe(true);
    expect(report.items.find((entry) => entry.id === 'body')?.status).toBe('unchecked');
    expect(report.items.find((entry) => entry.id === 'body')?.reason).toBe(
      'truncated',
    );
  });

  it('does not compare a twip first-line value as character units', () => {
    const report = mergeDocxParagraphMetrics(buildLayoutReport(MM_VALUES), [
      {
        prefix: '普通正文',
        firstLineIndent: 480,
        firstLineIndentUnit: 'twip',
      },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.status).toBe('unchecked');
  });
});

describe('buildLayoutReport style items (paragraph probe)', () => {
  const COMPLIANT_BODY: ParagraphMetrics = {
    prefix: '现将有关事项通知如下',
    fontName: '仿宋_GB2312',
    size: 16,
    spacing: 0,
    scaling: 100,
    firstLineIndent: 2,
    lineSpacing: 28,
    alignment: 3,
    spaceBefore: 0,
    spaceAfter: 0,
    widowControl: false,
  };

  it('merges compliant body checks into one 正文 card and leaves headings unchecked', () => {
    const report = buildLayoutReport(MM_VALUES, [COMPLIANT_BODY]);
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('body')?.status).toBe('match');
    // 22行×28字 only lives in the expected text; it never affects status.
    expect(byId.get('body')?.expected).toContain('一般每面22行×28字');
    // No separate body-font/body-para/body-char/body-lines items.
    for (const id of ['body-font', 'body-para', 'body-char', 'body-lines']) {
      expect(report.items.map((item) => item.id)).not.toContain(id);
    }
    for (const id of ['h1', 'h2', 'h3', 'h4', 'doc-title']) {
      expect(byId.get(id)?.status, id).toBe('unchecked');
      expect(byId.get(id)?.reason, id).toBe('not-probed');
    }
  });

  it('marks a mismatched body font as mismatch without leaking paragraph text', () => {
    const report = buildLayoutReport(MM_VALUES, [
      { ...COMPLIANT_BODY, fontName: '宋体' },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.status).toBe('mismatch');
    expect(item?.observed).toContain('宋体');
    // The report must never contain paragraph text or the prefix.
    expect(JSON.stringify(report.items)).not.toContain('现将有关事项');
  });

  it('marks a mixed font set as mismatch with 混合值 in the observed summary', () => {
    const report = buildLayoutReport(MM_VALUES, [
      COMPLIANT_BODY,
      { ...COMPLIANT_BODY, fontName: '宋体' },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.status).toBe('mismatch');
    expect(item?.observed).toContain('混合值');
    expect(JSON.stringify(report.items)).not.toContain('现将有关事项');
  });

  it('accepts a 96dpi pixel size reading as the same point size', () => {
    // 16 pt at 96dpi ≈ 21.3 px; should still match the 16 pt baseline.
    const report = buildLayoutReport(MM_VALUES, [
      { ...COMPLIANT_BODY, size: 21.333 },
    ]);
    expect(report.items.find((entry) => entry.id === 'body')?.status).toBe('match');
  });

  it('evaluates a heading paragraph and leaves body unchecked when only headings exist', () => {
    const h1: ParagraphMetrics = {
      prefix: '一、总体要求',
      fontName: '黑体',
      size: 16,
      spacing: 0,
      scaling: 100,
      firstLineIndent: 2,
      lineSpacing: 28,
      alignment: 0,
      spaceBefore: 0,
      spaceAfter: 0,
      widowControl: false,
    };
    const report = buildLayoutReport(MM_VALUES, [h1]);
    const byId = new Map(report.items.map((item) => [item.id, item]));
    expect(byId.get('h1')?.status).toBe('match');
    // No body paragraphs → body stays unchecked/not-probed.
    expect(byId.get('body')?.status).toBe('unchecked');
    expect(byId.get('body')?.reason).toBe('not-probed');
    expect(byId.get('h2')?.status).toBe('unchecked');
  });

  it('recognizes a centered 2号 小标宋 paragraph as the document title', () => {
    const title: ParagraphMetrics = {
      prefix: '关于深入开展某项工作的通知',
      fontName: '方正小标宋简体',
      size: 22,
      alignment: 1,
    };
    const report = buildLayoutReport(MM_VALUES, [title]);
    const item = report.items.find((entry) => entry.id === 'doc-title');
    expect(item?.status).toBe('match');
    expect(JSON.stringify(report.items)).not.toContain('深入开展');
  });

  it('marks a class present but all fields missing as api-unsupported', () => {
    const bare: ParagraphMetrics = { prefix: '普通正文' };
    const report = buildLayoutReport(MM_VALUES, [bare]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.status).toBe('unchecked');
    expect(item?.reason).toBe('api-unsupported');
    expect(item?.observed).toBeNull();
  });

  it('accepts the optional bounded Selection diagnostic suffix', () => {
    const report = buildLayoutReport(MM_VALUES, [
      {
        prefix: '普通正文',
        probeDiagnostic: 'font:empty;range:0-12;pf:empty,sel=1',
      },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
      observed: 'font:empty;range:0-12;pf:empty,sel=1',
    });
  });

  it('accepts the Application-source diagnostic suffix', () => {
    const report = buildLayoutReport(MM_VALUES, [
      {
        prefix: '普通正文',
        probeDiagnostic:
          'font:empty;range:0-25;pf:empty,sel=1,g=none,x=0,sdk=1,inst=1,hit=jssdk',
      },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.observed).toBe(
      'font:empty;range:0-25;pf:empty,sel=1,g=none,x=0,sdk=1,inst=1,hit=jssdk',
    );
  });

  it('accepts the OOXML resource diagnostic suffix', () => {
    const report = buildLayoutReport(MM_VALUES, [
      {
        prefix: '普通正文',
        probeDiagnostic:
          'font:empty;range:0-12;pf:empty,sel=1,g=none,x=0,sdk=0,inst=0,zip=1',
      },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item?.observed).toBe(
      'font:empty;range:0-12;pf:empty,sel=1,g=none,x=0,sdk=0,inst=0,zip=1',
    );
  });

  it('shows a bounded machine probe code without leaking paragraph text', () => {
    const report = buildLayoutReport(MM_VALUES, [
      {
        prefix: '不得出现在报告中的正文原文',
        probeDiagnostic: 'font:empty;range:0-12;pf:empty',
      },
    ]);
    const item = report.items.find((entry) => entry.id === 'body');
    expect(item).toMatchObject({
      status: 'unchecked',
      reason: 'api-unsupported',
      observed: 'font:empty;range:0-12;pf:empty',
    });
    expect(JSON.stringify(report.items)).not.toContain('不得出现在报告中的正文原文');
  });

  it('never leaks markup or paragraph text into the report JSON', () => {
    const htmlFragment =
      '<span style="font-family:仿宋_GB2312;font-size:16pt">不得泄露的 HTML</span>';
    const report = buildLayoutReport(MM_VALUES, [
      {
        ...COMPLIANT_BODY,
        prefix: '不得泄露的正文原文',
      },
    ]);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(htmlFragment);
    expect(serialized).not.toContain('不得泄露的 HTML');
    expect(serialized).not.toContain('不得泄露的正文原文');
  });
});

describe('段距样式继承的报告呈现（A28）', () => {
  const base = buildLayoutReport(MM_VALUES);
  const h2Paragraph = {
    prefix: '（一）总体要求',
    fontName: '楷体_GB2312',
    size: 16,
    alignment: 0,
    firstLineIndent: 2,
    firstLineIndentUnit: 'character' as const,
    lineSpacing: 28,
    spacing: 0,
    scaling: 100,
    widowControl: false,
    // 继承生效值：解析侧把样式段距回填为有效值并标注来源
    spaceBefore: 13,
    spaceAfter: 13,
    spaceBeforeLines: 0.5,
    spaceAfterLines: 0.5,
    spaceBeforeSource: '样式(标题 2):0.5行',
    spaceAfterSource: '样式(标题 2):0.5行',
  };

  it('继承段距按有效值判 mismatch，观察值带来源标注', () => {
    const merged = mergeDocxParagraphMetrics(base, [h2Paragraph]);
    const h2 = merged.items.find((item) => item.id === 'h2');
    expect(h2).toMatchObject({ status: 'mismatch' });
    expect(h2?.observed).toContain('段前：13.0磅');
    expect(h2?.observed).toContain('段距来源:样式(标题 2):0.5行');
  });

  it('继承值为 0 时按 match 呈现（无来源标注需求时不附加后缀）', () => {
    const merged = mergeDocxParagraphMetrics(base, [
      {
        prefix: h2Paragraph.prefix,
        fontName: h2Paragraph.fontName,
        size: h2Paragraph.size,
        alignment: h2Paragraph.alignment,
        firstLineIndent: h2Paragraph.firstLineIndent,
        firstLineIndentUnit: h2Paragraph.firstLineIndentUnit,
        lineSpacing: h2Paragraph.lineSpacing,
        spacing: h2Paragraph.spacing,
        scaling: h2Paragraph.scaling,
        widowControl: h2Paragraph.widowControl,
        spaceBefore: 0,
        spaceAfter: 0,
      },
    ]);
    const h2 = merged.items.find((item) => item.id === 'h2');
    expect(h2).toMatchObject({ status: 'match' });
    expect(h2?.observed).not.toContain('段距来源');
  });
});
