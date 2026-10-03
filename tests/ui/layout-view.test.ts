import { describe, expect, it } from 'vitest';
import { buildLayoutReport, type LayoutFinding, type LayoutReport } from '../../src/layout/report';
import { buildLayoutView, layoutDiagnostics } from '../../src/ui/layout-view';

const base = { templateVersion: 'GB/T 9704-2012', unit: 'mm' as const };

const paper: LayoutFinding = { id: 'paper', label: '纸张', expected: 'A4 210 × 297 mm', observed: '210.0 × 297.0 mm', status: 'match' };
const page: LayoutFinding = { id: 'page', label: '页面设置', expected: '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
  observed: '天头 37.0 mm，订口 28.0 mm，下白边 35.0 mm，右白边 26.0 mm', status: 'match' };

function live(id: string, status: LayoutFinding['status'], observed: string, details: LayoutFinding['details'] = []): LayoutFinding {
  return { id: `live-${id}`, label: `实时${id}`, expected: '原始期望', observed, status, source: 'live-editor', details,
    ...(status === 'unchecked' ? { reason: 'api-unsupported' as const } : {}) };
}

function saved(id: string, status: LayoutFinding['status'], extra: Partial<LayoutFinding> = {}): LayoutFinding {
  return { id, label: id, expected: '标准值', observed: '字体：仿宋_GB2312，对齐：两端对齐', status, source: 'saved-docx',
    ...(status === 'unchecked' ? { reason: 'api-unsupported' as const } : {}), ...extra };
}

const liveTechnical = [
  live('font-names', 'unchecked', '仿宋_GB2312、黑体'),
  live('font-resources', 'unchecked', '字体2种：就绪2，错误0，未知0，疑似替代0'),
  live('numbering', 'unchecked', '编号3段；层级未知0；重启0；疑似重复0；疑似跳号0；计数未知0'),
  live('pagination', 'unchecked', '节1；页2/稳定2；栏1；首节网格15.6磅；空段非零段距0'),
  live('keep', 'unchecked', '与下段同页0段；段中不分页0段；段前分页0段；这些设置不自动判错'),
  live('state', 'unchecked', '本次复查12段；复用30段；空段2；隐藏修订0字；读取4ms；队列空闲'),
];

function liveReport(fontStatus: LayoutFinding['status'], savedBody: LayoutFinding['status']): LayoutReport {
  return { ...base, items: [
    live('font', fontStatus, fontStatus === 'mismatch' ? '符合10段；不符2段；无法确认0段；表格跳过3段；不符段号2、5' : '符合12段；不符0段；无法确认0段；表格跳过3段',
      fontStatus === 'mismatch' ? [
        { paragraph: 2, observed: '宋体', expected: '仿宋_GB2312', status: 'mismatch', anchor: '第二段文字' },
        { paragraph: 5, observed: '宋体', expected: '仿宋_GB2312', status: 'mismatch' },
        { paragraph: 1, observed: '仿宋_GB2312', expected: '仿宋_GB2312', status: 'match', anchor: '第一段' },
      ] : []),
    live('size', 'match', '符合12段；不符0段；无法确认0段；表格跳过3段',
      [{ paragraph: 5, observed: '16磅', expected: '16磅', status: 'match', anchor: '第五段文字' }]),
    live('widow', 'unchecked', '符合0段；不符0段；无法确认0段；表格跳过3段'),
    live('sections', 'match', '节1；不符0节；无法确认0节'),
    ...liveTechnical,
    paper, page,
    saved('body', savedBody), saved('h1', 'match'), saved('h4', 'unchecked', { reason: 'not-probed', observed: null }),
  ] };
}

