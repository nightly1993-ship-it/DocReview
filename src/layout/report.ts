/**
 * M7 read-only layout report builder. Turns a PageSetup probe result (and,
 * when the one-shot could read them, paragraph metrics) into a versioned
 * report against the GB/T 9704-2012 template. It never fabricates a value:
 * unknown units, missing fields, and not-probed items are all `unchecked`
 * with a reason. Paragraphs are classified with local ordinal rules and their
 * raw values are compared against the confirmed style baselines; saved-file findings contain no paragraph text; live findings may carry bounded
 * local-only locators (never diagnostics, model requests or storage). Pure and testable without a browser or WPS.
 */

import { classifyParagraph, documentRoles } from './classify';
import { isWithinTolerance } from './compare';
import {
  GBT_9704_2012_STYLES,
  GBT_9704_2012_TEMPLATE,
  type LayoutStyleCheck,
  type LayoutTemplateMeasured,
  type LayoutTemplateStyle,
} from './gbt-9704-2012';
import { detectPageUnit, toMillimetres, type PageUnit } from './units';
import type { LayoutValues, ParagraphKind, ParagraphMetrics } from './values';

export type LayoutFindingStatus = 'match' | 'mismatch' | 'unchecked';

export type LayoutFindingReason =
  | 'not-probed'
  | 'unit-unknown'
  | 'api-unsupported'
  | 'not-number'
  | 'fileid-not-found'
  | 'not-docx'
  | 'timeout'
  | 'too-large'
  | 'network'
  | 'archive-invalid'
  | 'unsupported-compression'
  | 'decompression-failed'
  | 'document-missing'
  | 'xml-too-large'
  | 'xml-invalid'
  | 'truncated'
  | `http-${number}`;

export type LayoutFindingSource = 'saved-docx' | 'live-editor';

export interface LayoutParagraphFinding {
  paragraph: number;
  observed: string;
  expected: string;
  status: LayoutFindingStatus;
  /** Bounded local-only locator; excluded from copied diagnostics and storage. */
  anchor?: string;
}

export interface LayoutFinding {
  details?: readonly LayoutParagraphFinding[];
  id: string;
  label: string;
  /** Human display of the template baseline, e.g. "210 mm". */
  expected: string;
  /** Human display of the observed value; may be a bounded machine code when unchecked. */
  observed: string | null;
  status: LayoutFindingStatus;
  reason?: LayoutFindingReason;
  source?: LayoutFindingSource;
}

export interface LayoutReport {
  templateVersion: string;
  unit: PageUnit;
  items: readonly LayoutFinding[];
  source?: LayoutFindingSource;
  truncated?: boolean;
}

function formatMm(value: number): string {
  return `${value.toFixed(1)} mm`;
}

/** Raw observed value shown when the unit cannot be judged (bounded number only). */
function formatRaw(value: number): string {
  return `原始读数 ${value}`;
}

const PX_PER_PT = 96 / 72;

function matchesNumber(
  observed: number,
  check: LayoutStyleCheck,
  source?: LayoutFindingSource,
): boolean {
  const expected = check.expected as number;
  const tolerance = check.tolerance ?? 0.6;
  if (Math.abs(observed - expected) <= tolerance) return true;
  if (source !== 'saved-docx' && (check.normalize === 'size' || check.normalize === 'line-spacing')) {
    // A 96dpi pixel reading for the same point size: expectedPt * 96/72.
    const pixel = expected * PX_PER_PT;
    if (Math.abs(observed - pixel) <= tolerance) return true;
  }
  return false;
}

function matchesCheck(observed: unknown, check: LayoutStyleCheck, source?: LayoutFindingSource): boolean {
  if (check.field === 'fontName') {
    return typeof observed === 'string' && observed.includes(String(check.expected));
  }
  if (check.field === 'widowControl') {
    const off = check.expected === false || check.expected === 0;
    const observedOff =
      observed === false || observed === 0;
    return off === observedOff;
  }
  return (
    typeof observed === 'number' &&
    Number.isFinite(observed) &&
    matchesNumber(observed, check, source)
  );
}

interface EvaluatedCheck {
  check: LayoutStyleCheck;
  /** Distinct observed raw values across the group (bounded set). */
  distinct: readonly (string | number | boolean)[];
  mixed: boolean;
  missing: number;
  match: boolean;
}

