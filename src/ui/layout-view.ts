/**
 * Presentation-only view of a layout report. The report may hold two result
 * sets for the same checks: live findings read from the current editor and
 * cards built from the OA saved docx. Users act on the current content, so the
 * live set is primary whenever it is available; the saved set is shown only
 * when it is the only source, or briefly when its conclusion differs.
 *
 * Nothing here changes a status or a rule: it groups existing findings,
 * rewrites labels into plain language and moves technical statistics out of
 * the visible list (see `layoutDiagnostics`). Anchors stay local to the page.
 */

import type {
  LayoutFinding,
  LayoutFindingReason,
  LayoutFindingStatus,
  LayoutReport,
} from '../layout/report';

export interface LayoutViewRow {
  paragraph: number;
  status: Exclude<LayoutFindingStatus, 'match'>;
  observed: string;
  expected: string;
  /** Local-only locator for the 定位 button; never copied into diagnostics. */
  anchor?: string;
}

export interface LayoutViewItem {
  key: string;
  label: string;
  status: LayoutFindingStatus;
  /** One short line: what is wrong, or why it cannot be confirmed. */
  problem: string | null;
  current: string | null;
  expected: string | null;
  rows: readonly LayoutViewRow[];
}

export interface LayoutView {
  source: 'live' | 'saved';
  summary: string;
  nextStep: string | null;
  problems: readonly LayoutViewItem[];
  uncertain: readonly LayoutViewItem[];
  passed: readonly LayoutViewItem[];
  /** Labels of checks that do not apply to this document (no such paragraphs). */
  notApplicable: readonly string[];
  sourceNote: string;
  /** Present only when the saved version leads to a different conclusion. */
  savedComparison: { note: string; items: readonly LayoutViewItem[] } | null;
}

interface LiveField {
  label: string;
  expected: string;
}

const LIVE_FIELDS: Readonly<Record<string, LiveField>> = {
  'live-font': { label: '字体', expected: '公文标题方正小标宋简体，一级标题黑体，二级标题楷体_GB2312，其余仿宋_GB2312' },
  'live-size': { label: '字号', expected: '公文标题22磅（二号），其余16磅（三号）' },
  'live-spacing': { label: '字符间距', expected: '标准（0磅）' },
  'live-scaling': { label: '字符缩放', expected: '100%' },
  'live-indent': { label: '缩进', expected: '公文标题、主送机关不缩进；成文日期右空4字，发文机关署名以成文日期为准居中；联系人和正文首行缩进2字' },
  'live-alignment': { label: '对齐方式', expected: '公文标题居中，成文日期和发文机关署名右对齐，正文两端对齐，其余左对齐' },
  'live-line': { label: '行距', expected: '固定值28磅' },
  'live-before': { label: '段前间距', expected: '0，不使用“自动”' },
  'live-after': { label: '段后间距', expected: '0，不使用“自动”' },
  'live-widow': { label: '孤行控制', expected: '关闭' },
};

const SAVED_STYLE_LABELS: Readonly<Record<string, string>> = {
  'doc-title': '公文标题',
  h1: '一级标题（一、）',
  h2: '二级标题（（一））',
  h3: '三级标题（1.）',
  h4: '四级标题（（1））',
  body: '正文',
};

const SAVED_STYLE_ORDER = ['doc-title', 'h1', 'h2', 'h3', 'h4', 'body'] as const;

const PAGE_LABEL = '纸张与页边距';
const PAGE_EXPECTED = 'A4（210 × 297 毫米）；上 37、左 28、下 35、右 26 毫米';

const DOCX_UNREADABLE = new Set<string>(['fileid-not-found', 'network', 'timeout']);
const DOCX_UNPARSEABLE = new Set<string>([
  'not-docx', 'archive-invalid', 'unsupported-compression', 'decompression-failed', 'document-missing', 'xml-invalid',
]);
const DOCX_TOO_LARGE = new Set<string>(['too-large', 'xml-too-large']);

/** Reasons that describe the saved file, not one check. */
function isDocxFailure(reason: LayoutFindingReason | undefined): boolean {
  return reason !== undefined && (
    DOCX_UNREADABLE.has(reason) || DOCX_UNPARSEABLE.has(reason) || DOCX_TOO_LARGE.has(reason) ||
    /^http-\d{3}$/u.test(reason)
  );
}

