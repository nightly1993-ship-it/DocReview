import { describe, expect, it } from 'vitest';

import type {
  ParagraphPlan,
  ParagraphSnapshot,
  SimulationResult,
  StyleRun,
  StyleTarget,
} from '../../experiments/layout-batching/src/style-run-plan';
import {
  ALL_TARGET_FIELDS,
  assertSameFinalFormat,
  guardPassed,
  isValidSnapshot,
  planStyleRuns,
  simulateGrouped,
  simulatePerParagraph,
  targetFieldCount,
} from '../../experiments/layout-batching/src/style-run-plan';

const BODY_TARGET: StyleTarget = {
  fontName: '仿宋_GB2312',
  nameFarEast: '仿宋_GB2312',
  size: 16,
  fontSpacing: 0,
  fontScaling: 100,
  alignment: 3,
  characterFirstLineIndent: 2,
  fixedLineSpacing: 28,
  spaceBeforeAuto: 0,
  spaceAfterAuto: 0,
  lineUnitBefore: 0,
  lineUnitAfter: 0,
  spaceBefore: 0,
  spaceAfter: 0,
  paragraphSpacing: 0,
  widowControl: false,
};

interface BodyOverrides {
  role?: ParagraphPlan['role'];
  text?: string;
  tableConfirmed?: boolean;
  needsTextWrite?: boolean;
  fullParagraph?: boolean;
  expected?: Partial<ParagraphSnapshot>;
  /** null = 复读缺失（未知）；缺省 = 与期望一致；其余为真实不同的 current。 */
  current?: ParagraphSnapshot | null;
  target?: Partial<StyleTarget>;
}

/** start 显式传入，便于构造严格连续（prev.end === next.start）或带缺口的序列。 */
const bodyPlan = (
  index: number,
  start: number,
  overrides: BodyOverrides = {},
): ParagraphPlan => {
  const text = overrides.text ?? `正文第${index}段。`;
  const expected: ParagraphSnapshot = {
    start: overrides.expected?.start ?? start,
    end: overrides.expected?.end ?? start + text.length,
    rawText: overrides.expected?.rawText ?? text,
  };
  return {
    index,
    role: overrides.role ?? 'body',
    text,
    tableConfirmed: overrides.tableConfirmed ?? true,
    needsTextWrite: overrides.needsTextWrite ?? false,
    fullParagraph: overrides.fullParagraph ?? true,
    expected,
    ...(overrides.current === null
      ? {}
      : { current: overrides.current ?? { ...expected } }),
    target: { ...BODY_TARGET, ...overrides.target },
  };
};

const expectSingle = (
  run: StyleRun | undefined,
  index: number,
  reason: string,
): void => {
  expect(run).toMatchObject({ kind: 'single', index, reason });
};

const expectRun = (run: StyleRun | undefined, from: number, to: number): void => {
  expect(run).toMatchObject({ kind: 'run', from, to });
};

/** 构造 n 个严格连续（offset 无缺口）的正文计划。 */
const contiguousBodies = (count: number): ParagraphPlan[] => {
  const plans: ParagraphPlan[] = [];
  let start = 0;
  for (let index = 1; index <= count; index += 1) {
    const plan = bodyPlan(index, start);
    start = plan.expected.end;
    plans.push(plan);
  }
  return plans;
};

