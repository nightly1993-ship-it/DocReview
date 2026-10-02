/**
 * 第二阶段离线原型：同样式连续正文段的组写计划与逐段/分组对照模拟。
 *
 * 纯内存、纯合成数据：不读取 OA、不调用 WPS、不写 DOCX、没有任何网络或
 * 浏览器依赖；正式引擎（src/wps/one-shot-layout-apply.ts）不 import 本文件，
 * 本文件也不 import 任何产品代码。本原型只做第二阶段验证：回答「哪些段落
 * 在什么保护条件下可以合并成一次组写」，以及「组写与逐段的最终格式是否
 * 完全一致、调用次数是否真的减少」。
 *
 * 分组合并条件（全部满足才并入同一组，任一不满足即断组）：
 * 1. 只合并 `role === 'body'` 的正文段（标题/主送/四级标题/日期一律单写）；
 * 2. 全部目标字段（双字体名/字号/字体字距/缩放/对齐/字符首行缩进/可选
 *    FirstLineIndent/固定行距/段前段后自动/行单位段距/磅值段距/段落
 *    spacing/孤行控制）完全相同；
 * 3. 写前守卫通过：`fullParagraph === true`（非 partial 边界）、expected
 *    边界为非负整数且 end>start、current 复读快照存在且 start/end/rawText
 *    与 expected 严格相等（未知/partial/任何变化都断组）；
 * 4. 已确认不在表格内（`tableConfirmed`，未确认 → skip，两种模拟都不写）；
 * 5. 该段不需要 Text 写（needsTextWrite → 待独立处理的单写计划；本原型
 *    不模拟 Text 写本身，只按单写计入样式调用）；
 * 6. 文档位置严格连续：index 相邻（prev.index+1）且 prev.expected.end ===
 *    next.expected.start（空段/表格段造成的缺口即断组）。
 *
 * 守卫不通过（未知/partial/边界或原文变化）的段在两种模拟中同样跳过：
 * 绝不模拟「向未知或已变化的旧范围成功单写」。
 */

/** 段落目标样式。所有字段都参与相等比较，任何字段不同都断组。 */
export interface StyleTarget {
  /** Font.Name（西文名）。 */
  fontName: string;
  /** Font.NameFarEast（中文名）。 */
  nameFarEast: string;
  /** Font.Size（磅）。 */
  size: number;
  /** Font.Spacing（字符间距，磅）。 */
  fontSpacing: number;
  /** Font.Scaling（字符缩放百分比）。 */
  fontScaling: number;
  /** 对齐属性值（0 左 / 1 中 / 2 右 / 3 两端），与引擎 PROPERTY_ALIGNMENT 对齐。 */
  alignment: number;
  /** CharacterUnitFirstLineIndent（首行缩进字符数）：正文 2，标题/主送/日期 0。 */
  characterFirstLineIndent: number;
  /** 可选 FirstLineIndent（磅）：与引擎一致，仅当目标缩进为 0 时出现。 */
  firstLineIndent?: number;
  /** 固定行距（磅）。 */
  fixedLineSpacing: number;
  spaceBeforeAuto: number;
  spaceAfterAuto: number;
  lineUnitBefore: number;
  lineUnitAfter: number;
  /** 段前/段后（磅）。 */
  spaceBefore: number;
  spaceAfter: number;
  /** ParagraphFormat.Spacing（段落间距，磅）。 */
  paragraphSpacing: number;
  /** 孤行控制。 */
  widowControl: boolean;
}

/**
 * 参与相等比较/写入/计数的字段列表（单一事实来源）。
 * `firstLineIndent` 是可选字段：只在目标为 0 时写，字段计数按目标实际计算。
 */
const REQUIRED_TARGET_FIELDS = [
  'fontName',
  'nameFarEast',
  'size',
  'fontSpacing',
  'fontScaling',
  'alignment',
  'characterFirstLineIndent',
  'fixedLineSpacing',
  'spaceBeforeAuto',
  'spaceAfterAuto',
  'lineUnitBefore',
  'lineUnitAfter',
  'spaceBefore',
  'spaceAfter',
  'paragraphSpacing',
  'widowControl',
] as const satisfies readonly (keyof StyleTarget)[];

