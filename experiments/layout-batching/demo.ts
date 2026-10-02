/**
 * 第二阶段离线对照演示：合成公文 → 逐段目标计划 → 组写计划 → 两种模拟。
 *
 * 运行：node experiments/layout-batching/demo.ts
 * 无网络、无 WPS/OA、无文件写出；数据全部为合成文本，不含任何 OA 正文。
 */

import type {
  ParagraphPlan,
  ParagraphSnapshot,
  SimulationResult,
  StyleRun,
  StyleTarget,
} from './src/style-run-plan.ts';
import {
  assertSameFinalFormat,
  planStyleRuns,
  simulateGrouped,
  simulatePerParagraph,
  targetFieldCount,
} from './src/style-run-plan.ts';

const BODY_TARGET: StyleTarget = {
  fontName: '仿宋_GB2312',
  nameFarEast: '仿宋_GB2312',
  size: 16,
  fontSpacing: 0,
  fontScaling: 100,
  alignment: 3,
  characterFirstLineIndent: 2,
  // 正文 2 字缩进：无 FirstLineIndent 双写（该可选字段只在 0 目标出现）。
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

/** 目标为 0 缩进的段（标题/主送/日期）：带可选 FirstLineIndent=0 双写。 */
const ZERO_INDENT_TARGET: StyleTarget = {
  ...BODY_TARGET,
  characterFirstLineIndent: 0,
  firstLineIndent: 0,
};

interface Entry {
  /** 合成文档位置（空段也占位）。 */
  index: number;
  label: string;
  /** 计划除 index/expected/current 外的字段；缺失表示空段（不产出计划）。 */
  plan?: Omit<ParagraphPlan, 'index' | 'expected' | 'current'> & {
    /** 复读快照；缺省与期望一致（模拟宿主未改动）。 */
    current?: ParagraphSnapshot;
  };
}

/** 合成公文：覆盖标题/主送/空段/四级标题/连续正文/需改字正文/日期等边界。 */
const ENTRIES: readonly Entry[] = [
  { index: 1, label: '标题', plan: { role: 'title', text: '关于进一步加强全区安全生产工作的通知', tableConfirmed: true, needsTextWrite: false, fullParagraph: true, target: { ...ZERO_INDENT_TARGET, fontName: '方正小标宋简体', nameFarEast: '方正小标宋简体', size: 22, alignment: 1 } } },
  { index: 2, label: '主送', plan: { role: 'recipient', text: '各街道办事处、各有关单位：', tableConfirmed: true, needsTextWrite: false, fullParagraph: true, target: { ...ZERO_INDENT_TARGET, alignment: 0 } } },
  { index: 3, label: '空段' },
  { index: 4, label: '一级标题', plan: { role: 'heading', text: '一、总体要求', tableConfirmed: true, needsTextWrite: false, fullParagraph: true, target: { ...BODY_TARGET, fontName: '黑体', nameFarEast: '黑体', alignment: 0 } } },
  { index: 5, label: '正文', plan: { ...body('坚持人民至上、生命至上，统筹发展和安全。'), } },
  { index: 6, label: '正文', plan: body('全面落实安全生产责任制，压实各方责任。') },
  { index: 7, label: '正文', plan: body('深化重点行业领域专项整治，坚决防范遏制事故。') },
  { index: 8, label: '正文', plan: body('健全风险分级管控和隐患排查治理双重预防机制。') },
  { index: 9, label: '正文', plan: body('提升本质安全水平，为高质量发展提供安全保障。') },
  // 需要先删除段首空格（Text 写）→ 待独立处理的单写计划，并断开两侧正文组。
  { index: 10, label: '正文(需改字)', plan: { ...body('　　此外要加强宣传教育。'), needsTextWrite: true } },
  { index: 11, label: '正文', plan: body('各部门要按照职责分工抓好贯彻落实。') },
  { index: 12, label: '正文', plan: body('建立定期调度和通报制度，确保各项任务落地。') },
  { index: 13, label: '正文', plan: body('强化督导检查，对落实不力的严肃问责。') },
  { index: 14, label: '正文', plan: body('工作进展情况请及时报送区安委会办公室。') },
  { index: 15, label: '二级标题', plan: { role: 'heading', text: '（一）加强组织领导', tableConfirmed: true, needsTextWrite: false, fullParagraph: true, target: { ...BODY_TARGET, fontName: '楷体_GB2312', nameFarEast: '楷体_GB2312', alignment: 0 } } },
  { index: 16, label: '正文', plan: body('各单位主要负责同志要亲自研究部署安全生产工作。') },
  { index: 17, label: '正文', plan: body('分管负责同志要具体抓、抓具体，形成工作合力。') },
  { index: 18, label: '正文', plan: body('健全安全生产工作机构，配齐配强工作人员。') },
  { index: 19, label: '成文日期', plan: { role: 'date', text: '2026年9月1日', tableConfirmed: true, needsTextWrite: false, fullParagraph: true, target: { ...ZERO_INDENT_TARGET, alignment: 2 } } },
];

function body(text: string): Entry['plan'] & object {
  return {
    role: 'body',
    text,
    tableConfirmed: true,
    needsTextWrite: false,
    fullParagraph: true,
    target: BODY_TARGET,
  } as NonNullable<Entry['plan']>;
}

/** 按合成文档顺序累积 offset，构造 expected 快照；current 缺省与期望一致。 */
const plans: ParagraphPlan[] = [];
let cursor = 0;
for (const entry of ENTRIES) {
  const plan = entry.plan;
  if (plan === undefined) {
    cursor += 1; // 空段占位一个段标
    continue;
  }
  const expected: ParagraphSnapshot = {
    start: cursor,
    end: cursor + plan.text.length,
    rawText: plan.text,
  };
  cursor = expected.end;
  plans.push({
    index: entry.index,
    ...plan,
    expected,
    current: plan.current ?? { ...expected },
  });
}

const runs: StyleRun[] = planStyleRuns(plans);
const perParagraph: SimulationResult = simulatePerParagraph(plans);
const grouped: SimulationResult = simulateGrouped(plans);

// 一致性硬校验：任何不一致直接抛错、退出码非 0。
assertSameFinalFormat(perParagraph, grouped);
if (grouped.written.size !== perParagraph.written.size) {
  throw new Error('组写覆盖段数与逐段不一致');
}

const bodyRunCount = runs.filter((run) => run.kind === 'run').length;
const mergedParagraphs = runs.reduce(
  (sum, run) => sum + (run.kind === 'run' ? run.to - run.from + 1 : 0),
  0,
);
const styleSaving = perParagraph.styleWrites - grouped.styleWrites;
const assignSaving = perParagraph.fieldAssignments - grouped.fieldAssignments;
const styleSavingPct = ((styleSaving / perParagraph.styleWrites) * 100).toFixed(1);
const assignSavingPct = ((assignSaving / perParagraph.fieldAssignments) * 100).toFixed(1);

console.log('=== 同样式连续正文组写 · 第二阶段离线对照 ===');
console.log(`合成文档段落: ${ENTRIES.length}（含空段 1）；目标计划: ${plans.length} 段`);
console.log(
  `组写计划: ${runs.length} 条（连续正文组 ${bodyRunCount} 条，覆盖 ${mergedParagraphs} 段；其余 ${runs.length - bodyRunCount} 条为单写/挂起单写）`,
);
console.log('--- 分组明细 ---');
for (const run of runs) {
  if (run.kind === 'run') {
    const members = ENTRIES.filter(
      (entry) => entry.index >= run.from && entry.index <= run.to,
    )
      .map((entry) => `${entry.index}`)
      .join(',');
    console.log(`  组写 [${run.from}..${run.to}] ← ${members}`);
  } else {
    const label = ENTRIES.find((entry) => entry.index === run.index)?.label ?? '?';
    console.log(`  ${run.kind} ${run.index}（${label}，原因: ${run.reason}）`);
  }
}
console.log('--- 调用次数对照 ---');
console.log(
  `逐段: 样式写 ${perParagraph.styleWrites} 次 / 字段赋值 ${perParagraph.fieldAssignments} 次（字段数按目标实际计算：正文 ${targetFieldCount(BODY_TARGET)}，0 缩进目标 ${targetFieldCount(ZERO_INDENT_TARGET)}）`,
);
console.log(
  `组写: 样式写 ${grouped.styleWrites} 次 / 字段赋值 ${grouped.fieldAssignments} 次`,
);
console.log(
  `节省: 样式写 -${styleSaving} 次（-${styleSavingPct}%），字段赋值 -${assignSaving} 次（-${assignSavingPct}%）`,
);
console.log(
  `最终格式: 逐段与组写在全部 ${grouped.written.size} 段上逐字段完全一致 ✓（断言见 assertSameFinalFormat）`,
);