describe('layout view: live results are primary, saved duplicates are merged', () => {
  it('shows each check once, problems first, with plain wording and next step', () => {
    const view = buildLayoutView(liveReport('mismatch', 'mismatch'));
    expect(view.source).toBe('live');
    expect(view.summary).toBe('发现 1 项需要调整');
    expect(view.nextStep).toContain('套用标准格式');
    expect(view.problems.map(item => item.label)).toEqual(['字体']);
    expect(view.problems[0]!.problem).toBe('第 2、5 段不符合');
    expect(view.problems[0]!.expected).toContain('仿宋_GB2312');
    // Only non-matching paragraphs are listed; anchors come from any live item.
    expect(view.problems[0]!.rows.map(row => [row.paragraph, row.anchor])).toEqual([[2, '第二段文字'], [5, '第五段文字']]);
    expect(view.passed.map(item => item.label)).toEqual(['纸张与页边距', '字号']);
    expect(view.notApplicable).toEqual(['孤行控制']);
    // Same conclusion in both sources: the saved cards are not repeated.
    expect(view.savedComparison).toBeNull();
    const labels = [...view.problems, ...view.uncertain, ...view.passed].map(item => item.label);
    expect(labels).not.toContain('正文');
    expect(labels).not.toContain('一级标题（一、）');
    const shown = JSON.stringify(view);
    for (const hidden of ['实时', '复用', '网格', '同页', '就绪', 'docx']) expect(shown).not.toContain(hidden);
  });

  it('adds one short note when the saved version still has problems', () => {
    const view = buildLayoutView(liveReport('match', 'mismatch'));
    expect(view.problems).toEqual([]);
    expect(view.savedComparison?.note).toContain('已保存的版本还有 1 项不符合');
    expect(view.savedComparison?.items.map(item => item.label)).toEqual(['正文']);
  });

  it('does not add a note when only the current content has problems', () => {
    // The live check covers rules the saved-file parser cannot see, so this
    // difference is expected and does not change what the user should do.
    const view = buildLayoutView(liveReport('mismatch', 'match'));
    expect(view.problems.map(item => item.label)).toEqual(['字体']);
    expect(view.savedComparison).toBeNull();
  });

  it('surfaces suspicious numbering and failed fonts, hides the rest', () => {
    const report = liveReport('match', 'match');
    const items = report.items.map(item => item.id === 'live-numbering'
      ? { ...item, observed: '编号5段；层级未知1；重启0；疑似重复0；疑似跳号2；计数未知0' }
      : item.id === 'live-font-resources' ? { ...item, status: 'mismatch' as const, observed: '字体2种：就绪1，错误1，未知0，疑似替代0' } : item);
    const view = buildLayoutView({ ...report, items });
    expect(view.problems.map(item => [item.label, item.problem])).toEqual([['字体显示', '有 1 种字体未能加载，显示的字形可能被替换']]);
    expect(view.uncertain.map(item => [item.label, item.problem])).toEqual([['自动编号', '疑似跳号 2 处，1 段编号层级无法识别，请人工核对']]);
  });
});

describe('layout view: paper and margins', () => {
  // What a deployment whose PageSetup properties throw produces (2026-10-03).
  const unreadable = buildLayoutReport({}).items.filter(item => item.id === 'paper' || item.id === 'page');
  const conforming = '节1；不符0节；无法确认0节；第1节210×297毫米，上37、下35、左28、右26毫米';
  const report = (sections: LayoutFinding, cards: readonly LayoutFinding[]): LayoutReport => ({ ...base, items: [
    live('size', 'match', '符合12段；不符0段；无法确认0段；表格跳过3段'), sections, ...liveTechnical, ...cards,
  ] });
  const pageOf = (view: ReturnType<typeof buildLayoutView>) =>
    [...view.problems, ...view.uncertain, ...view.passed].find(item => item.label === '纸张与页边距');

  it('decides from the live section check when PageSetup cannot be read', () => {
    const view = buildLayoutView(report(live('sections', 'match', conforming), unreadable));
    expect(view.uncertain).toEqual([]);
    expect(view.summary).toBe('已检查的项目均符合要求');
    expect(pageOf(view)).toMatchObject({ status: 'match', problem: null, current: '210 × 297 毫米；上 37、左 28、下 35、右 26 毫米' });
  });

  it('names the non-conforming section and shows its values', () => {
    const view = buildLayoutView(report(
      live('sections', 'mismatch', '节2；不符1节；无法确认0节；第2节352.8×297毫米，上37、下35、左28、右26毫米'), unreadable));
    expect(view.problems).toEqual([expect.objectContaining({ label: '纸张与页边距', problem: '有 1 节的纸张或页边距不符合',
      current: '第 2 节：352.8 × 297 毫米；上 37、左 28、下 35、右 26 毫米' })]);
  });

  it('falls back to a full editor PageSetup reading but never to the saved file', () => {
    const unknown = live('sections', 'unchecked', '节1；不符0节；无法确认1节');
    expect(pageOf(buildLayoutView(report(unknown, [paper, page])))).toMatchObject({ status: 'match' });
    const savedCards = [{ ...paper, source: 'saved-docx' as const }, { ...page, source: 'saved-docx' as const }];
    expect(pageOf(buildLayoutView(report(unknown, savedCards)))).toMatchObject({
      status: 'unchecked', problem: '有 1 节的页面设置无法读取，请人工核对' });
    expect(pageOf(buildLayoutView(report(unknown, unreadable)))).toMatchObject({ status: 'unchecked' });
  });

  it('asks to save when only the saved file has different margins', () => {
    const savedPage = { ...page, source: 'saved-docx' as const, status: 'mismatch' as const, observed: '天头 25.4 mm，订口 31.8 mm' };
    const view = buildLayoutView(report(live('sections', 'match', conforming), [{ ...paper, source: 'saved-docx' }, savedPage]));
    expect(view.problems).toEqual([]);
    expect(view.savedComparison?.items.map(item => [item.label, item.current])).toEqual([
      ['纸张与页边距', '210.0 × 297.0 毫米；上 25.4 毫米，左 31.8 毫米']]);
  });
});