function evaluateChecks(
  style: LayoutTemplateStyle,
  paragraphs: readonly ParagraphMetrics[],
  source?: LayoutFindingSource,
): readonly EvaluatedCheck[] {
  return style.checks.map((check) => {
    const values = paragraphs
      .map((p) => {
        if (
          check.field === 'firstLineIndent' &&
          p.firstLineIndentUnit === 'twip'
        ) {
          // OOXML twips cannot be compared with the template's character
          // unit without a reliable font metric, so leave this check unknown.
          return undefined;
        }
        return p[check.field];
      })
      .filter((value) => value !== undefined);
    const missing = paragraphs.length - values.length;
    const mixedRun = paragraphs.some(p => p.mixedFields?.some(field => field === check.field));
    if (values.length === 0) {
      return { check, distinct: [], mixed: mixedRun, missing, match: false };
    }
    const key = (value: unknown): string =>
      typeof value === 'number' ? value.toFixed(3) : String(value);
    const distinct: (string | number | boolean)[] = [];
    for (const value of values) {
      const k = key(value);
      if (!distinct.some((existing) => key(existing) === k)) {
        // Preserve numbers and booleans as their real types so numeric and
        // boolean comparisons (e.g. WidowControl=false) work, not as strings.
        distinct.push(
          typeof value === 'number' || typeof value === 'boolean'
            ? value
            : String(value),
        );
      }
    }
    const mixed = mixedRun || distinct.length > 1;
    const match = !mixed && matchesCheck(distinct[0], check, source);
    return { check, distinct, mixed, missing, match };
  });
}

function formatValue(
  check: LayoutStyleCheck,
  value: string | number | boolean,
): string {
  if (check.field === 'fontName') return String(value);
  if (check.field === 'alignment') {
    const labels: Record<number, string> = {
      0: '左对齐',
      1: '居中',
      2: '右对齐',
      3: '两端对齐',
    };
    return labels[Number(value)] ?? `对齐${String(value)}`;
  }
  if (check.field === 'widowControl') {
    return value === false || value === 0 ? '取消孤行控制' : '开启孤行控制';
  }
  const unit = check.unit ?? '';
  return `${Number(value).toFixed(1)}${unit}`;
}

const DOCX_CAPABLE_FIELDS = new Set<LayoutStyleCheck['field']>([
  'fontName',
  'size',
  'alignment',
  'lineSpacing',
  'firstLineIndent',
  'spaceBefore',
  'spaceAfter',
  'spacing',
  'scaling',
  'widowControl',
]);

function summarizeObserved(
  evaluated: readonly EvaluatedCheck[],
  source?: LayoutFindingSource,
): string {
  const parts = evaluated.map((entry) => {
    if (
      source === 'saved-docx' &&
      !DOCX_CAPABLE_FIELDS.has(entry.check.field)
    ) {
      return `${entry.check.label}：docx 不含`;
    }
    if (entry.mixed) return `${entry.check.label}：混合值`;
    if (entry.distinct.length === 0) {
      return source === 'saved-docx'
        ? `${entry.check.label}：未标注`
        : null;
    }
    return `${entry.check.label}：${formatValue(entry.check, entry.distinct[0]!)}${entry.missing > 0 ? `（${entry.missing}段未读取）` : ''}`;
  });
  const nonEmpty = parts.filter((part): part is string => part !== null);
  if (nonEmpty.length === 0) return '';
  // Bounded for the message protocol (<=128 chars, CR/LF-free).
  return nonEmpty.join('，').slice(0, 120);
}

/** Returns only a bounded machine probe code, never paragraph text. */
function summarizeProbeDiagnostic(
  paragraphs: readonly ParagraphMetrics[],
): string | null {
  for (const paragraph of paragraphs) {
    const diagnostic = paragraph.probeDiagnostic;
    if (
      typeof diagnostic === 'string' &&
      diagnostic.length > 0 &&
      diagnostic.length <= 120 &&
      /^font:(?:ok|empty);range:(?:none|\d+-\d+);pf:(?:ok|empty)(?:,sel=(?:0|1|ok))?(?:,g=(?:wps|win|both|none))?(?:,x=(?:0|h|o|b))?(?:,sdk=(?:0|1),inst=(?:0|1)(?:,hit=[A-Za-z0-9_]{1,16})?)?(?:,zip=(?:0|1))?$/u.test(
        diagnostic,
      )
    ) {
      return diagnostic;
    }
  }
  return null;
}

