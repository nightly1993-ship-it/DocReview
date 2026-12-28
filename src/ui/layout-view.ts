/**
 * Presentation-only view of a layout report: live findings read from the
 * current editor plus its PageSetup cards. 2.1.60: the saved OA file is no
 * longer a source; when the live reader is unavailable the view says why and
 * asks for a later re-check instead of falling back to the saved version.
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
  /** Paragraphs counted in `problem` when more than `rows` lists (the reader sends at most 30). */
  rowsTotal?: number;
}

export interface LayoutView {
  /** 'unavailable': the current editor could not be read; only PageSetup cards may remain. */
  source: 'live' | 'unavailable';
  summary: string;
  nextStep: string | null;
  problems: readonly LayoutViewItem[];
  uncertain: readonly LayoutViewItem[];
  passed: readonly LayoutViewItem[];
  /** Labels of checks that do not apply to this document (no such paragraphs). */
  notApplicable: readonly string[];
  /** Plain notes that are not counted as items (e.g. a number font that cannot be read). */
  notes: readonly string[];
}

interface LiveField {
  label: string;
  expected: string;
}

const LIVE_FIELDS: Readonly<Record<string, LiveField>> = {
  'live-font': { label: '字体', expected: '公文标题方正小标宋简体，一级标题黑体、二级标题楷体_GB2312（均不加粗），三级标题仿宋_GB2312加粗，其余仿宋_GB2312；标题与正文同段时，标题字体只到第一个句号' },
  'live-size': { label: '字号', expected: '公文标题22磅（二号），其余16磅（三号）' },
  'live-spacing': { label: '字符间距', expected: '标准（0磅）' },
  'live-scaling': { label: '字符缩放', expected: '100%' },
  'live-color': { label: '字体颜色', expected: '黑色（“自动”颜色也算黑色）' },
  'live-indent': { label: '缩进', expected: '公文标题、主送机关、表题不缩进；成文日期右空4字，发文机关署名以成文日期为准居中，落款各行首尾不留空格；联系人和正文首行缩进2字；附件说明的序号与“1.”对齐，回行与附件名称首字对齐' },
  'live-alignment': { label: '对齐方式', expected: '公文标题、表题居中，成文日期和发文机关署名右对齐，其余两端对齐' },
  'live-line': { label: '行距', expected: '固定值28磅' },
  'live-before': { label: '段前间距', expected: '0，不使用“自动”' },
  'live-after': { label: '段后间距', expected: '0，不使用“自动”' },
  'live-widow': { label: '孤行控制', expected: '关闭' },
  'live-width': { label: '全角半角', expected: '中文标点用全角；阿拉伯数字、小数点、千分位和“1.”序号的点用半角；数值范围用“～”' },
};

const PAGE_LABEL = '纸张与页边距';
const PAGE_EXPECTED = 'A4（210 × 297 毫米）；上 37、左 28、下 35、右 26 毫米';

export function layoutReasonText(reason: LayoutFindingReason | undefined): string {
  if (reason === undefined) return '无法自动确认，请人工核对';
  if (reason === 'not-probed') return '本文没有这类段落';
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
  '当前编辑器版本尚未核对，暂不支持实时检查': 'build-unverified',
  '正文结构不可读或超过安全上限': 'structure-unreadable',
  '原生范围无法核对': 'range-unverified',
  '段落或字符范围不完整': 'runs-incomplete',
  '修订可见性无法确认': 'revision-visibility',
  '可见范围无法确认': 'visible-range',
  '读取期间范围发生变化，请重新检查': 'changed-range',
  '读取期间格式发生变化，请重新检查': 'changed-format',
  '读取期间文档发生变化，请重新检查': 'changed-document',
  '当前格式读取失败，请稍后重新检查': 'read-failed',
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
  const rows = liveRows(finding, anchors, field.expected);
  return {
    key: finding.id,
    label: field.label,
    status: finding.status,
    problem,
    current: null,
    expected: field.expected,
    rows,
    ...(counts !== null && counts.bad + counts.unknown > rows.length ? { rowsTotal: counts.bad + counts.unknown } : {}),
  };
}

function buildNumberFontItem(finding: LayoutFinding, anchors: ReadonlyMap<number, string>): LayoutViewItem | 'not-applicable' | { note: string } {
  const counts = parseNumberFont(finding.observed);
  if (counts !== null && counts.numbered === 0) return 'not-applicable';
  // Unreadable number fonts are a note, not an item to confirm (2026-11-04 用户同意).
  if (finding.status === 'unchecked') {
    return { note: counts === null || counts.unknown === 0 ? '自动编号的字体无法自动读取，如有疑问请在 WPS 中核对。'
      : `${counts.unknown} 处自动编号的字体无法自动读取，如有疑问请在 WPS 中核对。` };
  }
  const problem = finding.status === 'mismatch'
    ? counts === null ? '编号的字体或字号不符合' : `${counts.bad} 处编号的字体或字号不符合` : null;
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
  const editor = buildPageCardsItem([paper, page].filter((item): item is LayoutFinding => item !== undefined));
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

/** Same problem without values: one line. */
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
  notes: string[];
}