describe('layout view: saved version as the only source', () => {
  it('explains why live checking is unavailable and merges identical file errors', () => {
    const report: LayoutReport = { ...base, items: [
      { id: 'live-state', label: '当前编辑器格式', expected: '读取当前有效格式', observed: '当前编辑器版本尚未核对，请使用已保存文件检查',
        status: 'unchecked', reason: 'api-unsupported', source: 'live-editor' },
      paper, page,
      { id: 'doc-title', label: '公文标题', expected: 'x', observed: null, status: 'unchecked', reason: 'network' },
      { id: 'body', label: '正文', expected: 'y', observed: null, status: 'unchecked', reason: 'network' },
    ] };
    const view = buildLayoutView(report);
    expect(view.source).toBe('saved');
    expect(view.sourceNote).toContain('当前编辑器版本暂不支持实时检查');
    expect(view.summary).toBe('未发现需要调整的项目，另有 1 项需要人工确认');
    expect(view.uncertain).toHaveLength(1);
    expect(view.uncertain[0]).toMatchObject({ label: '公文标题、正文', problem: '无法读取已保存的公文文件' });
    expect(view.passed.map(item => item.label)).toEqual(['纸张与页边距']);
  });

  it('keeps the numbering notice text as the problem line', () => {
    const notice = '有 2 段自动编号无法确认层级，请手动核对。';
    const view = buildLayoutView({ ...base, items: [saved('h1', 'unchecked', { observed: notice }), saved('body', 'unchecked', { observed: notice })] });
    expect(view.uncertain).toEqual([expect.objectContaining({ label: '一级标题（一、）、正文', problem: notice, current: null })]);
  });
});

describe('layout diagnostics', () => {
  it('keeps parsed numbers, ids and reasons only', () => {
    const report = liveReport('mismatch', 'mismatch');
    const result = JSON.stringify(layoutDiagnostics(report));
    for (const secret of ['第二段文字', '第五段文字', '宋体', '仿宋_GB2312', '黑体']) expect(result).not.toContain(secret);
    expect(layoutDiagnostics(report)).toMatchObject({
      source: 'live',
      live: {
        fields: { 'live-font': { good: 10, bad: 2, unknown: 0, tableSkipped: 3 } },
        state: { checked: 12, reused: 30, empty: 2, hiddenChars: 0, readMs: 4, idle: true },
        pagination: { sections: 1, pages: 2, stablePages: 2, columns: 1, gridPt: 15.6, blankSpacing: 0 },
        keep: { keepNext: 0, keepLines: 0, pageBreakBefore: 0 },
        sections: { sections: 1, bad: 0, unknown: 0 },
      },
    });
    expect(layoutDiagnostics(null)).toBeNull();
  });

  it('records why the live path is unavailable as a fixed code', () => {
    const report: LayoutReport = { ...base, items: [{ id: 'live-state', label: '当前编辑器格式', expected: 'x',
      observed: '读取期间格式发生变化，请重新检查', status: 'unchecked', source: 'live-editor' }] };
    expect(layoutDiagnostics(report)).toMatchObject({ source: 'saved', liveUnavailable: 'changed-format', live: null });
  });
});