/** docx 检测路径可选携带的段距来源标注（解析侧填充，报告侧只读）。 */
export type SpacingOriginParagraph = ParagraphMetrics & {
  spaceBeforeLines?: number;
  spaceAfterLines?: number;
  spaceBeforeSource?: string;
  spaceAfterSource?: string;
};

/** Bounded 段距来源摘要：至多两个不同来源，如「段距来源:样式(标题 2):0.5行」。 */
function summarizeSpacingOrigins(
  paragraphs: readonly SpacingOriginParagraph[],
): string | null {
  const origins: string[] = [];
  for (const paragraph of paragraphs) {
    for (const source of [paragraph.spaceBeforeSource, paragraph.spaceAfterSource]) {
      if (typeof source !== 'string' || source.length === 0) continue;
      if (!origins.includes(source)) origins.push(source);
      if (origins.length >= 2) break;
    }
    if (origins.length >= 2) break;
  }
  if (origins.length === 0) return null;
  return `段距来源:${origins.join('/')}`.slice(0, 40);
}

function buildStyleFinding(
  style: LayoutTemplateStyle,
  paragraphs: readonly ParagraphMetrics[],
  expectedText: string,
  source?: LayoutFindingSource,
): LayoutFinding {
  const label = styleLabel(style.id);
  const base = {
    id: style.id,
    label,
    expected: expectedText,
  };
  if (paragraphs.length === 0) {
    return {
      ...base,
      observed: null,
      status: 'unchecked',
      reason: 'not-probed',
      ...(source === undefined ? {} : { source }),
    };
  }
  const evaluated = evaluateChecks(style, paragraphs, source);
  const spacingOrigins = summarizeSpacingOrigins(
    paragraphs as readonly SpacingOriginParagraph[],
  );
  const statusChecks =
    source === 'saved-docx'
      ? evaluated.filter((entry) => DOCX_CAPABLE_FIELDS.has(entry.check.field))
      : evaluated;
  const present = statusChecks.filter((entry) => entry.distinct.length > 0 || entry.mixed);
  const observed = summarizeObserved(evaluated, source);
  if (present.length === 0) {
    return {
      ...base,
      observed:
        spacingOrigins === null
          ? observed.length > 0
            ? observed
            : summarizeProbeDiagnostic(paragraphs)
          : `${observed.length > 0 ? observed : '段前/段后：'}，${spacingOrigins}`.slice(0, 128),
      status: 'unchecked',
      reason: 'api-unsupported',
      ...(source === undefined ? {} : { source }),
    };
  }
  // A saved docx may inherit omitted values from styles/defaults, but this
  // parser has not resolved that inheritance. Missing required evidence must
  // therefore fail closed instead of turning the fields that happened to be
  // present into an overall match.
  const missing = evaluated.some(
    (entry) =>
      entry.missing > 0 || entry.distinct.length === 0 ||
      (source === 'saved-docx' && !DOCX_CAPABLE_FIELDS.has(entry.check.field)),
  );
  const allMatch = present.every((entry) => entry.match);
  const status: LayoutFindingStatus = !allMatch
    ? 'mismatch'
    : missing
      ? 'unchecked'
      : 'match';
  return {
    ...base,
    observed:
      spacingOrigins === null
        ? observed.length > 0
          ? observed
          : null
        : `${observed.length > 0 ? `${observed}，` : ''}${spacingOrigins}`.slice(0, 128),
    status,
    ...(status === 'unchecked' ? { reason: 'api-unsupported' as const } : {}),
    ...(source === undefined ? {} : { source }),
  };
}

// ---------------------------------------------------------------------------
// Merged cards: the report shows 纸张 / 页面设置 / 正文 and one card per
// heading level. The split measured/style ids are computed internally but
// never emitted as separate items.
// ---------------------------------------------------------------------------

function stripMmLabel(value: string): string {
  return value.endsWith(' mm') ? value.slice(0, -3) : value;
}