export function layoutReasonText(reason: LayoutFindingReason | undefined): string {
  if (reason === undefined) return '无法自动确认，请人工核对';
  if (reason === 'not-probed') return '本文没有这类段落';
  if (reason === 'truncated') return '公文较长，只检查了前 10000 段';
  if (DOCX_TOO_LARGE.has(reason)) return '已保存的公文文件过大，无法检查';
  if (DOCX_UNPARSEABLE.has(reason)) return '已保存的公文文件无法解析（仅支持 .docx）';
  if (DOCX_UNREADABLE.has(reason) || /^http-\d{3}$/u.test(reason)) return '无法读取已保存的公文文件';
  return '部分格式无法自动读取，请人工核对';
}

// ---------------------------------------------------------------------------
// Live statistic strings are produced by the MAIN reader in fixed formats.
// They are parsed back into numbers here; anything unexpected stays opaque.
// ---------------------------------------------------------------------------

const toInt = (value: string | undefined): number | null =>
  value === undefined || !/^\d{1,9}$/u.test(value) ? null : Number(value);

export interface LiveFieldCounts { good: number; bad: number; unknown: number; tableSkipped: number; positions: readonly number[] }

export function parseLiveFieldCounts(observed: string | null): LiveFieldCounts | null {
  const counts = parseFixed(
    /^符合(\d+)段；不符(\d+)段；无法确认(\d+)段；表格跳过(\d+)段(?:；不符段号(?:\d+、){0,5}\d+)?$/u,
    ['good', 'bad', 'unknown', 'tableSkipped'], observed);
  if (counts === null) return null;
  const positions = /；不符段号((?:\d+、){0,5}\d+)$/u.exec(observed ?? '')?.[1] ?? '';
  return { ...counts, positions: positions.split('、').filter(Boolean).map(Number) };
}

function parseFixed<K extends string>(pattern: RegExp, keys: readonly K[], observed: string | null): Record<K, number> | null {
  const match = pattern.exec(observed ?? '');
  if (match === null) return null;
  const result = {} as Record<K, number>;
  for (const [index, key] of keys.entries()) {
    const value = toInt(match[index + 1]);
    if (value === null) return null;
    result[key] = value;
  }
  return result;
}

const parseNumberFont = (observed: string | null) =>
  parseFixed(/^序号(\d+)段；独立字体可读(\d+)段；不符(\d+)段；无法确认(\d+)段；/u, ['numbered', 'readable', 'bad', 'unknown'], observed);
const parseNumbering = (observed: string | null) =>
  parseFixed(/^编号(\d+)段；层级未知(\d+)；重启(\d+)；疑似重复(\d+)；疑似跳号(\d+)；计数未知(\d+)$/u,
    ['numbered', 'levelUnknown', 'restart', 'duplicate', 'jump', 'sequenceUnknown'], observed);
const parseFontResources = (observed: string | null) =>
  parseFixed(/^字体(\d+)种：就绪(\d+)，错误(\d+)，未知(\d+)，疑似替代(\d+)$/u,
    ['fonts', 'ready', 'failed', 'unknown', 'fallback'], observed);
const parseSections = (observed: string | null) =>
  parseFixed(/^节(\d+)；不符(\d+)节；无法确认(\d+)节(?:；第\d+节.*)?$/u, ['sections', 'bad', 'unknown'], observed);

/** Values of the section the live reader chose to show, as a plain line; null when absent or unexpected. */
function liveSectionValues(observed: string | null, sections: number): string | null {
  const mm = '(\\d{1,4}(?:\\.\\d)?)';
  const match = new RegExp(`；第(\\d{1,6})节${mm}×${mm}毫米，上${mm}、下${mm}、左${mm}、右${mm}毫米$`, 'u').exec(observed ?? '');
  if (match === null) return null;
  const [, index, width, height, top, bottom, left, right] = match;
  const values = `${width} × ${height} 毫米；上 ${top}、左 ${left}、下 ${bottom}、右 ${right} 毫米`;
  return sections > 1 ? `第 ${index} 节：${values}` : values;
}
const parseKeep = (observed: string | null) =>
  parseFixed(/^与下段同页(\d+)段；段中不分页(\d+)段；段前分页(\d+)段；/u, ['keepNext', 'keepLines', 'pageBreakBefore'], observed);