describe('写前守卫（expected/current 快照）', () => {
  it('passes only when fullParagraph is confirmed and current strictly equals expected', () => {
    const plan = bodyPlan(1, 0);
    expect(guardPassed(plan)).toBe(true);

    expect(guardPassed(bodyPlan(1, 0, { fullParagraph: false }))).toBe(false);
    expect(guardPassed(bodyPlan(1, 0, { current: null }))).toBe(false);
    expect(
      guardPassed(
        bodyPlan(1, 0, { current: { start: 1, end: 7, rawText: '正文第1段。' } }),
      ),
    ).toBe(false);
    expect(
      guardPassed(
        bodyPlan(1, 0, { current: { start: 0, end: 8, rawText: '正文第1段。' } }),
      ),
    ).toBe(false);
    expect(
      guardPassed(
        bodyPlan(1, 0, { current: { start: 0, end: 7, rawText: '正文被改。' } }),
      ),
    ).toBe(false);
  });

  it('validates snapshot bounds as non-negative integers with end > start', () => {
    expect(isValidSnapshot({ start: 0, end: 7, rawText: '正文第1段。' })).toBe(true);
    expect(isValidSnapshot({ start: -1, end: 6, rawText: 'x' })).toBe(false);
    expect(isValidSnapshot({ start: 0, end: 0, rawText: 'x' })).toBe(false);
    expect(isValidSnapshot({ start: 3, end: 2, rawText: 'x' })).toBe(false);
    expect(isValidSnapshot({ start: 0.5, end: 3, rawText: 'x' })).toBe(false);
    // 非整数边界经由计划守卫一概断组。
    const partial = bodyPlan(1, 0, { expected: { start: 0.5, end: 7.5 } });
    expect(guardPassed(partial)).toBe(false);
    expect(planStyleRuns([bodyPlan(1, 0), partial, bodyPlan(3, 12)])).toEqual([
      { kind: 'single', index: 1, reason: 'run-start' },
      { kind: 'skip', index: 1, reason: 'guard-failed' },
      { kind: 'single', index: 3, reason: 'run-start' },
    ]);
  });
});