function mergeStatus(findings: readonly LayoutFinding[]): LayoutFindingStatus {
  if (findings.some((finding) => finding.status === 'mismatch')) return 'mismatch';
  if (findings.every((finding) => finding.status === 'match')) return 'match';
  return 'unchecked';
}

/** Representative reason for an unchecked merged card, preferring hard failures. */
function mergeReason(
  findings: readonly LayoutFinding[],
): LayoutFindingReason | undefined {
  const reasons = findings
    .map((finding) => finding.reason)
    .filter((reason): reason is LayoutFindingReason => reason !== undefined);
  if (reasons.includes('api-unsupported')) return 'api-unsupported';
  if (reasons.includes('unit-unknown')) return 'unit-unknown';
  return reasons[0];
}

/** 纸张 card: A4 width × height merged into one measured card. */
function buildPaperCard(
  measuredById: ReadonlyMap<string, LayoutFinding>,
  unit: PageUnit,
): LayoutFinding {
  const width = measuredById.get('paper-width');
  const height = measuredById.get('paper-height');
  const subs = [width, height].filter((item): item is LayoutFinding => item !== undefined);
  const card: LayoutFinding = {
    id: 'paper',
    label: '纸张',
    expected: 'A4 210 × 297 mm',
    observed: null,
    status: 'unchecked',
  };
  if (subs.length === 0) return card;
  card.status = mergeStatus(subs);
  const reason = mergeReason(subs);
  if (card.status !== 'match' && reason !== undefined) card.reason = reason;
  const widthObserved = width?.observed ?? null;
  const heightObserved = height?.observed ?? null;
  if (widthObserved !== null && heightObserved !== null) {
    card.observed =
      unit === 'unknown'
        ? `${widthObserved} × ${heightObserved}`
        : `${stripMmLabel(widthObserved)} × ${stripMmLabel(heightObserved)} mm`;
  }
  return card;
}

function withSource(
  card: LayoutFinding,
  source: LayoutFindingSource | undefined,
): LayoutFinding {
  if (source === undefined) return card;
  return { ...card, source };
}

function buildMeasuredCards(
  values: LayoutValues,
  source?: LayoutFindingSource,
): { unit: PageUnit; paper: LayoutFinding; page: LayoutFinding } {
  const unit = detectPageUnit(values.pageWidth);
  const groupUnavailable =
    values.pageWidth === undefined || !Number.isFinite(values.pageWidth);
  const measuredById = new Map<string, LayoutFinding>();
  for (const measured of GBT_9704_2012_TEMPLATE.measured) {
    measuredById.set(
      measured.id,
      buildMeasuredFinding(measured, values, unit, groupUnavailable),
    );
  }
  return {
    unit,
    paper: withSource(buildPaperCard(measuredById, unit), source),
    page: withSource(buildPageCard(measuredById), source),
  };
}

const PAGE_SHORT_LABELS: Readonly<Record<string, string>> = {
  'top-margin': '天头',
  'left-margin': '订口',
  'bottom-margin': '下白边',
  'right-margin': '右白边',
};

/** 页面设置 card: the four white edges merged into one measured card. */
function buildPageCard(
  measuredById: ReadonlyMap<string, LayoutFinding>,
): LayoutFinding {
  const ids = ['top-margin', 'left-margin', 'bottom-margin', 'right-margin'];
  const subs = ids
    .map((id) => measuredById.get(id))
    .filter((item): item is LayoutFinding => item !== undefined);
  const card: LayoutFinding = {
    id: 'page',
    label: '页面设置',
    expected: '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
    observed: null,
    status: 'unchecked',
  };
  if (subs.length === 0) return card;
  card.status = mergeStatus(subs);
  const reason = mergeReason(subs);
  if (card.status !== 'match' && reason !== undefined) card.reason = reason;
  const parts = subs
    .filter((item) => item.observed !== null)
    .map((item) => `${PAGE_SHORT_LABELS[item.id] ?? item.id} ${item.observed}`);
  if (parts.length > 0) card.observed = parts.join('，').slice(0, 120);
  return card;
}

