// 单段路径段距补写的行为测试：定向合成宿主 + 真实引擎。
//
// 2.1.24：仅真实暴露的段距成员可尝试写入；对象回读不是引擎/落盘证据。
// 全局样式写入已撤下，旧请求也不得修改共享样式（含表格的间接影响）。
// 合成宿主只证明调用与失败语义，真实结果须用户保存、刷新后复检。

import { describe, expect, it } from 'vitest';

import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

type SpacingChannel = 'normal' | 'throw' | 'silent' | 'throwRead' | 'absent';

interface SpacingHostMember {
  tag: string;
  text: string;
  start: number;
  end: number;
  font: Record<string, unknown>;
  pf: Record<string, unknown>;
  /** 本段段落 Range 两个 PF 层的 SpaceBefore/SpaceAfter 通道行为。 */
  spacingChannel: SpacingChannel;
}

interface SpacingHostOptions {
  /** ActiveDocument.Styles：Item(key) 返回带 ParagraphFormat 的样式对象。 */
  styles?: Record<string, Record<string, unknown>>;
  /** 段落 Range.Style：返回 { NameLocal|Name, ParagraphFormat } 的样式对象。 */
  paragraphStyle?: { name: string; state: Record<string, unknown> };
  /** Styles.Item 只接受数值枚举（模拟名称寻址失败、枚举寻址成功）。 */
  itemNumericOnly?: boolean;
  /** 单段文档级 Range（单成员跨度）的段距通道行为。 */
  singleDocSpacing?: SpacingChannel;
  /** 多成员组合 Range（组写）的段距通道行为。 */
  groupSpacing?: SpacingChannel;
  /** 组合 Range Text 多出文字（组写通道不可用 → 逐段兼容回退）。 */
  combinedTextOverflow?: boolean;
  /** ActiveDocument 不暴露 Range（文档级通道不可用）。 */
  noDocRange?: boolean;
}

export interface SpacingHost {
  api: unknown;
  members: SpacingHostMember[];
  /** 样式段距写入落点（name → 已写字段）。 */
  styleWrites: Map<string, Record<string, unknown>>;
}

function spacingLayer(
  member: SpacingHostMember,
  apply: (property: string, value: unknown) => void,
): Record<string, unknown> {
  const pf: Record<string, unknown> = {};
  const plain = (property: string): void => {
    Object.defineProperty(pf, property, {
      get: () => undefined,
      set: (value: unknown) => apply(property, value),
      enumerable: true,
      configurable: true,
    });
  };
  for (const property of [
    'CharacterUnitFirstLineIndent',
    'FirstLineIndent',
    'Alignment',
    'LineSpacing',
    'SpaceBeforeAuto',
    'SpaceAfterAuto',
    'LineUnitBefore',
    'LineUnitAfter',
    'Spacing',
    'WidowControl',
  ]) {
    if (member.spacingChannel === 'absent' && ['SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter', 'Spacing'].includes(property)) continue;
    plain(property);
  }
  for (const property of ['SpaceBefore', 'SpaceAfter']) {
    if (member.spacingChannel === 'absent') continue;
    Object.defineProperty(pf, property, {
      get: () => {
        if (member.spacingChannel === 'throwRead') {
          throw new Error(`fake member ${member.tag} ${property} unreadable`);
        }
        const state = member.pf[property];
        return typeof state === 'number' ? state : 5;
      },
      set: (value: unknown) => {
        if (member.spacingChannel === 'throw' || member.spacingChannel === 'throwRead') {
          throw new Error(`fake member ${member.tag} ${property} refused`);
        }
        if (member.spacingChannel === 'silent') return;
        apply(property, value);
      },
      enumerable: true,
      configurable: true,
    });
  }
  return pf;
}