describe('planStyleRuns（第二阶段组写计划）', () => {
  it('merges consecutive confirmed body paragraphs with identical targets into one run', () => {
    const runs = planStyleRuns(contiguousBodies(4));
    expect(runs).toHaveLength(1);
    expectRun(runs[0], 1, 4);
  });

  it('keeps recipient, title, date, and headings out of any run', () => {
    const runs = planStyleRuns([
      bodyPlan(1, 0, { role: 'title', text: '关于年度工作的通知', target: { alignment: 1, characterFirstLineIndent: 0, firstLineIndent: 0, size: 22, fontName: '方正小标宋简体', nameFarEast: '方正小标宋简体' } }),
      bodyPlan(2, 9, { role: 'recipient', text: '各有关单位：', target: { alignment: 0, characterFirstLineIndent: 0, firstLineIndent: 0 } }),
      bodyPlan(3, 15),
      bodyPlan(4, 21),
      bodyPlan(5, 27, { role: 'heading', text: '一、总体要求', target: { fontName: '黑体', nameFarEast: '黑体', alignment: 0 } }),
      bodyPlan(6, 33),
      bodyPlan(7, 39),
      bodyPlan(8, 45, { role: 'date', text: '2026年9月1日', target: { alignment: 2, characterFirstLineIndent: 0, firstLineIndent: 0 } }),
    ]);
    expect(runs).toHaveLength(6);
    expectSingle(runs[0], 1, 'role-not-body');
    expectSingle(runs[1], 2, 'role-not-body');
    expectRun(runs[2], 3, 4);
    expectSingle(runs[3], 5, 'role-not-body');
    expectRun(runs[4], 6, 7);
    expectSingle(runs[5], 8, 'role-not-body');
  });

  it('never merges across an index gap left by a blank paragraph', () => {
    // 空段占位（index 3 无计划）：两侧正文即使目标相同也必须断组。
    const runs = planStyleRuns([bodyPlan(2, 0), bodyPlan(4, 6), bodyPlan(5, 12)]);
    expect(runs).toHaveLength(2);
    expectSingle(runs[0], 2, 'run-start');
    expectRun(runs[1], 4, 5);
  });

  it('never merges when snapshot offsets are not strictly contiguous', () => {
    // index 相邻但 prev.end !== next.start（严格连续缺口）→ 断组。
    const runs = planStyleRuns([bodyPlan(1, 0), bodyPlan(2, 8), bodyPlan(3, 15)]);
    expect(runs).toHaveLength(3);
    expectSingle(runs[0], 1, 'run-start');
    expectSingle(runs[1], 2, 'run-start');
    expectSingle(runs[2], 3, 'run-start');
  });

  it('does not merge the same font when alignment or indent differs', () => {
    const sameFontDifferentAlignment = planStyleRuns([
      bodyPlan(1, 0),
      bodyPlan(2, 6, { target: { alignment: 0 } }),
      bodyPlan(3, 12),
    ]);
    expect(sameFontDifferentAlignment).toHaveLength(3);
    expectSingle(sameFontDifferentAlignment[0], 1, 'run-start');
    expectSingle(sameFontDifferentAlignment[1], 2, 'run-start');
    expectSingle(sameFontDifferentAlignment[2], 3, 'run-start');

    const sameFontDifferentIndent = planStyleRuns([
      bodyPlan(1, 0),
      bodyPlan(2, 6, { target: { characterFirstLineIndent: 0, firstLineIndent: 0 } }),
    ]);
    expect(sameFontDifferentIndent).toHaveLength(2);
    expectSingle(sameFontDifferentIndent[0], 1, 'run-start');
    expectSingle(sameFontDifferentIndent[1], 2, 'run-start');
  });

  it('does not merge the same font when font spacing, scaling, spacing fields, or widow control differ', () => {
    const cases: Array<Partial<StyleTarget>> = [
      { fontSpacing: 20 },
      { fontScaling: 90 },
      { fixedLineSpacing: 30 },
      { spaceBefore: 6 },
      { spaceAfter: 6 },
      { spaceBeforeAuto: 1 },
      { lineUnitBefore: 1 },
      { paragraphSpacing: 3 },
      { widowControl: true },
      { nameFarEast: '宋体' },
      { size: 14 },
    ];
    for (const target of cases) {
      const runs = planStyleRuns([bodyPlan(1, 0), bodyPlan(2, 6, { target })]);
      expect(runs, `字段差异应断组: ${JSON.stringify(target)}`).toHaveLength(2);
      expectSingle(runs[0], 1, 'run-start');
      expectSingle(runs[1], 2, 'run-start');
    }
  });

  it('breaks runs for unconfirmed tables and pending text writes', () => {
    const runs = planStyleRuns([
      bodyPlan(1, 0),
      bodyPlan(2, 6, { tableConfirmed: false }),
      bodyPlan(3, 12),
      bodyPlan(4, 18),
      bodyPlan(5, 24, { needsTextWrite: true, text: '　　段首空格待删。' }),
      bodyPlan(6, 33),
    ]);
    expect(runs).toHaveLength(5);
    expectSingle(runs[0], 1, 'run-start');
    expect(runs[1]).toMatchObject({ kind: 'skip', index: 2, reason: 'table-unconfirmed' });
    expectRun(runs[2], 3, 4);
    expect(runs[3]).toMatchObject({ kind: 'pending-single', index: 5, reason: 'needs-text-write' });
    expectSingle(runs[4], 6, 'run-start');
  });

  it('skips instead of single-writing when the re-read snapshot differs (start/end/rawText)', () => {
    const runs = planStyleRuns([
      bodyPlan(1, 0),
      bodyPlan(2, 6, { current: { start: 7, end: 13, rawText: '正文第2段。' } }),
      bodyPlan(3, 12),
      bodyPlan(4, 18, { current: { start: 18, end: 23, rawText: '正文第4段。' } }),
      bodyPlan(5, 24, { current: { start: 24, end: 30, rawText: '正文已被用户修改。' } }),
      bodyPlan(6, 30),
    ]);
    expect(runs).toHaveLength(6);
    expectSingle(runs[0], 1, 'run-start');
    expect(runs[1]).toMatchObject({ kind: 'skip', index: 2, reason: 'guard-failed' });
    expectSingle(runs[2], 3, 'run-start');
    expect(runs[3]).toMatchObject({ kind: 'skip', index: 4, reason: 'guard-failed' });
    expect(runs[4]).toMatchObject({ kind: 'skip', index: 5, reason: 'guard-failed' });
    expectSingle(runs[5], 6, 'run-start');
  });

  it('skips partial paragraphs and unknown re-reads even with matching snapshots', () => {
    const runs = planStyleRuns([
      bodyPlan(1, 0),
      bodyPlan(2, 6, { fullParagraph: false }),
      bodyPlan(3, 12, { current: null }),
      bodyPlan(4, 18),
    ]);
    expect(runs).toHaveLength(4);
    expectSingle(runs[0], 1, 'run-start');
    expect(runs[1]).toMatchObject({ kind: 'skip', index: 2, reason: 'guard-failed' });
    expect(runs[2]).toMatchObject({ kind: 'skip', index: 3, reason: 'guard-failed' });
    expectSingle(runs[3], 4, 'run-start');
  });
});