function group(entries: readonly { label: string; item: LayoutViewItem | 'not-applicable' | { note: string } }[]): Grouped {
  const grouped: Grouped = { problems: [], uncertain: [], passed: [], notApplicable: [], notes: [] };
  for (const { label, item } of entries) {
    if (item === 'not-applicable') grouped.notApplicable.push(label);
    else if ('note' in item) grouped.notes.push(item.note);
    else if (item.status === 'mismatch') grouped.problems.push(item);
    else if (item.status === 'unchecked') grouped.uncertain.push(item);
    else grouped.passed.push(item);
  }
  grouped.uncertain = mergeAlike(grouped.uncertain);
  return grouped;
}

function summaryFor(grouped: Grouped): string {
  if (grouped.problems.length > 0) return `发现 ${grouped.problems.length} 项需要调整`;
  if (grouped.uncertain.length > 0) return `未发现需要调整的项目，另有 ${grouped.uncertain.length} 项需要人工确认`;
  if (grouped.passed.length > 0) return '已检查的项目均符合要求';
  return '暂无可检查的项目';
}

/** Why the current editor could not be checked, in plain language. */
function liveUnavailableText(unavailable: string | null): string {
  if (unavailable === 'build-unverified') return '当前编辑器版本尚未核对，暂不支持检查段落格式。';
  if (unavailable !== null && unavailable.startsWith('changed-')) return '读取时公文内容正在变化，请稍后点「重新检查」。';
  return '暂时无法读取当前编辑内容，请稍后点「重新检查」。';
}