export const ALL_TARGET_FIELDS = [
  ...REQUIRED_TARGET_FIELDS,
  'firstLineIndent',
] as const satisfies readonly (keyof StyleTarget)[];

export type StyleTargetField = (typeof ALL_TARGET_FIELDS)[number];

/** 一次样式写字段赋值次数：16 个必备字段 + 可选 FirstLineIndent（仅 0 目标）。 */
export function targetFieldCount(target: StyleTarget): number {
  return target.firstLineIndent === undefined
    ? REQUIRED_TARGET_FIELDS.length
    : ALL_TARGET_FIELDS.length;
}

/** 段落角色；只有 `body` 可进入合并候选。 */
export type ParagraphRole = 'title' | 'recipient' | 'heading' | 'body' | 'date';

/** 段落边界与原文快照；守卫按严格相等比较。 */
export interface ParagraphSnapshot {
  /** 文档内起始位置（非负整数）。 */
  start: number;
  /** 文档内结束位置（整数，必须 > start）。 */
  end: number;
  /** 段落原文（含段标语义，按严格相等比较）。 */
  rawText: string;
}

/** 单段目标计划（由离线计划器从合成公文构造，字段语义与引擎对齐）。 */
export interface ParagraphPlan {
  /** 1 起始的文档位置（含空段占位，保证连续性可判定）。 */
  index: number;
  role: ParagraphRole;
  /** 合成段落文本（仅用于演示/守卫语义，不保留任何 OA 内容）。 */
  text: string;
  /** 已确认不在表格内；false = 未确认（缺 docx 前缀确认），一律 skip。 */
  tableConfirmed: boolean;
  /** 该段是否还需要 Text 写（删空格/插段标）；true → 待独立处理的单写计划。 */
  needsTextWrite: boolean;
  /** 该段已确认完整（非 partial 边界）；false 一律断组。 */
  fullParagraph: boolean;
  /** 写入前确认的期望快照（必须有效：边界非负整数且 end>start）。 */
  expected: ParagraphSnapshot;
  /** 写入时复读到的当前快照；缺失（无法复读）视为守卫不通过。 */
  current?: ParagraphSnapshot;
  target: StyleTarget;
}

/** 快照有效性：边界为非负整数、end>start、rawText 是字符串。 */
export function isValidSnapshot(snapshot: ParagraphSnapshot): boolean {
  return (
    Number.isInteger(snapshot.start) &&
    snapshot.start >= 0 &&
    Number.isInteger(snapshot.end) &&
    snapshot.end > snapshot.start &&
    typeof snapshot.rawText === 'string'
  );
}

/**
 * 写前守卫：fullParagraph 已确认、expected 有效、current 存在且
 * start/end/rawText 与 expected 严格相等（未知/partial/任何变化都不过）。
 */
export function guardPassed(plan: ParagraphPlan): boolean {
  if (plan.fullParagraph !== true) return false;
  if (!isValidSnapshot(plan.expected)) return false;
  if (plan.current === undefined) return false;
  return (
    plan.current.start === plan.expected.start &&
    plan.current.end === plan.expected.end &&
    plan.current.rawText === plan.expected.rawText
  );
}

/**
 * 组写计划中的一个条目：
 * - `run`：一段连续正文区间（含端点），一次组写；
 * - `single`：单写（无法合并的正文，或标题/主送/标题层级/日期）；
 * - `pending-single`：需要先做 Text 写的单写计划（本原型不模拟 Text 写）；
 * - `skip`：不写（表格未确认，或守卫不通过——绝不向未知/已变范围写）。
 */
export type StyleRun =
  | { kind: 'run'; from: number; to: number }
  | { kind: 'single'; index: number; reason: 'run-start' | 'role-not-body' }
  | { kind: 'pending-single'; index: number; reason: 'needs-text-write' }
  | {
      kind: 'skip';
      index: number;
      reason: 'table-unconfirmed' | 'guard-failed';
    };