function createSpacingHost(options: SpacingHostOptions): SpacingHost {
  const doc: Array<{ tag: string; text: string; spacingChannel: SpacingChannel }> = [
    { tag: 'title', text: '关于印发方案的通知\r', spacingChannel: 'normal' },
    { tag: 'blank', text: '\r', spacingChannel: 'normal' },
    { tag: 'recipient', text: '各有关单位：\r', spacingChannel: 'normal' },
    { tag: 'h2', text: '（一）总体要求\r', spacingChannel: 'normal' },
    { tag: 'body1', text: '正文内容第一段，用于验证。\r', spacingChannel: 'normal' },
    { tag: 'body2', text: '正文内容第二段，用于验证。\r', spacingChannel: 'normal' },
  ];
  const members: SpacingHostMember[] = doc.map((input) => ({
    tag: input.tag,
    text: input.text,
    spacingChannel: input.spacingChannel,
    start: 0,
    end: 0,
    font: { NameFarEast: '', Name: '', Size: 0, Spacing: 0, Scaling: 0 },
    pf: {},
  }));
  let cursor = 0;
  for (const member of members) {
    member.start = cursor;
    member.end = cursor + member.text.length;
    cursor = member.end;
  }

  const makeRange = (member: SpacingHostMember): Record<string, unknown> => {
    const range: Record<string, unknown> = {};
    Object.defineProperty(range, 'Text', { get: () => member.text, enumerable: true });
    Object.defineProperty(range, 'Start', { get: () => member.start, enumerable: true });
    Object.defineProperty(range, 'End', { get: () => member.end, enumerable: true });
    // This synthetic editor has no tables and says so (wdWithInTable = false).
    Object.defineProperty(range, 'Information', {
      value: (param: { Type?: unknown }) => (param?.Type === 12 ? false : undefined), enumerable: true,
    });
    Object.defineProperty(range, 'Font', { get: () => member.font, enumerable: true });
    const live = spacingLayer(member, (property, value) => {
      member.pf[property] = value;
    });
    const snapshot = spacingLayer(member, (property, value) => {
      member.pf[property] = value;
    });
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    Object.defineProperty(range, 'ParagraphFormat', { get: () => live, enumerable: true });
    if (paragraphStyleObject !== undefined) {
      Object.defineProperty(range, 'Style', {
        get: () => paragraphStyleObject,
        enumerable: true,
        configurable: true,
      });
    }
    return range;
  };

  const makeCombinedRange = (
    span: SpacingHostMember[],
    start: number,
    end: number,
  ): Record<string, unknown> | undefined => {
    if (span.length === 0) return undefined;
    const range: Record<string, unknown> = {};
    const overflow =
      options.combinedTextOverflow === true && span.length >= 2 ? '多出' : '';
    Object.defineProperty(range, 'Text', {
      get: () => span.map((member) => member.text).join('') + overflow,
      enumerable: true,
    });
    Object.defineProperty(range, 'Start', { get: () => start, enumerable: true });
    Object.defineProperty(range, 'End', { get: () => end, enumerable: true });
    const font: Record<string, unknown> = {};
    for (const property of ['NameFarEast', 'Name', 'Size', 'Spacing', 'Scaling']) {
      Object.defineProperty(font, property, {
        get: () => undefined,
        set: (value: unknown) => {
          for (const member of span) member.font[property] = value;
        },
        enumerable: true,
        configurable: true,
      });
    }
    Object.defineProperty(range, 'Font', { get: () => font, enumerable: true });
    const channel: SpacingChannel =
      span.length === 1
        ? (options.singleDocSpacing ?? 'normal')
        : (options.groupSpacing ?? 'normal');
    const buildLayer = (): Record<string, unknown> => {
      const pf: Record<string, unknown> = {};
      const apply = (property: string, value: unknown): void => {
        for (const member of span) member.pf[property] = value;
      };
      for (const property of [
        'CharacterUnitFirstLineIndent',
        'FirstLineIndent',
        'Alignment',
        'LineSpacing',
        'SpaceBeforeAuto',
        'SpaceAfterAuto',
        'LineUnitBefore',
        'LineUnitAfter',
        'Spacing',
        'WidowControl',
      ]) {
        if (channel === 'absent' && ['SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter', 'Spacing'].includes(property)) continue;
        Object.defineProperty(pf, property, {
          get: () => undefined,
          set: (value: unknown) => apply(property, value),
          enumerable: true,
          configurable: true,
        });
      }
      for (const property of ['SpaceBefore', 'SpaceAfter']) {
        if (channel === 'absent') continue;
        Object.defineProperty(pf, property, {
          get: () => {
            const state = span[0]?.pf[property];
            return typeof state === 'number' ? state : 5;
          },
          set: (value: unknown) => {
            if (channel === 'throw') {
              throw new Error(`fake doc ${property} refused`);
            }
            if (channel === 'silent') return;
            apply(property, value);
          },
          enumerable: true,
          configurable: true,
        });
      }
      return pf;
    };
    const live = buildLayer();
    const snapshot = buildLayer();
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    Object.defineProperty(range, 'ParagraphFormat', { get: () => live, enumerable: true });
    return range;
  };

  const paragraphs = {
    Item: (index: number): unknown => {
      const member = members[index - 1];
      return member === undefined ? undefined : { Range: makeRange(member) };
    },
    Count: members.length,
  };
  const activeDocument: Record<string, unknown> = {
    Content: { Paragraphs: paragraphs },
    Paragraphs: paragraphs,
    ...(options.noDocRange === true
      ? {}
      : {
          Range: (start: number, end: number): unknown => {
            const span = members.filter(
              (member) => member.start >= start && member.end <= end,
            );
            const first = span[0];
            const last = span[span.length - 1];
            if (first === undefined || last === undefined) return undefined;
            if (first.start !== start || last.end !== end) return undefined;
            return makeCombinedRange(span, start, end);
          },
        }),
  };
  const styleWrites = new Map<string, Record<string, unknown>>();
  const makeStyleObject = (
    state: Record<string, unknown>,
    label: string,
    name: string,
  ): Record<string, unknown> => {
    styleWrites.set(label, state);
    const pf: Record<string, unknown> = {};
    const define = (property: string): void => {
      Object.defineProperty(pf, property, {
        get: () => undefined,
        set: (value: unknown) => {
          state[property] = value;
        },
        enumerable: true,
        configurable: true,
      });
    };
    for (const property of [
      'SpaceBeforeAuto',
      'SpaceAfterAuto',
      'LineUnitBefore',
      'LineUnitAfter',
      'SpaceBefore',
      'SpaceAfter',
      'Spacing',
    ]) {
      define(property);
    }
    const snapshot = { ...pf };
    for (const property of Object.getOwnPropertyNames(pf)) {
      Object.defineProperty(
        snapshot,
        property,
        Object.getOwnPropertyDescriptor(pf, property)!,
      );
    }
    Object.defineProperty(pf, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    return { NameLocal: name, Name: name, ParagraphFormat: pf };
  };
  if (options.styles !== undefined) {
    const stylesHolder: Record<string, unknown> = {
      Item: (key: unknown): unknown => {
        const state = options.styles?.[key as string];
        if (state === undefined) throw new Error('style not found');
        return makeStyleObject(state, `item:${String(key)}`, String(key));
      },
    };
    if (options.itemNumericOnly === true) {
      const original = stylesHolder.Item as (key: unknown) => unknown;
      stylesHolder.Item = (key: unknown): unknown => {
        if (typeof key !== 'number') throw new Error('name addressing refused');
        return original(key);
      };
    }
    (activeDocument as Record<string, unknown>).Styles = stylesHolder;
  }
  const paragraphStyleObject =
    options.paragraphStyle === undefined
      ? undefined
      : makeStyleObject(
          options.paragraphStyle.state,
          `paragraph:${options.paragraphStyle.name}`,
          options.paragraphStyle.name,
        );
  const application: Record<string, unknown> = {
    WhenStacksEmpty: (): void => undefined,
    ActiveDocument: activeDocument,
  };
  return { api: { Application: application }, members, styleWrites };
}

interface ApplySuccess {
  ok: true;
  applied: number;
  counts?: {
    total: number;
    spacing?: { success: number };
    [key: string]: unknown;
  };
  summary?: string;
}

async function runApply(
  host: SpacingHost,
): Promise<ApplySuccess | { ok: false; errorCode: string }> {
  const runtime = globalThis as { WPSOpenApi?: unknown };
  const previous = runtime.WPSOpenApi;
  runtime.WPSOpenApi = host.api;
  try {
    return (await executeOneShotLayoutApply()) as ApplySuccess | {
      ok: false;
      errorCode: string;
    };
  } finally {
    if (previous === undefined) delete runtime.WPSOpenApi;
    else runtime.WPSOpenApi = previous;
  }
}

const member = (host: SpacingHost, tag: string): SpacingHostMember =>
  host.members.find((entry) => entry.tag === tag)!;

describe('单段路径段距补写（二级标题段距归零修复）', () => {
  it('段 Range 拒写段距时，经文档级 Range 补写归零，汇总可见段距成功', async () => {
    const host = createSpacingHost({});
    member(host, 'h2').spacingChannel = 'throw';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      counts: { total: 5, spacing: { success: 5 } },
    });
    expect(result.ok && result.summary).toContain('段距回执:5/5');
    expect(result.ok && result.counts?.spacing).toMatchObject({ readBackNonZero: 0 });
    expect(member(host, 'h2').pf.SpaceBefore).toBe(0);
    expect(member(host, 'h2').pf.SpaceAfter).toBe(0);
    expect(member(host, 'h2').pf.CharacterUnitFirstLineIndent).toBe(2);
    for (const tag of ['title', 'recipient', 'body1', 'body2']) {
      expect(member(host, tag).pf.SpaceBefore).toBe(0);
    }
  }, 20_000);

  it('段 Range setter无操作时，同样经文档级 Range 补写归零', async () => {
    const host = createSpacingHost({});
    member(host, 'h2').spacingChannel = 'silent';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(result.ok && result.summary).toContain('对象0:');
    expect(member(host, 'h2').pf.SpaceBefore).toBe(0);
    expect(member(host, 'h2').pf.SpaceAfter).toBe(0);
  }, 20_000);

  it('全通道拒写时套用不失败关闭，但 counts.spacing 与汇总必须暴露失败', async () => {
    const host = createSpacingHost({ singleDocSpacing: 'throw' });
    member(host, 'h2').spacingChannel = 'throw';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      counts: { total: 5, spacing: { success: 4 } },
    });
    expect(result.ok && result.summary).toContain('段距回执:4/5');
    expect(result.ok && result.summary).toContain('非0:');
    expect(member(host, 'h2').pf.SpaceBefore).toBeUndefined();
  }, 20_000);

  it('文档级 Range 通道不可用时优雅跳过，不崩溃且汇总仍可见', async () => {
    // 注：silent 无操作在无文档级通道时本地不可观测（接受≠落盘），
    // 只有显式拒写会降低计数；落盘真相以保存后 docx 复检为准。
    const host = createSpacingHost({ noDocRange: true });
    member(host, 'h2').spacingChannel = 'throw';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      counts: { total: 5, spacing: { success: 4 } },
    });
    expect(result.ok && result.summary).toContain('段距回执:4/5');
    expect(result.ok && result.summary).toContain('非0:');
  }, 20_000);

  it('组通道不可用走逐段兼容回退时，正文段同样经文档级 Range 补写段距', async () => {
    const host = createSpacingHost({ combinedTextOverflow: true });
    member(host, 'body1').spacingChannel = 'silent';
    member(host, 'body2').spacingChannel = 'silent';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(member(host, 'body1').pf.SpaceBefore).toBe(0);
    expect(member(host, 'body2').pf.SpaceAfter).toBe(0);
    expect(result).toMatchObject({
      counts: { total: 5, spacing: { success: 5 } },
    });
  }, 20_000);

  it('段距读回不可读（getter 抛错）计入 readBackUnavailable，不影响套用', async () => {
    const host = createSpacingHost({ noDocRange: true });
    member(host, 'h2').spacingChannel = 'throwRead';
    const result = await runApply(host);
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      counts: { total: 5, spacing: { success: 4, readBackUnavailable: 1 } },
    });
  }, 20_000);

  it.each(['item', 'numeric', 'paragraph'] as const)('旧样式目标经 %s 通道也不修改共享样式', async (channel) => {
    // 同一样式可能同时用于正文和表格，禁止任何全局样式写入。
    const sharedState: Record<string, unknown> = { SpaceBefore: 13, SpaceAfter: 13 };
    const host = createSpacingHost(
      channel === 'paragraph'
        ? { paragraphStyle: { name: '标题 2', state: sharedState } }
        : { styles: { [channel === 'numeric' ? '-3' : 'heading 2']: sharedState }, itemNumericOnly: channel === 'numeric' },
    );
    const result = await runApply(host);
    expect(result).toMatchObject({ ok: true, counts: { styleSpacing: { attempted: 0, resolved: 0, accepted: 0 } } });
    expect(sharedState).toEqual({ SpaceBefore: 13, SpaceAfter: 13 });
  }, 20_000);

  it('缺失段距API的可扩展宿主不被新增零值属性，不报段距成功且不阻断其他格式', async () => {
    const host = createSpacingHost({ singleDocSpacing: 'absent', groupSpacing: 'absent' });
    for (const item of host.members) item.spacingChannel = 'absent';
    const result = await runApply(host);
    expect(result).toMatchObject({ ok: true, counts: { total: 5, spacing: { success: 0, readBackZero: 0 } } });
    expect(result.ok && result.summary).toContain('段距回执:0/5');
    for (const item of host.members) {
      for (const field of ['SpaceBefore', 'SpaceAfter', 'SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter', 'Spacing']) {
        expect(item.pf).not.toHaveProperty(field);
      }
    }
    expect(member(host, 'h2').font.NameFarEast).toBe('楷体_GB2312');
  }, 20_000);

  it('正文组写段距显式拒写仍按严格失败关闭（语义不变）', async () => {
    const host = createSpacingHost({ groupSpacing: 'throw' });
    const result = await runApply(host);
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@7:s' });
  }, 20_000);
});