export function buildLayoutView(report: LayoutReport): LayoutView {
  const live = report.items.filter(item => item.source === 'live-editor');
  const liveById = new Map(live.map(item => [item.id, item]));
  const liveAvailable = Object.keys(LIVE_FIELDS).some(id => liveById.has(id));
  const paper = report.items.find(item => item.id === 'paper');
  const page = report.items.find(item => item.id === 'page');
  const pageCards = [paper, page].filter((item): item is LayoutFinding => item !== undefined);

  if (!liveAvailable) {
    // Only the current editor counts: say why it could not be read. The
    // PageSetup cards come from the same editor and may still decide.
    const reason = liveUnavailableText(liveUnavailableReason(report.items));
    const pageItem = buildPageCardsItem(pageCards);
    const grouped = group([
      ...(pageItem === null ? [] : [{ label: PAGE_LABEL, item: pageItem }]),
      { label: '段落格式', item: {
        key: 'live-state', label: '段落格式', status: 'unchecked', problem: reason,
        current: null, expected: null, rows: [],
      } },
    ]);
    return {
      source: 'unavailable',
      summary: '暂时无法检查当前公文的段落格式',
      nextStep: grouped.problems.length > 0 ? '纸张与页边距可在 WPS 页面设置中调整。' : null,
      ...grouped,
    };
  }

  const anchors = new Map<number, string>();
  for (const item of live) for (const detail of item.details ?? []) {
    if (detail.anchor !== undefined && !anchors.has(detail.paragraph)) anchors.set(detail.paragraph, detail.anchor);
  }
  const entries: { label: string; item: LayoutViewItem | 'not-applicable' | { note: string } }[] = [];
  entries.push({ label: PAGE_LABEL, item: buildLivePageItem(paper, page, liveById.get('live-sections')) });
  for (const [id, field] of Object.entries(LIVE_FIELDS)) {
    const finding = liveById.get(id);
    if (finding !== undefined) entries.push({ label: field.label, item: buildLiveFieldItem(finding, field, anchors) });
  }
  const objects = liveById.get('live-inline-objects');
  if (objects) {
    const match = /^跳过([1-9]\d{0,4})段；段号([1-9]\d{0,4}(?:、[1-9]\d{0,4}){0,5})$/u.exec(objects.observed ?? '');
    const where = !match ? '部分段落' : Number(match[1]) > 6
      ? `第 ${match[2]} 段等 ${match[1]} 个段落` : `第 ${match[2]} 段`;
    entries.push({ label: '图文段落', item: {
      key: objects.id, label: '图文段落', status: 'unchecked', current: null, expected: null, rows: [],
      problem: `${where}含图片或其他对象，套用时会跳过整段。请手动检查图片、公式、嵌入对象和同行文字。`,
    } });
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
  const titleSpacing = liveById.get('live-title-spacing');
  if (titleSpacing !== undefined && titleSpacing.status !== 'unchecked') {
    const counts = parseFixed(/^标题前空(\d+)行$/u, ['blank'], titleSpacing.observed);
    entries.push({ label: '标题上方空行', item: {
      key: titleSpacing.id, label: '标题上方空行', status: titleSpacing.status,
      problem: titleSpacing.status === 'mismatch' ? counts === null ? '标题上方有多余空行' : `标题上方空 ${counts.blank} 行（应无空行）` : null,
      current: null, expected: '标题上方不空行', rows: [],
    } });
  }
  const attachmentSpacing = liveById.get('live-attachment-spacing');
  if (attachmentSpacing !== undefined && attachmentSpacing.status !== 'unchecked') {
    const counts = parseFixed(/^附件间空(\d+)行$/u, ['blank'], attachmentSpacing.observed);
    entries.push({ label: '附件空行', item: {
      key: attachmentSpacing.id, label: '附件空行', status: attachmentSpacing.status,
      problem: attachmentSpacing.status === 'mismatch' ? counts === null ? '附件之间有空行' : `附件之间空 ${counts.blank} 行（应不空行）` : null,
      current: null, expected: '附件说明各行之间不空行', rows: [],
    } });
  }
  // The web check requires a recipient. Desktop also checks titles followed directly by body text.
  const titleGap = liveById.get('live-title-gap');
  if (titleGap !== undefined && titleGap.status !== 'unchecked') {
    const counts = parseFixed(/^标题后空(\d+)行$/u, ['blank'], titleGap.observed);
    const recipient = titleGap.expected === '标题与抬头之间空 1 行';
    const between = recipient ? '标题与抬头之间' : '标题与正文之间';
    entries.push({ label: '标题下方空行', item: {
      key: titleGap.id, label: '标题下方空行', status: titleGap.status,
      problem: titleGap.status === 'mismatch' ? counts === null ? `${between}的空行不符合要求` : `${between}空 ${counts.blank} 行（应为 1 行）` : null,
      current: null, expected: recipient ? '标题与抬头之间空 1 行' : '标题与主送机关（或正文）之间空 1 行', rows: [],
    } });
  }
  if (spacing !== undefined) {
    if (spacing.status === 'unchecked') {
      entries.push({ label: '落款空行', item: {
        key: spacing.id, label: '落款空行', status: 'unchecked',
        problem: spacing.observed === '落款区域空段编号状态无法确认'
          ? '无法确认落款区域空段的编号状态，需在 WPS 中手动核对'
          : '落款区域存在带自动编号的空段，需在 WPS 中手动核对',
        current: null, expected: '结束语紧接正文；落款单位与正文之间空 3 行；落款单位、成文日期、联系人之间不空行', rows: [],
      } });
    } else {
      const counts = parseFixed(/^正文后空(\d+)行；落款内空(\d+)行；结束语前空(\d+)行$/u, ['gap', 'inner', 'closing'], spacing.observed);
      const parts = counts === null ? ['落款前后的空行不符合要求'] : [
        counts.closing > 0 ? `结束语与正文之间空 ${counts.closing} 行（应紧接正文）` : '',
        counts.gap !== 3 ? `落款单位与正文之间空 ${counts.gap} 行（应为 3 行）` : '',
        counts.inner > 0 ? `落款单位、日期、联系人之间有 ${counts.inner} 个空行` : '',
      ].filter(Boolean);
      entries.push({ label: '落款空行', item: {
        key: spacing.id, label: '落款空行', status: spacing.status,
        problem: spacing.status === 'mismatch' ? parts.join('；') : null,
        current: null, expected: '结束语紧接正文；落款单位与正文之间空 3 行；落款单位、成文日期、联系人之间不空行', rows: [],
      } });
    }
  }
  // 表格宽度（2026-11-11）：与套用的“适应页面宽度”同一目标，套用调不了的表格（如嵌套表格）复查时也会列出。
  const tables = liveById.get('live-tables');
  if (tables !== undefined) {
    const counts = parseFixed(/^表格(\d+)个；符合(\d+)个；不符(\d+)个；无法确认(\d+)个$/u, ['total', 'good', 'bad', 'unknown'], tables.observed);
    const expected = '表格与版心同宽（套用时按“适应页面宽度”调整）';
    entries.push({ label: '表格宽度', item: {
      key: tables.id, label: '表格宽度', status: tables.status,
      problem: tables.status === 'mismatch'
        ? counts === null ? '有表格的宽度与版心不一致' : `${counts.bad} 个表格的宽度与版心不一致${counts.unknown > 0 ? `；另有 ${counts.unknown} 个无法确认` : ''}`
        : tables.status === 'unchecked'
          ? counts === null ? '表格宽度无法自动确认，请人工核对' : `${counts.unknown} 个表格的宽度无法自动确认，请人工核对` : null,
      current: null, expected, rows: liveRows(tables, anchors, expected),
    } });
  }
  // 序号连续性（2026-11-11）：按显示的序号核对，自动编号与手打编号一并看；只提示，由人判断。
  const sequence = liveById.get('live-sequence');
  const sequenceCounts = parseFixed(/^序号(\d+)处；重复(\d+)处；跳号(\d+)处；倒序或重新起头(\d+)处；起始非一(\d+)处$/u,
    ['total', 'duplicate', 'jump', 'restart', 'start'], sequence?.observed ?? null);
  if (sequence !== undefined && sequenceCounts !== null) {
    const expected = '同一层级的序号从“一”起连续、不重复';
    const parts = [
      sequenceCounts.duplicate > 0 ? `重号 ${sequenceCounts.duplicate} 处` : '',
      sequenceCounts.jump > 0 ? `跳号 ${sequenceCounts.jump} 处` : '',
      sequenceCounts.restart > 0 ? `倒序或中途重新起头 ${sequenceCounts.restart} 处` : '',
      sequenceCounts.start > 0 ? `不从“一”开始 ${sequenceCounts.start} 处` : '',
    ].filter(Boolean);
    entries.push({ label: '序号连续性', item: {
      key: sequence.id, label: '序号连续性', status: parts.length > 0 ? 'unchecked' : 'match',
      problem: parts.length > 0 ? `序号疑似${parts.join('、')}，请人工核对` : null,
      current: null, expected, rows: liveRows(sequence, anchors, expected),
    } });
  }
  const numbering = parseNumbering(liveById.get('live-numbering')?.observed ?? null);
  // 有“序号连续性”时，重复和跳号由它按显示的序号统一提示，这里只留层级无法识别的情况。
  const bySequence = sequence !== undefined && sequenceCounts !== null;
  if (numbering !== null && (bySequence ? 0 : numbering.duplicate + numbering.jump) + numbering.levelUnknown > 0) {
    const parts = [
      !bySequence && numbering.duplicate > 0 ? `疑似重复 ${numbering.duplicate} 处` : '',
      !bySequence && numbering.jump > 0 ? `疑似跳号 ${numbering.jump} 处` : '',
      numbering.levelUnknown > 0 ? `${numbering.levelUnknown} 段编号层级无法识别` : '',
    ].filter(Boolean);
    entries.push({ label: '自动编号', item: {
      key: 'live-numbering', label: '自动编号', status: 'unchecked',
      problem: `${parts.join('，')}，请人工核对`, current: null, expected: null, rows: [],
    } });
  }
  const grouped = group(entries);

  return {
    source: 'live',
    summary: summaryFor(grouped),
    nextStep: grouped.problems.length > 0
      ? '可点击「套用标准格式」自动调整，或展开问题项定位到段落手动修改。'
      : grouped.uncertain.length > 0 ? '请在 WPS 中人工核对上述项目。' : null,
    ...grouped,
  };
}

// ---------------------------------------------------------------------------
// Diagnostics: ids, statuses, reasons and parsed numbers only. Never observed
// free text, font names, paragraph details or anchors.
// ---------------------------------------------------------------------------

const SAFE_ID = /^(?:live-[a-z-]{1,24}|paper|page)$/u;
const SAFE_REASON = /^[a-z-]{1,32}$/u;

export function layoutDiagnostics(report: LayoutReport | null): Record<string, unknown> | null {
  if (report === null) return null;
  const live = new Map(report.items.filter(item => item.source === 'live-editor').map(item => [item.id, item]));
  const liveAvailable = Object.keys(LIVE_FIELDS).some(id => live.has(id));
  const fieldCounts = Object.fromEntries(Object.keys(LIVE_FIELDS).flatMap(id => {
    const counts = parseLiveFieldCounts(live.get(id)?.observed ?? null);
    return counts === null ? [] : [[id, { good: counts.good, bad: counts.bad, unknown: counts.unknown, tableSkipped: counts.tableSkipped }]];
  }));
  return {
    source: liveAvailable ? 'live' : 'unavailable',
    liveUnavailable: liveAvailable ? null : liveUnavailableReason(report.items),
    items: report.items.slice(0, 40).filter(item => SAFE_ID.test(item.id)).map(item => ({
      id: item.id,
      source: item.source ?? 'page-setup',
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