/** 正文 card: body font/paragraph/character merged; 行数与字数 only in expected. */
function buildBodyCard(
  styleFindings: ReadonlyMap<string, LayoutFinding>,
): LayoutFinding {
  const ids = ['body-font', 'body-para', 'body-char'];
  const subs = ids
    .map((id) => styleFindings.get(id))
    .filter((item): item is LayoutFinding => item !== undefined);
  const expectedParts = [...ids, 'body-lines']
    .map(
      (id) =>
        GBT_9704_2012_TEMPLATE.notProbed.find((item) => item.id === id)?.expectedText,
    )
    .filter((text): text is string => text !== undefined);
  const source = subs.some((item) => item.source === 'saved-docx')
    ? 'saved-docx'
    : undefined;
  const card: LayoutFinding = {
    id: 'body',
    label: '正文',
    expected: expectedParts.join('；'),
    observed: null,
    status: 'unchecked',
    ...(source === undefined ? {} : { source }),
  };
  if (subs.length === 0) {
    card.reason = 'not-probed';
    return card;
  }
  card.status = mergeStatus(subs);
  const reason = mergeReason(subs);
  if (card.status !== 'match' && reason !== undefined) card.reason = reason;
  const observedParts = subs
    .filter((item) => item.observed !== null && item.observed !== undefined)
    .map((item) => item.observed as string)
    .filter((observed, index, all) => all.indexOf(observed) === index);
  if (observedParts.length > 0) card.observed = observedParts.join('；').slice(0, 120);
  return card;
}

function buildMeasuredFinding(
  measured: LayoutTemplateMeasured,
  values: LayoutValues,
  unit: PageUnit,
  groupUnavailable: boolean,
): LayoutFinding {
  const expected = formatMm(measured.expectedMm);
  const raw = values[measured.valuesKey];
  if (groupUnavailable || raw === undefined || !Number.isFinite(raw)) {
    return {
      id: measured.id,
      label: measured.label,
      expected,
      observed: null,
      status: 'unchecked',
      reason: 'api-unsupported',
    };
  }
  if (unit === 'unknown') {
    return {
      id: measured.id,
      label: measured.label,
      expected,
      observed: formatRaw(raw),
      status: 'unchecked',
      reason: 'unit-unknown',
    };
  }
  const observedMm = toMillimetres(raw, unit);
  return {
    id: measured.id,
    label: measured.label,
    expected,
    observed: formatMm(observedMm),
    status: isWithinTolerance(
      observedMm,
      measured.expectedMm,
      measured.toleranceMm,
    )
      ? 'match'
      : 'mismatch',
  };
}

const STYLE_IDS = [
  'body',
  'body-font',
  'body-para',
  'body-char',
  'h1',
  'h2',
  'h3',
  'h4',
  'doc-title',
] as const;

const STYLE_LABELS: Readonly<Record<string, string>> = {
  'body-font': '正文 字体与字号',
  'body-para': '正文 段落',
  'body-char': '正文 字符',
  h1: '第一层标题（一、）',
  h2: '第二层标题（（一））',
  h3: '第三层标题（1.）',
  h4: '第四层标题（（1））',
  'doc-title': '公文标题',
};

function styleLabel(id: string): string {
  return STYLE_LABELS[id] ?? id;
}

function buildStyleFindings(
  paragraphs: readonly (ParagraphMetrics & { inTable?: boolean })[],
  source?: LayoutFindingSource,
): Map<string, LayoutFinding> {
  const styleById = new Map(
    GBT_9704_2012_STYLES.map((style) => [style.id, style]),
  );
  const grouped = new Map<ParagraphKind, ParagraphMetrics[]>();
  const kinds = paragraphs.map((paragraph) =>
    paragraph.prefix.trim().length === 0 ||
    // 表格单元格段落不参与公文样式卡统计（表格格式由用户自行维护）。
    paragraph.inTable === true ||
    paragraph.numberingKind === 'unknown'
      ? undefined
      : classifyParagraph(
        paragraph.prefix,
        paragraph.alignment,
        paragraph.size,
        paragraph.fontName,
        paragraph.numberingKind,
      ));
  // 标题续行计入公文标题；主送、成文日期、署名、附注各有版式，不计入正文卡。
  const roles = documentRoles(paragraphs, kinds);
  for (const [index, paragraph] of paragraphs.entries()) {
    const base = kinds[index];
    if (base === undefined) continue;
    const role = roles.get(index);
    if (role !== undefined && role !== 'title') continue;
    const kind: ParagraphKind = role === 'title' ? 'title' : base;
    const bucket = grouped.get(kind);
    if (bucket === undefined) grouped.set(kind, [paragraph]);
    else bucket.push(paragraph);
  }

  const findings = new Map<string, LayoutFinding>();
  for (const notProbed of GBT_9704_2012_TEMPLATE.notProbed) {
    const style = styleById.get(notProbed.id);
    if (style === undefined) continue;
    findings.set(
      style.id,
      buildStyleFinding(
        style,
        grouped.get(style.kind) ?? [],
        notProbed.expectedText,
        source,
      ),
    );
  }
  return findings;
}