function parsePagination(observed: string | null): Record<string, number | null> | null {
  const match = /^节(\d+)；页(\d+|未知)\/稳定(\d+|未知)；栏(\d+|未知)；首节网格(\d+(?:\.\d+)?磅|未知)；空段非零段距(\d+)$/u.exec(observed ?? '');
  if (match === null) return null;
  const grid = match[5] === '未知' || match[5] === undefined ? null : Number(match[5].slice(0, -1));
  return {
    sections: toInt(match[1]), pages: toInt(match[2]), stablePages: toInt(match[3]), columns: toInt(match[4]),
    gridPt: grid !== null && Number.isFinite(grid) ? grid : null, blankSpacing: toInt(match[6]),
  };
}

function parseLiveState(observed: string | null): Record<string, number | boolean> | null {
  const match = /^本次复查(\d+)段；复用(\d+)段；空段(\d+)；隐藏修订(\d+)字；读取(\d+)ms；(队列空闲|完成状态未确认)$/u.exec(observed ?? '');
  if (match === null) return null;
  const numbers = [match[1], match[2], match[3], match[4], match[5]].map(toInt);
  if (numbers.some(value => value === null)) return null;
  const [checked, reused, empty, hiddenChars, readMs] = numbers as number[];
  return { checked: checked!, reused: reused!, empty: empty!, hiddenChars: hiddenChars!, readMs: readMs!, idle: match[6] === '队列空闲' };
}

/** Fixed reasons returned by the MAIN reader when the live path is unavailable. */
const LIVE_UNAVAILABLE: Readonly<Record<string, string>> = {
  '当前编辑器版本尚未核对，请使用已保存文件检查': 'build-unverified',
  '正文结构不可读或超过安全上限': 'structure-unreadable',
  '原生范围无法核对': 'range-unverified',
  '段落或字符范围不完整': 'runs-incomplete',
  '修订可见性无法确认': 'revision-visibility',
  '可见范围无法确认': 'visible-range',
  '读取期间范围发生变化，请重新检查': 'changed-range',
  '读取期间格式发生变化，请重新检查': 'changed-format',
  '读取期间文档发生变化，请重新检查': 'changed-document',
  '当前格式读取失败，请使用已保存文件检查': 'read-failed',
};

function liveUnavailableReason(items: readonly LayoutFinding[]): string | null {
  const state = items.find(item => item.id === 'live-state' && item.source === 'live-editor');
  if (state === undefined || parseLiveState(state.observed) !== null) return null;
  return LIVE_UNAVAILABLE[state.observed ?? ''] ?? 'other';
}

// ---------------------------------------------------------------------------
// Item builders
// ---------------------------------------------------------------------------

function joinPositions(positions: readonly number[], total: number): string {
  if (positions.length === 0) return `${total} 段`;
  const listed = `第 ${positions.join('、')} 段`;
  return total > positions.length ? `${listed}等 ${total} 段` : listed;
}

function cleanRowObserved(observed: string): string {
  return observed
    .replace(/^非固定或未知 \/ 原始值 .*$/u, '不是固定值')
    .replace(/^固定 /u, '固定值');
}

function liveRows(
  finding: LayoutFinding,
  anchors: ReadonlyMap<number, string>,
  expectedFallback: string,
): LayoutViewRow[] {
  return (finding.details ?? [])
    .filter((row): row is typeof row & { status: 'mismatch' | 'unchecked' } => row.status !== 'match')
    .map(row => {
      const anchor = anchors.get(row.paragraph);
      return {
        paragraph: row.paragraph,
        status: row.status,
        observed: cleanRowObserved(row.observed),
        expected: row.expected.length > 0 ? row.expected : expectedFallback,
        ...(anchor === undefined ? {} : { anchor }),
      };
    });
}

function buildLiveFieldItem(
  finding: LayoutFinding,
  field: LiveField,
  anchors: ReadonlyMap<number, string>,
): LayoutViewItem | 'not-applicable' {
  const counts = parseLiveFieldCounts(finding.observed);
  if (counts !== null && counts.good + counts.bad + counts.unknown === 0) return 'not-applicable';
  let problem: string | null = null;
  if (finding.status === 'mismatch') {
    problem = counts === null
      ? '有段落不符合'
      : `${joinPositions(counts.positions, counts.bad)}不符合${counts.unknown > 0 ? `；另有 ${counts.unknown} 段无法确认` : ''}`;
  } else if (finding.status === 'unchecked') {
    problem = counts === null || counts.unknown === 0
      ? '无法自动确认，请人工核对'
      : `${counts.unknown} 段无法自动确认，请人工核对`;
  }
  return {
    key: finding.id,
    label: field.label,
    status: finding.status,
    problem,
    current: null,
    expected: field.expected,
    rows: liveRows(finding, anchors, field.expected),
  };
}

