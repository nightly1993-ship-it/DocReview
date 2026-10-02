/**
 * M7 versioned GB/T 9704-2012 layout template (data only).
 *
 * The style baselines below are the values the user confirmed for this
 * project (仿宋_GB2312 / 楷体_GB2312 / 黑体 / 方正小标宋简体, 28 pt line
 * spacing, justify alignment, 2-character first-line indent, zero spacing,
 * 100% scaling, widow control off, 公文标题 2 号居中). 红头/页码/版记 are
 * intentionally not probed. They are read-only comparison targets; nothing
 * here writes to WPS and nothing comes from a model.
 *
 * The numeric baselines come from GB/T 9704-2012 §5.1 (A4 paper 210×297 mm)
 * and §5.2.1 (top white edge 37 mm ±1 mm, binding white edge 28 mm ±1 mm,
 * type area 156×225 mm). The bottom/right white edges are derived from the
 * type area: 297−37−225 = 35 mm, 210−28−156 = 26 mm. Tolerances are ±1 mm.
 *
 * Only the published numeric baselines are stored here; the standard's prose
 * is not transcribed. Items we do not probe in this slice are listed with a
 * fixed `not-probed` reason so the report never fabricates a value.
 */

export interface LayoutTemplateMeasured {
  id: string;
  label: string;
  expectedMm: number;
  toleranceMm: number;
  /** Key in the PageSetup probe result this item maps to. */
  valuesKey:
    | 'pageWidth'
    | 'pageHeight'
    | 'topMargin'
    | 'bottomMargin'
    | 'leftMargin'
    | 'rightMargin';
}

export interface LayoutTemplateNotProbed {
  id: string;
  label: string;
  expectedText: string;
}

export interface LayoutStyleCheck {
  /** Key on ParagraphMetrics to read. */
  field:
    | 'fontName'
    | 'size'
    | 'spacing'
    | 'scaling'
    | 'firstLineIndent'
    | 'lineSpacing'
    | 'alignment'
    | 'spaceBefore'
    | 'spaceAfter'
    | 'widowControl';
  /** Human label, e.g. "字体". */
  label: string;
  /** Expected literal: substring for fontName, number otherwise. */
  expected: string | number | boolean;
  /** Number tolerance (default 0.6). Ignored for fontName/widowControl. */
  tolerance?: number;
  /** Display unit appended to a numeric observed value (e.g. "磅"). */
  unit?: string;
  /** When set, also accepts the 96dpi pixel equivalent of the expected pt. */
  normalize?: 'size' | 'line-spacing';
}

export interface LayoutTemplateStyle {
  /** Matches a notProbed id it replaces when paragraphs are available. */
  id: string;
  kind: 'h1' | 'h2' | 'h3' | 'h4' | 'title' | 'body';
  checks: readonly LayoutStyleCheck[];
}

function ptCheck(
  field: LayoutStyleCheck['field'],
  label: string,
  expected: number,
  unit?: string,
  normalize?: 'size' | 'line-spacing',
): LayoutStyleCheck {
  return { field, label, expected, tolerance: 0.6, unit, normalize };
}

/** Shared heading rules (字体 varies by level). */
function headingChecks(font: string): readonly LayoutStyleCheck[] {
  return [
    { field: 'fontName', label: '字体', expected: font },
    ptCheck('size', '字号', 16, '磅', 'size'),
    ptCheck('alignment', '对齐', 0),
    ptCheck('firstLineIndent', '首行缩进', 2, '字符'),
    ptCheck('spaceBefore', '段前', 0, '磅'),
    ptCheck('spaceAfter', '段后', 0, '磅'),
    ptCheck('lineSpacing', '行距', 28, '磅', 'line-spacing'),
    ptCheck('spacing', '字符间距', 0),
    ptCheck('scaling', '缩放', 100, '%'),
    { field: 'widowControl', label: '孤行控制', expected: false },
  ];
}