describe('逐段与组写离线对照', () => {
  const plans: ParagraphPlan[] = [
    bodyPlan(1, 0, { role: 'title', text: '关于年度工作的通知', target: { fontName: '方正小标宋简体', nameFarEast: '方正小标宋简体', size: 22, alignment: 1, characterFirstLineIndent: 0, firstLineIndent: 0 } }),
    bodyPlan(2, 9, { role: 'recipient', text: '各有关单位：', target: { alignment: 0, characterFirstLineIndent: 0, firstLineIndent: 0 } }),
    bodyPlan(3, 15),
    bodyPlan(4, 21),
    bodyPlan(5, 27),
    bodyPlan(6, 33, { needsTextWrite: true }),
    bodyPlan(7, 39),
    bodyPlan(8, 45, { role: 'heading', text: '一、总体要求', target: { fontName: '黑体', nameFarEast: '黑体', alignment: 0 } }),
    bodyPlan(9, 51),
    bodyPlan(10, 57),
    bodyPlan(11, 64),
    bodyPlan(12, 71, { role: 'date', text: '2026年9月1日', target: { alignment: 2, characterFirstLineIndent: 0, firstLineIndent: 0 } }),
  ];

  const perParagraph: SimulationResult = simulatePerParagraph(plans);
  const grouped: SimulationResult = simulateGrouped(plans);
  const runs = planStyleRuns(plans);
  const byIndex = new Map(plans.map((plan) => [plan.index, plan]));

  it('produces exactly the same final format as the per-paragraph baseline', () => {
    expect(grouped.written.size).toBe(plans.length);
    expect(perParagraph.written.size).toBe(plans.length);
    expect(() => assertSameFinalFormat(perParagraph, grouped)).not.toThrow();
  });

  it('matches the whole finalFormats map and written set under strict deep equality', () => {
    // 不只逐字段 getter：整张 Map/Set 深严格相等（toStrictEqual 才能拒绝
    // 「用 undefined 属性凑形状一致」，可选字段缺省时整对象不带 key）。
    expect(grouped.written).toStrictEqual(perParagraph.written);
    expect(grouped.finalFormats).toStrictEqual(perParagraph.finalFormats);
    for (const [index, format] of perParagraph.finalFormats) {
      const mirror = grouped.finalFormats.get(index);
      expect(mirror).toBeDefined();
      expect(Object.keys(mirror ?? {}).sort()).toEqual(Object.keys(format).sort());
    }
  });

  it('reduces calls only by merging verified body runs', () => {
    const runMembers = runs.reduce(
      (sum, run) => sum + (run.kind === 'run' ? run.to - run.from + 1 : 0),
      0,
    );
    expect(grouped.styleWrites).toBe(runs.length);
    expect(grouped.styleWrites).toBeLessThan(perParagraph.styleWrites);
    expect(perParagraph.styleWrites).toBe(plans.length);
    expect(runMembers + (runs.length - runs.filter((run) => run.kind === 'run').length)).toBe(
      plans.length,
    );
    // 字段计数按每个目标实际字段数累计（可选 FirstLineIndent 只在 0 目标出现）。
    const expectedAssignments = runs.reduce((sum, run) => {
      if (run.kind === 'run') {
        const lead = byIndex.get(run.from);
        return lead === undefined ? sum : sum + targetFieldCount(lead.target);
      }
      if (run.kind === 'skip') return sum;
      const plan = byIndex.get(run.index);
      return plan === undefined ? sum : sum + targetFieldCount(plan.target);
    }, 0);
    expect(grouped.fieldAssignments).toBe(expectedAssignments);
    expect(grouped.fieldAssignments).toBeLessThan(perParagraph.fieldAssignments);
    expect(perParagraph.fieldAssignments).toBe(
      plans.reduce((sum, plan) => sum + targetFieldCount(plan.target), 0),
    );
  });

  it('keeps protected paragraphs as non-run entries in the simulated plan', () => {
    const nonRuns = runs.filter((run) => run.kind !== 'run');
    expect(nonRuns.map((run) => ('index' in run ? run.index : -1))).toEqual([
      1, 2, 6, 7, 8, 12,
    ]);
    expect(nonRuns[2]).toMatchObject({ kind: 'pending-single', reason: 'needs-text-write' });
  });
});