/**
 * 把逐段目标计划折叠成组写计划。
 * 不满足合并资格的段按原因产出 `single`/`pending-single`/`skip`；
 * skip 段在两种模拟中同样不写，绝不跨保护边界组写。
 */
export function planStyleRuns(plans: readonly ParagraphPlan[]): StyleRun[] {
  const runs: StyleRun[] = [];
  let current: {
    from: number;
    to: number;
    target: StyleTarget;
    expectedEnd: number;
  } | undefined;
  const close = (): void => {
    if (current === undefined) return;
    runs.push(
      current.to > current.from
        ? { kind: 'run', from: current.from, to: current.to }
        : { kind: 'single', index: current.from, reason: 'run-start' },
    );
    current = undefined;
  };
  for (const plan of plans) {
    if (!eligibleForRun(plan)) {
      close();
      runs.push(classifyPlan(plan));
      continue;
    }
    const canJoin =
      current !== undefined &&
      plan.index === current.to + 1 &&
      plan.expected.start === current.expectedEnd &&
      sameTarget(plan.target, current.target);
    if (canJoin && current !== undefined) {
      current = {
        ...current,
        to: plan.index,
        expectedEnd: plan.expected.end,
      };
      continue;
    }
    close();
    current = {
      from: plan.index,
      to: plan.index,
      target: plan.target,
      expectedEnd: plan.expected.end,
    };
  }
  close();
  return runs;
}

/**
 * 该段的非合并计划（按失败关闭优先级排序）：守卫不通过一律 skip（无论
 * 角色）；其次表格未确认 skip（无论角色）；再次需要 Text 写挂起单写
 * （无论角色）；最后才是角色非正文单写。表格/Text 写判断先于角色，保证
 * 任何角色的未确认表格段在两种模拟中同样 skip，不出现「逐段跳过、组写
 * 却写入」的覆盖分叉。
 */
function classifyPlan(plan: ParagraphPlan): StyleRun {
  if (!guardPassed(plan)) {
    return { kind: 'skip', index: plan.index, reason: 'guard-failed' };
  }
  if (!plan.tableConfirmed) {
    return { kind: 'skip', index: plan.index, reason: 'table-unconfirmed' };
  }
  if (plan.needsTextWrite) {
    return {
      kind: 'pending-single',
      index: plan.index,
      reason: 'needs-text-write',
    };
  }
  if (plan.role !== 'body') {
    return { kind: 'single', index: plan.index, reason: 'role-not-body' };
  }
  return { kind: 'single', index: plan.index, reason: 'run-start' };
}

/** 单段是否具备进入（或新起）一个合并组的资格。 */
function eligibleForRun(plan: ParagraphPlan): boolean {
  return (
    plan.role === 'body' &&
    plan.tableConfirmed &&
    !plan.needsTextWrite &&
    guardPassed(plan)
  );
}