function buildNumberFontItem(finding: LayoutFinding, anchors: ReadonlyMap<number, string>): LayoutViewItem | 'not-applicable' {
  const counts = parseNumberFont(finding.observed);
  if (counts !== null && counts.numbered === 0) return 'not-applicable';
  let problem: string | null = null;
  if (finding.status === 'mismatch') {
    problem = counts === null ? '编号的字体或字号不符合' : `${counts.bad} 处编号的字体或字号不符合`;
  } else if (finding.status === 'unchecked') {
    problem = counts === null || counts.unknown === 0
      ? '无法自动确认，请人工核对'
      : `${counts.unknown} 处编号的字体无法自动确认，请人工核对`;
  }
  return {
    key: finding.id,
    label: '编号字体',
    status: finding.status,
    problem,
    current: null,
    expected: '与所在标题的字体相同，16磅',
    rows: liveRows(finding, anchors, '与所在标题的字体相同，16磅'),
  };
}

function plainMargins(text: string): string {
  return text
    .replace(/天头/gu, '上')
    .replace(/订口/gu, '左')
    .replace(/下白边/gu, '下')
    .replace(/右白边/gu, '右')
    .replace(/ mm/gu, ' 毫米');
}

function worstStatus(statuses: readonly LayoutFindingStatus[]): LayoutFindingStatus {
  if (statuses.includes('mismatch')) return 'mismatch';
  if (statuses.length > 0 && statuses.every(status => status === 'match')) return 'match';
  return 'unchecked';
}

/** Paper and margin cards (PageSetup or saved file), worst status first. */
function buildPageCardsItem(parts: readonly LayoutFinding[]): LayoutViewItem | null {
  if (parts.length === 0) return null;
  const status = worstStatus(parts.map(item => item.status));
  const current = parts
    .map(item => item.observed)
    .filter((value): value is string => value !== null && value.length > 0)
    .map(plainMargins)
    .join('；');
  const unchecked = parts.find(item => item.status === 'unchecked');
  return {
    key: 'page',
    label: PAGE_LABEL,
    status,
    problem: status === 'mismatch' ? '与标准不一致'
      : status === 'unchecked'
        ? unchecked?.reason === 'unit-unknown' ? '读数单位无法判断，请人工核对' : layoutReasonText(unchecked?.reason)
        : null,
    current: current.length > 0 ? current : null,
    expected: PAGE_EXPECTED,
    rows: [],
  };
}

/**
 * The live reader checks every section of the current content, so a
 * conclusive live result decides. The public PageSetup bridge throws on some
 * deployments; that gap must not turn a confirmed result into "needs
 * checking". Saved-file values never decide the live view.
 */
function buildLivePageItem(
  paper: LayoutFinding | undefined,
  page: LayoutFinding | undefined,
  sections: LayoutFinding | undefined,
): LayoutViewItem {
  const counts = sections === undefined ? null : parseSections(sections.observed);
  const current = sections === undefined ? null : liveSectionValues(sections.observed, counts?.sections ?? 0);
  const conclusive = sections !== undefined && counts !== null && counts.sections > 0 && (
    (sections.status === 'mismatch' && counts.bad > 0) ||
    (sections.status === 'match' && counts.bad === 0 && counts.unknown === 0));
  if (conclusive) {
    return {
      key: 'page',
      label: PAGE_LABEL,
      status: sections.status,
      problem: sections.status === 'mismatch'
        ? counts.sections > 1 ? `有 ${counts.bad} 节的纸张或页边距不符合` : '与标准不一致'
        : null,
      current,
      expected: PAGE_EXPECTED,
      rows: [],
    };
  }
  // Not conclusive: a full current-editor PageSetup reading may still decide.
  const editor = buildPageCardsItem([paper, page].filter((item): item is LayoutFinding =>
    item !== undefined && item.source !== 'saved-docx'));
  if (editor !== null && editor.status !== 'unchecked') return editor;
  return {
    key: 'page',
    label: PAGE_LABEL,
    status: 'unchecked',
    problem: counts !== null && counts.unknown > 0
      ? `有 ${counts.unknown} 节的页面设置无法读取，请人工核对`
      : '无法自动确认，请人工核对',
    current,
    expected: PAGE_EXPECTED,
    rows: [],
  };
}