/** Confirmed style targets, keyed by the notProbed id they can replace. */
export const GBT_9704_2012_STYLES: readonly LayoutTemplateStyle[] = [
  {
    id: 'body-font',
    kind: 'body',
    checks: [
      { field: 'fontName', label: '字体', expected: '仿宋_GB2312' },
      ptCheck('size', '字号', 16, '磅', 'size'),
    ],
  },
  {
    id: 'body-para',
    kind: 'body',
    checks: [
      ptCheck('firstLineIndent', '首行缩进', 2, '字符'),
      ptCheck('alignment', '对齐', 3),
      ptCheck('spaceBefore', '段前', 0, '磅'),
      ptCheck('spaceAfter', '段后', 0, '磅'),
      ptCheck('lineSpacing', '行距', 28, '磅', 'line-spacing'),
      { field: 'widowControl', label: '孤行控制', expected: false },
    ],
  },
  {
    id: 'body-char',
    kind: 'body',
    checks: [ptCheck('spacing', '字符间距', 0), ptCheck('scaling', '缩放', 100, '%')],
  },
  { id: 'h1', kind: 'h1', checks: headingChecks('黑体') },
  { id: 'h2', kind: 'h2', checks: headingChecks('楷体_GB2312') },
  { id: 'h3', kind: 'h3', checks: headingChecks('仿宋_GB2312') },
  { id: 'h4', kind: 'h4', checks: headingChecks('仿宋_GB2312') },
  {
    id: 'doc-title',
    kind: 'title',
    checks: [
      { field: 'fontName', label: '字体', expected: '方正小标宋简体' },
      ptCheck('size', '字号', 22, '磅', 'size'),
      ptCheck('alignment', '对齐', 1),
    ],
  },
];

export const GBT_9704_2012_TEMPLATE = {
  version: 'GBT-9704-2012',
  /** Shared tolerance used for every measured item. */
  toleranceMm: 1,
  measured: [
    {
      id: 'paper-width',
      label: 'A4 纸宽',
      expectedMm: 210,
      toleranceMm: 1,
      valuesKey: 'pageWidth',
    },
    {
      id: 'paper-height',
      label: 'A4 纸高',
      expectedMm: 297,
      toleranceMm: 1,
      valuesKey: 'pageHeight',
    },
    {
      id: 'top-margin',
      label: '天头（上白边）',
      expectedMm: 37,
      toleranceMm: 1,
      valuesKey: 'topMargin',
    },
    {
      id: 'bottom-margin',
      label: '下白边',
      expectedMm: 35,
      toleranceMm: 1,
      valuesKey: 'bottomMargin',
    },
    {
      id: 'left-margin',
      label: '订口（左白边）',
      expectedMm: 28,
      toleranceMm: 1,
      valuesKey: 'leftMargin',
    },
    {
      id: 'right-margin',
      label: '右白边',
      expectedMm: 26,
      toleranceMm: 1,
      valuesKey: 'rightMargin',
    },
  ] satisfies readonly LayoutTemplateMeasured[],
  notProbed: [
    {
      id: 'body-font',
      label: '正文 字体与字号',
      expectedText: '仿宋_GB2312，3号（16磅）',
    },
    {
      id: 'body-para',
      label: '正文 段落',
      expectedText: '首行左空2字，两端对齐，段前段后0磅，行距固定28磅，取消孤行控制',
    },
    {
      id: 'body-char',
      label: '正文 字符',
      expectedText: '标准间距，缩放100%',
    },
    {
      id: 'body-lines',
      label: '正文 行数与字数',
      expectedText: '一般每面22行×28字',
    },
    {
      id: 'h1',
      label: '第一层标题（一、）',
      expectedText: '黑体，3号（16磅），左空2字，左对齐，段前段后0磅，行距固定28磅，标准间距，缩放100%，取消孤行控制',
    },
    {
      id: 'h2',
      label: '第二层标题（（一））',
      expectedText: '楷体_GB2312，3号（16磅），左空2字，左对齐，段前段后0磅，行距固定28磅，标准间距，缩放100%，取消孤行控制',
    },
    {
      id: 'h3',
      label: '第三层标题（1.）',
      expectedText: '仿宋_GB2312，3号（16磅），左空2字，左对齐，段前段后0磅，行距固定28磅，标准间距，缩放100%，取消孤行控制',
    },
    {
      id: 'h4',
      label: '第四层标题（（1））',
      expectedText: '仿宋_GB2312，3号（16磅），左空2字，左对齐，段前段后0磅，行距固定28磅，标准间距，缩放100%，取消孤行控制',
    },
    {
      id: 'doc-title',
      label: '公文标题',
      expectedText: '方正小标宋简体，2号（22磅），居中',
    },
  ] satisfies readonly LayoutTemplateNotProbed[],
} as const;