/** Replaces style cards, and paper/page when the saved docx has sectPr. */
export function mergeDocxParagraphMetrics(
  report: LayoutReport,
  paragraphs: readonly (ParagraphMetrics & { inTable?: boolean })[],
  truncated = false,
  page?: LayoutValues,
): LayoutReport {
  const styleFindings = buildStyleFindings(paragraphs, 'saved-docx');
  const unknownNumbering = paragraphs.filter(p => !p.inTable && p.numberingKind === 'unknown').length;
  if (unknownNumbering > 0) {
    for (const [id, finding] of styleFindings) {
      styleFindings.set(id, { ...finding, status: 'unchecked', reason: 'api-unsupported',
        observed: `有 ${String(unknownNumbering)} 段自动编号无法确认层级，请手动核对。` });
    }
  }
  if (truncated) {
    for (const [id, finding] of styleFindings) {
      if (finding.status !== 'match') continue;
      styleFindings.set(id, {
        ...finding,
        status: 'unchecked',
        reason: 'truncated',
      });
    }
  }
  const measured =
    page?.pageWidth !== undefined && Number.isFinite(page.pageWidth)
      ? buildMeasuredCards(page, 'saved-docx')
      : undefined;
  return {
    ...report,
    source: 'saved-docx',
    ...(measured === undefined ? {} : { unit: measured.unit }),
    ...(truncated ? { truncated: true } : {}),
    items: report.items.map((item) => {
      if (item.id === 'paper' && measured !== undefined) return measured.paper;
      if (item.id === 'page' && measured !== undefined) return measured.page;
      if (item.id === 'body') return buildBodyCard(styleFindings);
      return styleFindings.get(item.id) ?? item;
    }),
  };
}

/** Applies a whole parsed saved docx: paragraph metrics and, when present, its last-section page setup. */
export function mergeSavedDocx(
  report: LayoutReport,
  docx: { paragraphs: readonly (ParagraphMetrics & { inTable?: boolean })[]; truncated: boolean; page?: LayoutValues },
): LayoutReport {
  return mergeDocxParagraphMetrics(report, docx.paragraphs, docx.truncated, docx.page);
}

/** Marks all docx-backed style cards unchecked without exposing a file id. */
export function markDocxUnavailable(
  report: LayoutReport,
  reason: LayoutFindingReason,
): LayoutReport {
  return {
    ...report,
    items: report.items.map((item) =>
      STYLE_IDS.includes(item.id as (typeof STYLE_IDS)[number])
        ? {
            ...item,
            observed: null,
            status: 'unchecked',
            reason,
            ...(item.source === undefined ? {} : { source: undefined }),
          }
        : item,
    ),
  };
}

/** Builds the read-only report from a PageSetup probe result. */
export function buildLayoutReport(
  values: LayoutValues,
  paragraphs?: readonly ParagraphMetrics[],
): LayoutReport {
  // When PageWidth is absent we cannot identify the unit context at all, so
  // the whole measured group is "WPS 未提供该属性" instead of unit-unknown.
  const measured = buildMeasuredCards(values);
  const styleFindings = buildStyleFindings(paragraphs ?? []);

  const items: LayoutFinding[] = [
    measured.paper,
    measured.page,
    buildBodyCard(styleFindings),
  ];
  for (const id of ['h1', 'h2', 'h3', 'h4', 'doc-title']) {
    const finding = styleFindings.get(id);
    if (finding !== undefined) items.push(finding);
  }

  return {
    templateVersion: GBT_9704_2012_TEMPLATE.version,
    unit: measured.unit,
    items,
  };
}