function cleanSavedObserved(observed: string): string {
  return observed
    .replace(/docx 不含/gu, '文件中未记录')
    .replace(/未标注/gu, '未单独设置')
    .replace(/段距来源:/gu, '段距来自')
    .replace(/：/gu, ' ');
}

function buildSavedStyleItem(finding: LayoutFinding): LayoutViewItem | 'not-applicable' {
  if (finding.status === 'unchecked' && finding.reason === 'not-probed') return 'not-applicable';
  const label = SAVED_STYLE_LABELS[finding.id] ?? finding.label;
  const observed = finding.observed ?? '';
  const numberingNotice = /^有 \d+ 段自动编号无法确认层级/u.test(observed);
  let problem: string | null = null;
  if (finding.status === 'mismatch') problem = '与标准不一致';
  else if (finding.status === 'unchecked') {
    problem = numberingNotice ? observed : isDocxFailure(finding.reason) || finding.reason === 'truncated'
      ? layoutReasonText(finding.reason)
      : '部分格式无法从文件中确认，请人工核对';
  }
  return {
    key: `saved-${finding.id}`,
    label,
    status: finding.status,
    problem,
    current: numberingNotice || observed.length === 0 || isDocxFailure(finding.reason) ? null : cleanSavedObserved(observed),
    expected: numberingNotice || isDocxFailure(finding.reason) ? null : finding.expected,
    rows: [],
  };
}

/** Same problem without values (e.g. the saved file could not be read): one line. */
function mergeAlike(items: readonly LayoutViewItem[]): LayoutViewItem[] {
  const merged: LayoutViewItem[] = [];
  for (const item of items) {
    const bare = item.current === null && item.expected === null && item.rows.length === 0;
    const twin = bare ? merged.find(other =>
      other.current === null && other.expected === null && other.rows.length === 0 &&
      other.problem === item.problem && other.status === item.status) : undefined;
    if (twin === undefined) merged.push(item);
    else merged[merged.indexOf(twin)] = { ...twin, key: `${twin.key}+${item.key}`, label: `${twin.label}、${item.label}` };
  }
  return merged;
}

interface Grouped {
  problems: LayoutViewItem[];
  uncertain: LayoutViewItem[];
  passed: LayoutViewItem[];
  notApplicable: string[];
}

function group(entries: readonly { label: string; item: LayoutViewItem | 'not-applicable' }[]): Grouped {
  const grouped: Grouped = { problems: [], uncertain: [], passed: [], notApplicable: [] };
  for (const { label, item } of entries) {
    if (item === 'not-applicable') grouped.notApplicable.push(label);
    else if (item.status === 'mismatch') grouped.problems.push(item);
    else if (item.status === 'unchecked') grouped.uncertain.push(item);
    else grouped.passed.push(item);
  }
  grouped.uncertain = mergeAlike(grouped.uncertain);
  return grouped;
}

function savedEntries(items: readonly LayoutFinding[]): { label: string; item: LayoutViewItem | 'not-applicable' }[] {
  return SAVED_STYLE_ORDER.flatMap(id => {
    const finding = items.find(item => item.id === id);
    return finding === undefined ? [] : [{ label: SAVED_STYLE_LABELS[id] ?? finding.label, item: buildSavedStyleItem(finding) }];
  });
}

function summaryFor(grouped: Grouped): string {
  if (grouped.problems.length > 0) return `发现 ${grouped.problems.length} 项需要调整`;
  if (grouped.uncertain.length > 0) return `未发现需要调整的项目，另有 ${grouped.uncertain.length} 项需要人工确认`;
  if (grouped.passed.length > 0) return '已检查的项目均符合要求';
  return '暂无可检查的项目';
}

const TABLE_NOTE = '表格内的文字不参与检查。';

function savedSourceNote(unavailable: string | null): string {
  if (unavailable === 'build-unverified') return '当前编辑器版本暂不支持实时检查，以下按已保存的版本检查；修改后请在 OA 中保存公文并刷新页面再检查。';
  if (unavailable !== null && unavailable.startsWith('changed-')) return '读取时公文内容正在变化，以下按已保存的版本检查，可稍后点「重新检查」。';
  if (unavailable !== null) return '暂时无法读取当前编辑内容，以下按已保存的版本检查（未保存的修改不在其中）。';
  return '以下按已保存的版本检查（未保存的修改不在其中）。';
}