describe('守卫失败与未确认段在两种模拟中同样跳过', () => {
  it('never writes a changed or unknown range in either simulation', () => {
    const plans = [
      bodyPlan(1, 0),
      bodyPlan(2, 6, { current: { start: 7, end: 13, rawText: '正文第2段。' } }),
      bodyPlan(3, 12, { current: null }),
      bodyPlan(4, 18, { tableConfirmed: false }),
      bodyPlan(5, 24, { fullParagraph: false }),
      bodyPlan(6, 30),
    ];
    const per = simulatePerParagraph(plans);
    const grouped = simulateGrouped(plans);
    for (const index of [2, 3, 4, 5]) {
      expect(per.written.has(index)).toBe(false);
      expect(grouped.written.has(index)).toBe(false);
    }
    expect(per.written.size).toBe(2);
    expect(grouped.written.size).toBe(2);
    expect(() => assertSameFinalFormat(per, grouped)).not.toThrow();
  });

  it('still writes a guarded pending-single (needsTextWrite) identically in both simulations', () => {
    const plans = [
      bodyPlan(1, 0, { needsTextWrite: true, text: '　　段首空格待删。' }),
      bodyPlan(2, 9),
    ];
    const per = simulatePerParagraph(plans);
    const grouped = simulateGrouped(plans);
    expect(per.written.size).toBe(2);
    expect(grouped.written.size).toBe(2);
    expect(() => assertSameFinalFormat(per, grouped)).not.toThrow();
    expect(grouped.styleWrites).toBe(per.styleWrites);
  });
});

describe('非正文段的表格未确认同样失败关闭', () => {
  it('skips unconfirmed-table title/recipient/date as table-unconfirmed in the plan and in both simulations', () => {
    const plans = [
      bodyPlan(1, 0, {
        role: 'title',
        text: '关于年度工作的通知',
        tableConfirmed: false,
        target: { fontName: '方正小标宋简体', nameFarEast: '方正小标宋简体', size: 22, alignment: 1, characterFirstLineIndent: 0, firstLineIndent: 0 },
      }),
      bodyPlan(2, 9, {
        role: 'recipient',
        text: '各有关单位：',
        tableConfirmed: false,
        target: { alignment: 0, characterFirstLineIndent: 0, firstLineIndent: 0 },
      }),
      bodyPlan(3, 15, {
        role: 'date',
        text: '2026年9月1日',
        tableConfirmed: false,
        target: { alignment: 2, characterFirstLineIndent: 0, firstLineIndent: 0 },
      }),
    ];
    // 计划层：未确认表格先于角色判断 → skip（不是 role-not-body 单写）。
    const runs = planStyleRuns(plans);
    expect(runs).toHaveLength(3);
    for (const run of runs) {
      expect(run).toMatchObject({ kind: 'skip', reason: 'table-unconfirmed' });
    }
    // 模拟层：逐段与组写覆盖一致——都跳过、都不写、格式集合为空。
    const per = simulatePerParagraph(plans);
    const grouped = simulateGrouped(plans);
    expect(per.written.size).toBe(0);
    expect(grouped.written.size).toBe(0);
    expect(grouped.written).toStrictEqual(per.written);
    expect(grouped.finalFormats).toStrictEqual(per.finalFormats);
    expect(() => assertSameFinalFormat(per, grouped)).not.toThrow();
  });
});

describe('统一字段列表', () => {
  it('covers every engine writeStyle field and computes counts without hardcoding', () => {
    expect([...ALL_TARGET_FIELDS].sort()).toEqual(
      [
        'fontName',
        'nameFarEast',
        'size',
        'fontSpacing',
        'fontScaling',
        'alignment',
        'characterFirstLineIndent',
        'firstLineIndent',
        'fixedLineSpacing',
        'spaceBeforeAuto',
        'spaceAfterAuto',
        'lineUnitBefore',
        'lineUnitAfter',
        'spaceBefore',
        'spaceAfter',
        'paragraphSpacing',
        'widowControl',
      ].sort(),
    );
    expect(targetFieldCount(BODY_TARGET)).toBe(16);
    expect(
      targetFieldCount({ ...BODY_TARGET, characterFirstLineIndent: 0, firstLineIndent: 0 }),
    ).toBe(17);
  });
});