/** 全字段相等比较（直接遍历统一字段列表，不手写字段数）。 */
export function sameTarget(a: StyleTarget, b: StyleTarget): boolean {
  for (const field of ALL_TARGET_FIELDS) {
    if (a[field] !== b[field]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 离线模拟：逐段写 vs 组写
// ---------------------------------------------------------------------------

/** 模拟宿主里一个段落的最终格式状态（字段与 StyleTarget 一致）。 */
export type FinalFormat = StyleTarget;

export interface SimulationResult {
  /** 段落 index → 最终格式；两个模拟必须完全一致。 */
  readonly finalFormats: ReadonlyMap<number, FinalFormat>;
  /** 样式写次数：逐段 = 可写段数；组写 = 组数（单段也算一次）。 */
  readonly styleWrites: number;
  /** 字段赋值次数（按每个目标实际的 targetFieldCount 累计，不硬编码）。 */
  readonly fieldAssignments: number;
  /** 被写入的段落 index 集合（两个模拟的覆盖集合必须一致）。 */
  readonly written: ReadonlySet<number>;
}

function writeTarget(format: FinalFormat, target: StyleTarget): void {
  const record = format as Record<StyleTargetField, StyleTarget[StyleTargetField]>;
  for (const field of ALL_TARGET_FIELDS) {
    const value = target[field];
    // 可选字段未提供（undefined）时不写：最终对象不带该 key，与组写按
    // 目标展开复制的形状一致，deepEqual 才能整对象相等。
    if (value !== undefined) {
      record[field] = value;
    }
  }
}

/**
 * 两种模拟共同遵守的跳过规则：表格未确认或守卫不通过的段绝不写入
 * （needsTextWrite 段守卫通过时仍按单写计入样式调用，Text 写不模拟）。
 */
function skippedInSimulation(plan: ParagraphPlan): boolean {
  return !plan.tableConfirmed || !guardPassed(plan);
}

/** 逐段基线：每个可写计划段各写一次；skip 段同样跳过。 */
export function simulatePerParagraph(
  plans: readonly ParagraphPlan[],
): SimulationResult {
  const finalFormats = new Map<number, FinalFormat>();
  const written = new Set<number>();
  let styleWrites = 0;
  let fieldAssignments = 0;
  for (const plan of plans) {
    if (skippedInSimulation(plan)) continue;
    const format: FinalFormat = { ...plan.target };
    writeTarget(format, plan.target);
    finalFormats.set(plan.index, format);
    written.add(plan.index);
    styleWrites += 1;
    fieldAssignments += targetFieldCount(plan.target);
  }
  return { finalFormats, styleWrites, fieldAssignments, written };
}

/** 组写模拟：连续组合并为一次写；单写段逐段；skip 段不写。 */
export function simulateGrouped(
  plans: readonly ParagraphPlan[],
): SimulationResult {
  const runs = planStyleRuns(plans);
  const byIndex = new Map<number, ParagraphPlan>();
  for (const plan of plans) byIndex.set(plan.index, plan);
  const finalFormats = new Map<number, FinalFormat>();
  const written = new Set<number>();
  let styleWrites = 0;
  let fieldAssignments = 0;
  for (const run of runs) {
    if (run.kind === 'skip') continue;
    if (run.kind === 'run') {
      const lead = byIndex.get(run.from);
      if (lead === undefined) continue;
      // 组写：整个连续 Range 只发生一次字段赋值，组内每段落同一目标。
      for (let index = run.from; index <= run.to; index += 1) {
        finalFormats.set(index, { ...lead.target });
        written.add(index);
      }
      styleWrites += 1;
      fieldAssignments += targetFieldCount(lead.target);
      continue;
    }
    const plan = byIndex.get(run.index);
    if (plan === undefined) continue;
    const format: FinalFormat = { ...plan.target };
    writeTarget(format, plan.target);
    finalFormats.set(plan.index, format);
    written.add(plan.index);
    styleWrites += 1;
    fieldAssignments += targetFieldCount(plan.target);
  }
  return { finalFormats, styleWrites, fieldAssignments, written };
}

/** 断言两个模拟的覆盖集合与最终格式完全一致；不一致抛出并带差异说明。 */
export function assertSameFinalFormat(
  perParagraph: SimulationResult,
  grouped: SimulationResult,
): void {
  if (perParagraph.written.size !== grouped.written.size) {
    throw new Error(
      `覆盖段数不一致: 逐段 ${perParagraph.written.size} vs 组写 ${grouped.written.size}`,
    );
  }
  for (const index of perParagraph.written) {
    if (!grouped.written.has(index)) {
      throw new Error(`组写漏写段落 ${index}`);
    }
    const a = perParagraph.finalFormats.get(index);
    const b = grouped.finalFormats.get(index);
    if (a === undefined || b === undefined) {
      throw new Error(`段落 ${index} 缺少最终格式`);
    }
    for (const field of ALL_TARGET_FIELDS) {
      if (a[field] !== b[field]) {
        throw new Error(
          `段落 ${index} 字段 ${field} 不一致: 逐段 ${String(a[field])} vs 组写 ${String(b[field])}`,
        );
      }
    }
  }
}