export function buildLayoutView(report: LayoutReport): LayoutView {
  const live = report.items.filter(item => item.source === 'live-editor');
  const liveById = new Map(live.map(item => [item.id, item]));
  const liveAvailable = Object.keys(LIVE_FIELDS).some(id => liveById.has(id));
  const paper = report.items.find(item => item.id === 'paper');
  const page = report.items.find(item => item.id === 'page');
  const pageCards = [paper, page].filter((item): item is LayoutFinding => item !== undefined);
  const truncatedNote = report.truncated === true ? '公文较长，只检查了前 10000 段。' : '';

  if (!liveAvailable) {
    const pageItem = buildPageCardsItem(pageCards);
    const grouped = group([
      ...(pageItem === null ? [] : [{ label: PAGE_LABEL, item: pageItem }]),
      ...savedEntries(report.items),
    ]);
    return {
      source: 'saved',
      summary: summaryFor(grouped),
      nextStep: grouped.problems.length > 0
        ? '可点击「套用标准格式」自动调整；调整后请在 OA 中保存公文，刷新页面再检查。'
        : grouped.uncertain.length > 0 ? '请在 WPS 中人工核对上述项目。' : null,
      ...grouped,
      sourceNote: `${savedSourceNote(liveUnavailableReason(report.items))}${TABLE_NOTE}${truncatedNote}`,
      savedComparison: null,
    };
  }

  const anchors = new Map<number, string>();
  for (const item of live) for (const detail of item.details ?? []) {
    if (detail.anchor !== undefined && !anchors.has(detail.paragraph)) anchors.set(detail.paragraph, detail.anchor);
  }
  const entries: { label: string; item: LayoutViewItem | 'not-applicable' }[] = [];
  entries.push({ label: PAGE_LABEL, item: buildLivePageItem(paper, page, liveById.get('live-sections')) });
  for (const [id, field] of Object.entries(LIVE_FIELDS)) {
    const finding = liveById.get(id);
    if (finding !== undefined) entries.push({ label: field.label, item: buildLiveFieldItem(finding, field, anchors) });
  }
  const numberFont = liveById.get('live-number-font');
  if (numberFont !== undefined) entries.push({ label: '编号字体', item: buildNumberFontItem(numberFont, anchors) });
  const fontResources = liveById.get('live-font-resources');
  const resources = parseFontResources(fontResources?.observed ?? null);
  if (fontResources?.status === 'mismatch') {
    entries.push({ label: '字体显示', item: {
      key: fontResources.id, label: '字体显示', status: 'mismatch',
      problem: resources === null ? '部分字体未能加载，显示的字形可能被替换' : `有 ${resources.failed} 种字体未能加载，显示的字形可能被替换`,
      current: null, expected: '公文所用字体均能正常加载', rows: [],
    } });
  }
  const spacing = liveById.get('live-signature-spacing');
  if (spacing !== undefined && spacing.status !== 'unchecked') {
    const counts = parseFixed(/^正文后空(\d+)行；落款内空(\d+)行$/u, ['gap', 'inner'], spacing.observed);
    const parts = counts === null ? ['落款前后的空行不符合要求'] : [
      counts.gap !== 3 ? `落款单位与正文之间空 ${counts.gap} 行（应为 3 行）` : '',
      counts.inner > 0 ? `落款单位、日期、联系人之间有 ${counts.inner} 个空行` : '',
    ].filter(Boolean);
    entries.push({ label: '落款空行', item: {
      key: spacing.id, label: '落款空行', status: spacing.status,
      problem: spacing.status === 'mismatch' ? parts.join('；') : null,
      current: null, expected: '落款单位与正文之间空 3 行；落款单位、成文日期、联系人之间不空行', rows: [],
    } });
  }
  const numbering = parseNumbering(liveById.get('live-numbering')?.observed ?? null);
  if (numbering !== null && numbering.duplicate + numbering.jump + numbering.levelUnknown > 0) {
    const parts = [
      numbering.duplicate > 0 ? `疑似重复 ${numbering.duplicate} 处` : '',
      numbering.jump > 0 ? `疑似跳号 ${numbering.jump} 处` : '',
      numbering.levelUnknown > 0 ? `${numbering.levelUnknown} 段编号层级无法识别` : '',
    ].filter(Boolean);
    entries.push({ label: '自动编号', item: {
      key: 'live-numbering', label: '自动编号', status: 'unchecked',
      problem: `${parts.join('，')}，请人工核对`, current: null, expected: null, rows: [],
    } });
  }
  const grouped = group(entries);

  const savedPage = buildPageCardsItem(pageCards.filter(item => item.source === 'saved-docx'));
  const savedGrouped = group([
    ...(savedPage === null ? [] : [{ label: PAGE_LABEL, item: savedPage }]),
    ...savedEntries(report.items.filter(item => item.source === 'saved-docx')),
  ]);
  const savedChecked = savedGrouped.problems.length + savedGrouped.passed.length > 0;
  // Only the difference that changes what the user should do is shown: the
  // current content passes but the saved file does not, so it must be saved.
  // The live check covers more rules than the saved-file parser, so the
  // opposite difference is expected and not a reason to change course.
  const savedComparison: LayoutView['savedComparison'] =
    savedChecked && grouped.problems.length === 0 && savedGrouped.problems.length > 0
      ? {
        note: `当前内容已符合，但已保存的版本还有 ${savedGrouped.problems.length} 项不符合，可能尚未保存。请在 OA 中保存公文，刷新页面后重新检查。`,
        items: savedGrouped.problems,
      }
      : null;

  return {
    source: 'live',
    summary: summaryFor(grouped),
    nextStep: grouped.problems.length > 0
      ? '可点击「套用标准格式」自动调整，或展开问题项定位到段落手动修改。'
      : grouped.uncertain.length > 0 ? '请在 WPS 中人工核对上述项目。' : null,
    ...grouped,
    sourceNote: `检查的是当前编辑内容（含未保存的修改），编辑后会自动更新。${TABLE_NOTE}${truncatedNote}`,
    savedComparison,
  };
}

// ---------------------------------------------------------------------------
// Diagnostics: ids, statuses, reasons and parsed numbers only. Never observed
// free text, font names, paragraph details or anchors.
// ---------------------------------------------------------------------------

const SAFE_ID = /^(?:live-[a-z-]{1,24}|paper|page|body|h[1-4]|doc-title)$/u;
const SAFE_REASON = /^(?:[a-z-]{1,32}|http-\d{3})$/u;

export function layoutDiagnostics(report: LayoutReport | null): Record<string, unknown> | null {
  if (report === null) return null;
  const live = new Map(report.items.filter(item => item.source === 'live-editor').map(item => [item.id, item]));
  const liveAvailable = Object.keys(LIVE_FIELDS).some(id => live.has(id));
  const fieldCounts = Object.fromEntries(Object.keys(LIVE_FIELDS).flatMap(id => {
    const counts = parseLiveFieldCounts(live.get(id)?.observed ?? null);
    return counts === null ? [] : [[id, { good: counts.good, bad: counts.bad, unknown: counts.unknown, tableSkipped: counts.tableSkipped }]];
  }));
  return {
    source: liveAvailable ? 'live' : 'saved',
    liveUnavailable: liveAvailable ? null : liveUnavailableReason(report.items),
    truncated: report.truncated === true,
    items: report.items.slice(0, 40).filter(item => SAFE_ID.test(item.id)).map(item => ({
      id: item.id,
      source: item.source ?? (item.id === 'paper' || item.id === 'page' ? 'page-setup' : 'none'),
      status: item.status,
      ...(item.reason !== undefined && SAFE_REASON.test(item.reason) ? { reason: item.reason } : {}),
    })),
    live: liveAvailable ? {
      fields: fieldCounts,
      numberFont: parseNumberFont(live.get('live-number-font')?.observed ?? null),
      numbering: parseNumbering(live.get('live-numbering')?.observed ?? null),
      fontResources: parseFontResources(live.get('live-font-resources')?.observed ?? null),
      sections: parseSections(live.get('live-sections')?.observed ?? null),
      pagination: parsePagination(live.get('live-pagination')?.observed ?? null),
      keep: parseKeep(live.get('live-keep')?.observed ?? null),
      state: parseLiveState(live.get('live-state')?.observed ?? null),
    } : null,
  };
}
