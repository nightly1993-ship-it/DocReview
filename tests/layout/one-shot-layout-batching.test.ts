// 正式连续正文合并（组写）的行为测试：真实引擎 + 定向合成宿主。
//
// 与通用 fake-wps-api 不同，这里的宿主提供真实 WPS 语义的连续 Start/End、
// \\r 结尾的段文本、Information(wdWithInTable) 信号，以及跨越多个段落的
// ActiveDocument.Range(start,end) 组合 Range——其 Font/ParagraphFormat 写
// 会传播到全部成员段。测试覆盖：30/300 段与逐段基线对照、保护边界断组、
// 屏障期间用户改字、组合 Range 构造异常/扩大、能力预检回退、组写部分失
// 败不重放。2.1.60 起合并只依据编辑器自身明确的非表格信号（不再有已保存
// 公文证据）：宿主可选报告 Information=false，未报告即未知、只能逐段。
//
// 所有计时均为合成宿主模拟值，不代表真实 OA 性能。

import { describe, expect, it, vi } from 'vitest';

import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

const BODY_TEXT = (index: number): string => `正文内容第${index}段，用于合并验证。\r`;

interface GroupHostParagraphInput {
  text: string;
  tag: string;
  /** Information(wdWithInTable=12) 信号；缺省不暴露 Information（未知）。 */
  inTable?: boolean;
  /** 不暴露 Start/End（桥内偏移不可读）。 */
  noOffsets?: boolean;
  /** Information 明确 false 但 Tables.Count=2（冲突信号：正信号必须胜出）。 */
  conflictingTableSignals?: boolean;
  /** 无 Information，仅 Tables.Count=-1（无效 Count 不得当作 no）。 */
  negativeTablesCount?: boolean;
  /** 段 Range 是可写 thenable 代理：await 快照只有 Text/Start/End，无可写 Font/PF 层。 */
  thenableRange?: boolean;
}

interface GroupHostOptions {
  onCommonWrite?: (host: GroupHost) => void;
  paragraphs: readonly GroupHostParagraphInput[];
  /** 写入进入 FIFO 队列，只有 WhenStacksEmpty 才落盘（模拟命令栈批次）。 */
  delayed?: boolean;
  /** Document.Range 跨段构造抛错（模拟组合 Range 不可用）。 */
  combinedConstructThrows?: boolean;
  /** 组合 Range 缺 Font（能力预检必须退回逐段）。 */
  combinedWithoutFont?: boolean;
  /** 组合 Range Text 比成员原文拼接多出文字（模拟 Range 扩大）。 */
  combinedTextOverflow?: boolean;
  /** 组合 Range 的 Alignment 写失败（模拟组写部分字段失败）。 */
  groupAlignmentThrows?: boolean;
  /** 第一次屏障时触发（模拟屏障 await 期间用户编辑）。 */
  onFirstSettle?: (host: GroupHost) => void;
  /** 第 N 段（1 基）的段落代理在 await 时抛错（模拟桥内异常）。 */
  poisonAt?: number;
  /** 段 Start/End 读数带小数（模拟桥内小数 offset，不得 floor 后当合法）。 */
  fractionalOffsets?: boolean;
  /** 组合 Range PF 层这些属性 get/set 抛错（模拟组写部分字段失败）。 */
  groupThrowingFields?: readonly string[];
  /** 合成段距命令：显式拒绝或静默不写，段距属性仍可写。 */
  groupSpacingCommand?: 'reject' | 'noop';
  /** 组合 Range Font 为原生 Promise：resolve 到 undefined / reject / 延迟 resolve 到可写层。 */
  combinedFontPromise?: 'undefined' | 'reject' | 'deferred';
}

interface GroupHostMemberState {
  tag: string;
  text: string;
  start: number;
  end: number;
  font: Record<string, unknown>;
  pf: Record<string, unknown>;
}

export interface GroupHost {
  api: unknown;
  /** The editor reports "not in a table" for paragraphs without an explicit table signal. */
  nonTableSignal: boolean;
  members: GroupHostMemberState[];
  events: string[];
  documentRangeCalls: Array<[number, number]>;
  settleCount(): number;
  /** 组合 Range Font 属性被读取的次数（能力预检触达标记）。 */
  groupFontAccessCount(): number;
  /** 手动 resolve 所有延迟的组合 Font Promise（deferred 模式）。 */
  resolveGroupFonts(): void;
}

function makePfLayer(
  state: GroupHostMemberState['pf'],
  label: string,
  events: string[],
  queue: Array<() => void> | undefined,
  propagate?: (property: string, value: unknown) => void,
): Record<string, unknown> {
  const layer: Record<string, unknown> = {};
  const run = (work: () => void): void => {
    if (queue === undefined) work();
    else queue.push(work);
  };
  const field = (property: string, apply: (value: unknown) => void): void => {
    Object.defineProperty(layer, property, {
      get: () => state[property as keyof typeof state],
      set: (value: unknown) => {
        run(() => {
          apply(value);
          events.push(`${label}:${property}`);
        });
      },
      enumerable: true,
      configurable: true,
    });
  };
  if (propagate === undefined) {
    field('CharacterUnitFirstLineIndent', (value) => {
      state.indent = value;
    });
    field('FirstLineIndent', (value) => {
      if (value === 0) state.firstLineIndentPoints = 0;
    });
    field('Alignment', (value) => {
      state.alignment = value;
    });
    field('LineSpacing', (value) => {
      state.lineSpacing = value;
    });
    field('SpaceBefore', (value) => {
      state.spaceBefore = value;
    });
    field('SpaceAfter', (value) => {
      state.spaceAfter = value;
    });
    field('SpaceBeforeAuto', (value) => {
      state.spaceBeforeAuto = value;
    });
    field('SpaceAfterAuto', (value) => {
      state.spaceAfterAuto = value;
    });
    field('LineUnitBefore', (value) => {
      state.lineUnitBefore = value;
    });
    field('LineUnitAfter', (value) => {
      state.lineUnitAfter = value;
    });
    field('Spacing', (value) => {
      state.spacing = value;
    });
    field('WidowControl', (value) => {
      state.widowControl = value;
    });
  } else {
    // 组合 Range 的字段写传播到全部成员段。
    field('CharacterUnitFirstLineIndent', (value) => {
      propagate('indent', value);
    });
    field('FirstLineIndent', (value) => {
      if (value === 0) propagate('firstLineIndentPoints', 0);
    });
    field('Alignment', (value) => {
      propagate('alignment', value);
    });
    field('LineSpacing', (value) => {
      propagate('lineSpacing', value);
    });
    field('SpaceBefore', (value) => {
      propagate('spaceBefore', value);
    });
    field('SpaceAfter', (value) => {
      propagate('spaceAfter', value);
    });
    field('SpaceBeforeAuto', (value) => {
      propagate('spaceBeforeAuto', value);
    });
    field('SpaceAfterAuto', (value) => {
      propagate('spaceAfterAuto', value);
    });
    field('LineUnitBefore', (value) => {
      propagate('lineUnitBefore', value);
    });
    field('LineUnitAfter', (value) => {
      propagate('lineUnitAfter', value);
    });
    field('Spacing', (value) => {
      propagate('spacing', value);
    });
    field('WidowControl', (value) => {
      propagate('widowControl', value);
    });
  }
  return layer;
}

/**
 * 定向合成宿主：连续 Start/End、\r 结尾段文本、可选 Information 信号，
 * 以及跨段组合 Range（Font/ParagraphFormat 写传播到全部成员）。
 */
function createGroupHost(options: GroupHostOptions): GroupHost {
  const events: string[] = [];
  const documentRangeCalls: Array<[number, number]> = [];
  const queue: Array<() => void> | undefined = options.delayed === true ? [] : undefined;
  let settles = 0;
  let firstSettleFired = false;
  let groupFontAccesses = 0;
  const deferredFontResolvers: Array<(value: unknown) => void> = [];

  const members: GroupHostMemberState[] = options.paragraphs.map((input) => ({
    tag: input.tag,
    text: input.text,
    start: 0,
    end: 0,
    font: { NameFarEast: '', Name: '', Size: 0, Spacing: 1, Scaling: 0 },
    pf: {
      indent: 0,
      firstLineIndentPoints: 0,
      alignment: 0,
      lineSpacing: 0,
      spaceBefore: 10,
      spaceAfter: 10,
      spaceBeforeAuto: -1,
      spaceAfterAuto: -1,
      lineUnitBefore: 1,
      lineUnitAfter: 1,
      spacing: 5,
      widowControl: true,
    },
  }));
  // 真实 WPS 语义：段 Range 含段标 \r，下一段 Start 等于上一段 End。
  let cursor = 0;
  for (const member of members) {
    member.start = cursor;
    member.end = cursor + member.text.length;
    cursor = member.end;
  }

  const makeMemberRange = (member: GroupHostMemberState): Record<string, unknown> => {
    const range: Record<string, unknown> = {};
    Object.defineProperty(range, 'Text', {
      get: () => member.text,
      set: (value: unknown) => {
        events.push(`member:${member.tag}:Text`);
        if (typeof value === 'string') member.text = value;
      },
      enumerable: true,
      configurable: true,
    });
    if (!options.paragraphs.find((input) => input.tag === member.tag)?.noOffsets) {
      const offsetShift = options.fractionalOffsets === true ? 0.5 : 0;
      Object.defineProperty(range, 'Start', {
        get: () => member.start + offsetShift,
        enumerable: true,
      });
      Object.defineProperty(range, 'End', {
        get: () => member.end + offsetShift,
        enumerable: true,
      });
    }
    const input = options.paragraphs.find((item) => item.tag === member.tag);
    if (input?.inTable === undefined && input?.conflictingTableSignals !== true && input?.negativeTablesCount !== true) {
      // Unknown unless this run's host reports a definite non-table signal.
      Object.defineProperty(range, 'Information', {
        get: () => host.nonTableSignal
          ? (param: unknown): unknown => (param !== null && typeof param === 'object' &&
            (param as { Type?: unknown }).Type === 12 ? false : undefined)
          : undefined,
        enumerable: true,
      });
    }
    if (
      options.paragraphs.find((input) => input.tag === member.tag)?.inTable !==
      undefined
    ) {
      Object.defineProperty(range, 'Information', {
        value: (param: unknown): unknown => {
          if (
            param !== null &&
            typeof param === 'object' &&
            (param as { Type?: unknown }).Type === 12
          ) {
            return options.paragraphs.find((input) => input.tag === member.tag)
              ?.inTable;
          }
          return undefined;
        },
        enumerable: true,
      });
    }
    if (
      options.paragraphs.find((input) => input.tag === member.tag)
        ?.conflictingTableSignals === true
    ) {
      // Information 明确 false，但 Tables.Count=2：汇总规则必须让 yes 胜出。
      Object.defineProperty(range, 'Information', {
        value: (param: unknown): unknown => {
          if (
            param !== null &&
            typeof param === 'object' &&
            (param as { Type?: unknown }).Type === 12
          ) {
            return false;
          }
          return undefined;
        },
        enumerable: true,
      });
      Object.defineProperty(range, 'Tables', {
        get: () => ({ Count: 2 }),
        enumerable: true,
      });
    }
    if (
      options.paragraphs.find((input) => input.tag === member.tag)
        ?.negativeTablesCount === true
    ) {
      // 无 Information，仅 Tables.Count=-1：无效 Count 不得当作 no。
      Object.defineProperty(range, 'Tables', {
        get: () => ({ Count: -1 }),
        enumerable: true,
      });
    }
    const font: Record<string, unknown> = {};
    for (const property of ['NameFarEast', 'Name', 'Size', 'Spacing', 'Scaling']) {
      Object.defineProperty(font, property, {
        get: () => member.font[property],
        set: (value: unknown) => {
          const write = (): void => {
            member.font[property] = value;
            events.push(`member:${member.tag}:${property}`);
          };
          if (queue === undefined) write();
          else queue.push(write);
        },
        enumerable: true,
        configurable: true,
      });
    }
    Object.defineProperty(range, 'Font', {
      get: () => font,
      enumerable: true,
    });
    const snapshot = makePfLayer(member.pf, `member:${member.tag}`, events, queue);
    const live = makePfLayer(member.pf, `member:${member.tag}`, events, queue);
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    if (
      options.paragraphs.find((input) => input.tag === member.tag)
        ?.thenableRange === true
    ) {
      // 真实 OA 桥形态：live Range 是可写 thenable 代理，await 解析到的
      // 快照只有 Text/Start/End、没有可写 Font/ParagraphFormat 层；引擎
      // 必须保留 live 代理写入，不得把裸 thenable return 进 async helper
      // 被 Promise 同化成快照。
      const awaitSnapshot = {
        Text: member.text,
        Start: member.start,
        End: member.end,
      };
      Object.defineProperty(range, 'then', {
        value: (resolve: (value: unknown) => void): void => {
          resolve(awaitSnapshot);
        },
        enumerable: false,
      });
    }
    Object.defineProperty(range, 'ParagraphFormat', {
      get: () => live,
      enumerable: true,
    });
    return range;
  };

  const ranges = new Map<string, Record<string, unknown>>(
    members.map((member) => [member.tag, makeMemberRange(member)] as const),
  );

  const applyGroupFont = (members_: GroupHostMemberState[], property: string, value: unknown): void => {
    const write = (): void => {
      for (const member of members_) {
        member.font[property] = value;
      }
      events.push(`group:Font.${property}`);
    };
    if (queue === undefined) write();
    else queue.push(write);
  };

  const makeGroupFontHolder = (span: GroupHostMemberState[]): Record<string, unknown> => {
    const font: Record<string, unknown> = {};
    for (const property of ['NameFarEast', 'Name', 'Size', 'Spacing', 'Scaling']) {
      Object.defineProperty(font, property, {
        set: (value: unknown) => {
          applyGroupFont(span, property, value);
          if (property === 'Spacing') options.onCommonWrite?.(host);
        },
        enumerable: true,
        configurable: true,
      });
    }
    return font;
  };

  const host: GroupHost = {
    api: undefined,
    nonTableSignal: false,
    members,
    events,
    documentRangeCalls,
    settleCount: () => settles,
    groupFontAccessCount: () => groupFontAccesses,
    resolveGroupFonts: (): void => {
      for (const resolve of deferredFontResolvers) resolve(undefined);
    },
  };

  const paragraphsCollection = {
    get Count(): number {
      return members.length;
    },
    Item: (index: unknown): unknown => {
      const numberIndex = typeof index === 'number' ? index : Number(index);
      const member = members[numberIndex - 1];
      if (member === undefined) throw new Error('paragraph index out of range');
      if (options.poisonAt === numberIndex) {
        // await 该段落代理时同步抛错（readLive 取不到 Range 后的快照回退）。
        return {
          get then(): never {
            throw new Error('fake paragraph proxy failure');
          },
        };
      }
      return { Range: ranges.get(member.tag) };
    },
  };

  const makeGroupRange = (span: GroupHostMemberState[]): Record<string, unknown> => {
    const range: Record<string, unknown> = {};
    const start = span[0]?.start ?? 0;
    const end = span[span.length - 1]?.end ?? 0;
    Object.defineProperty(range, 'Text', {
      get: () => {
        const concatenated = span.map((member) => member.text).join('');
        return options.combinedTextOverflow === true
          ? `${concatenated}多余`
          : concatenated;
      },
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(range, 'Start', {
      get: () => start,
      enumerable: true,
    });
    Object.defineProperty(range, 'End', {
      get: () => end,
      enumerable: true,
    });
    if (options.combinedFontPromise === 'deferred') {
      // 原生 Promise 传输层：能力预检必须等真实层。测试手动 resolve 为可写
      // 传播层，模拟「预检 await 之后才可用」。Getter 访问计数即预检触达标记。
      let resolveFont: (value: unknown) => void = (): void => {};
      const fontPromise = new Promise((resolve) => {
        resolveFont = resolve as (value: unknown) => void;
      });
      deferredFontResolvers.push((value: unknown): void => {
        resolveFont(value ?? makeGroupFontHolder(span));
      });
      Object.defineProperty(range, 'Font', {
        get: (): unknown => {
          groupFontAccesses += 1;
          return fontPromise;
        },
        enumerable: true,
      });
    } else if (options.combinedFontPromise === 'undefined') {
      // 原生 Promise resolve 到 undefined：传输包装里没有可写层。
      Object.defineProperty(range, 'Font', {
        get: (): unknown => {
          groupFontAccesses += 1;
          return Promise.resolve(undefined);
        },
        enumerable: true,
      });
    } else if (options.combinedFontPromise === 'reject') {
      // 原生 Promise 直接 reject：通道缺失，必须在任何写之前识别。
      Object.defineProperty(range, 'Font', {
        get: (): unknown => {
          groupFontAccesses += 1;
          return Promise.reject(new Error('fake group font transport failure'));
        },
        enumerable: true,
      });
    } else if (options.combinedWithoutFont !== true) {
      Object.defineProperty(range, 'Font', {
        get: () => makeGroupFontHolder(span),
        enumerable: true,
      });
    }
    const propagate = (property: string, value: unknown): void => {
      for (const member of span) {
        (member.pf as Record<string, unknown>)[property] = value;
      }
    };
    const snapshot = makePfLayer({} as GroupHostMemberState['pf'], 'group', events, queue, propagate);
    const live = makePfLayer({} as GroupHostMemberState['pf'], 'group', events, queue, propagate);
    if (options.groupSpacingCommand !== undefined) {
      for (const layer of [live, snapshot]) {
        for (const property of ['SpaceBefore', 'SpaceAfter']) {
          const descriptor = Object.getOwnPropertyDescriptor(layer, property)!;
          Object.defineProperty(layer, property, { ...descriptor, get: () => 5 });
          layer[`Set${property}`] = () => {
            events.push(`group:Set${property}`);
            return options.groupSpacingCommand === 'reject' ? false : undefined;
          };
        }
      }
    }
    if (options.groupAlignmentThrows === true) {
      for (const layer of [snapshot, live]) {
        Object.defineProperty(layer, 'Alignment', {
          get: () => {
            throw new Error('fake group alignment failure');
          },
          set: () => {
            throw new Error('fake group alignment failure');
          },
          enumerable: true,
          configurable: true,
        });
      }
    }
    for (const fieldName of options.groupThrowingFields ?? []) {
      for (const layer of [snapshot, live]) {
        Object.defineProperty(layer, fieldName, {
          get: (): never => {
            throw new Error(`fake group ${fieldName} failure`);
          },
          set: (): never => {
            throw new Error(`fake group ${fieldName} failure`);
          },
          enumerable: true,
          configurable: true,
        });
      }
    }
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    Object.defineProperty(range, 'ParagraphFormat', {
      get: () => live,
      enumerable: true,
    });
    return range;
  };

  const activeDocument: Record<string, unknown> = {
    Content: { Paragraphs: paragraphsCollection },
    Range: (start: unknown, end: unknown): unknown => {
      const s = typeof start === 'number' ? start : Number(start);
      const e = typeof end === 'number' ? end : Number(end);
      documentRangeCalls.push([s, e]);
      if (options.combinedConstructThrows === true) {
        throw new Error('fake document Range failure');
      }
      const span = members.filter(
        (member) => member.start >= s && member.end <= e,
      );
      const first = span[0];
      const last = span[span.length - 1];
      if (
        first === undefined ||
        last === undefined ||
        first.start !== s ||
        last.end !== e
      ) {
        // 非整段跨度的子范围（段首空格删除通道）：返回单段内子 Range。
        const owner = members.find(
          (member) => member.start <= s && member.end >= e,
        );
        if (owner === undefined) return undefined;
        const localStart = s - owner.start;
        const localEnd = e - owner.start;
        const subrange: Record<string, unknown> = {};
        Object.defineProperty(subrange, 'Text', {
          get: () => owner.text.slice(localStart, localEnd),
          set: (value: unknown) => {
            if (typeof value !== 'string') return;
            events.push(`member:${owner.tag}:Text`);
            owner.text =
              owner.text.slice(0, localStart) + value + owner.text.slice(localEnd);
            // 真实 WPS 语义：删除后同段及后续段位置前移。
            const shift = localEnd - localStart - value.length;
            owner.end -= shift;
            let started = false;
            for (const member of members) {
              if (member === owner) {
                started = true;
                continue;
              }
              if (started) {
                member.start -= shift;
                member.end -= shift;
              }
            }
          },
          enumerable: true,
          configurable: true,
        });
        Object.defineProperty(subrange, 'Start', { get: () => s, enumerable: true });
        Object.defineProperty(subrange, 'End', { get: () => e, enumerable: true });
        return subrange;
      }
      return makeGroupRange(span);
    },
  };

  const settle = (): void => {
    settles += 1;
    if (!firstSettleFired) {
      firstSettleFired = true;
      options.onFirstSettle?.(host);
    }
    if (queue !== undefined) {
      while (queue.length > 0) {
        const work = queue.shift();
        work?.();
      }
    }
    events.push('settle');
  };
  // The real API runs calls one by one: a read queued behind the writes
  // returns only after they ran, which is the verified builds' barrier (2026-11-05).
  Object.defineProperty(activeDocument, 'TrackRevisions', { get: () => { settle(); return false; }, enumerable: true });
  const application: Record<string, unknown> = {
    WhenStacksEmpty: settle,
    ActiveDocument: activeDocument,
  };
  host.api = { Application: application };
  return host;
}

function runWith(
  api: unknown,
): Promise<Awaited<ReturnType<typeof executeOneShotLayoutApply>>> {
  const runtime = globalThis as { WPSOpenApi?: unknown };
  const previous = runtime.WPSOpenApi;
  runtime.WPSOpenApi = api;
  return executeOneShotLayoutApply().finally(() => {
    if (previous === undefined) delete runtime.WPSOpenApi;
    else runtime.WPSOpenApi = previous;
  });
}

/** `nonTableSignal`: the editor itself says each untagged paragraph is not in a table. */
async function runHost(
  host: GroupHost,
  nonTableSignal = false,
): Promise<Awaited<ReturnType<typeof executeOneShotLayoutApply>>> {
  host.nonTableSignal = nonTableSignal;
  vi.useFakeTimers();
  try {
    const resultPromise = runWith(host.api);
    await vi.runAllTimersAsync();
    return await resultPromise;
  } finally {
    vi.useRealTimers();
  }
}

interface SnapshotMember {
  text: string;
  start: number;
  end: number;
  font: Record<string, unknown>;
  pf: Record<string, unknown>;
}

function snapshotMembers(host: GroupHost): SnapshotMember[] {
  return host.members.map((member) => ({
    text: member.text,
    start: member.start,
    end: member.end,
    font: { ...member.font },
    pf: { ...member.pf },
  }));
}

function makeBodyDoc(paragraphCount: number): GroupHostParagraphInput[] {
  const paragraphs: GroupHostParagraphInput[] = [
    { text: '关于印发工作方案的通知\r', tag: 'title' },
  ];
  for (let index = 1; index < paragraphCount; index += 1) {
    paragraphs.push({ text: BODY_TEXT(index), tag: `body${index}` });
  }
  return paragraphs;
}

describe('executeOneShotLayoutApply 正式连续正文合并', () => {
  it('30 段：组写与逐段基线最终文字、全字段和段计数一致，stylePasses/settleCalls 下降', async () => {
    const baselineHost = createGroupHost({ paragraphs: makeBodyDoc(30) });
    const baseline = await runHost(baselineHost);
    expect(baseline).toMatchObject({ ok: true, applied: 30 });
    // 编辑器表格信号未知：必须保持逐段路径。
    expect(baseline.ok && baseline.performance?.stylePasses).toBe(30);

    const groupedHost = createGroupHost({ paragraphs: makeBodyDoc(30) });
    const grouped = await runHost(groupedHost, true);
    expect(grouped).toMatchObject({ ok: true, applied: 30 });
    expect(grouped.ok && grouped.counts?.total).toBe(30);
    expect(grouped.ok && grouped.counts?.font?.success).toBe(30);
    expect(grouped.ok && grouped.counts?.alignment?.success).toBe(30);
    expect(grouped.ok && grouped.counts?.firstLineIndent?.success).toBe(30);
    expect(grouped.ok && grouped.counts?.lineSpacing?.success).toBe(30);
    expect(grouped.ok && grouped.performance?.stylePasses).toBeLessThan(
      baseline.ok === true ? (baseline.performance?.stylePasses ?? Infinity) : Infinity,
    );
    expect(grouped.ok && grouped.performance?.settleCalls).toBeLessThan(
      baseline.ok === true ? (baseline.performance?.settleCalls ?? Infinity) : Infinity,
    );
    expect(groupedHost.events.some((entry) => entry.startsWith('group:Font.'))).toBe(true);
    // 最终文字、全部字段与段落计数与逐段基线逐字段完全一致。
    expect(snapshotMembers(groupedHost)).toEqual(snapshotMembers(baselineHost));
  }, 30_000);

  it('300 段：组写结果与逐段基线一致且写次数/同步次数明显减少', async () => {
    const baselineHost = createGroupHost({ paragraphs: makeBodyDoc(300) });
    const baseline = await runHost(baselineHost);
    expect(baseline).toMatchObject({ ok: true, applied: 300 });

    const groupedHost = createGroupHost({ paragraphs: makeBodyDoc(300) });
    const grouped = await runHost(groupedHost, true);
    expect(grouped).toMatchObject({ ok: true, applied: 300 });
    expect(grouped.ok && grouped.counts?.font?.success).toBe(300);
    const baselineStylePasses =
      baseline.ok === true ? (baseline.performance?.stylePasses ?? 0) : 0;
    const baselineSettles =
      baseline.ok === true ? (baseline.performance?.settleCalls ?? 0) : 0;
    expect(grouped.ok && grouped.performance?.stylePasses).toBeLessThan(baselineStylePasses);
    expect(grouped.ok && grouped.performance?.stylePasses).toBe(20);
    expect(grouped.ok && grouped.performance?.settleCalls).toBeLessThan(baselineSettles);
    expect(snapshotMembers(groupedHost)).toEqual(snapshotMembers(baselineHost));
  }, 60_000);

  it('标题/四级标题/空段/主送/日期必断组，组内只含正文段', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: '各有关单位：\r', tag: 'recipient' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
        { text: BODY_TEXT(3), tag: 'body3' },
        { text: '（一）总体要求\r', tag: 'h2' },
        { text: BODY_TEXT(4), tag: 'body4' },
        { text: BODY_TEXT(5), tag: 'body5' },
        { text: ' \r', tag: 'blank' },
        { text: BODY_TEXT(6), tag: 'body6' },
        { text: '2026年9月6日\r', tag: 'date' },
      ],
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 10 });
    // 恰好两个组写：body1-3、body4-5；主送/四级标题/空段/日期都断组，
    // body6 被空段与日期夹住只能单段（逐段兼容回退）。
    expect(host.events.filter((entry) => entry === 'group:Font.NameFarEast').length).toBe(2);
    const memberBody6Writes = host.events.filter((entry) =>
      entry.startsWith('member:body6:'),
    );
    expect(memberBody6Writes.length).toBeGreaterThan(0);
    // 主送顶格且两端对齐（2026-12-02 规则）、日期右对齐、标题居中：特殊段语义不回退。
    expect(memberState(host, 'recipient').pf.indent).toBe(0);
    expect(memberState(host, 'recipient').pf.alignment).toBe(3);
    expect(memberState(host, 'h2').pf.alignment).toBe(3);
    expect(memberState(host, 'date').pf.alignment).toBe(2);
    expect(memberState(host, 'title').pf.alignment).toBe(1);
    expect(memberState(host, 'title').font.Size).toBe(22);
    // 全部正文段 2 字缩进、两端对齐。
    for (const tag of ['body1', 'body2', 'body3', 'body4', 'body5', 'body6']) {
      expect(memberState(host, tag).pf.indent).toBe(2);
      expect(memberState(host, tag).pf.alignment).toBe(3);
      expect(memberState(host, tag).font.NameFarEast).toBe('仿宋_GB2312');
    }
    expect(snapshotText(host)).toMatchObject({
      body1: BODY_TEXT(1),
      body6: BODY_TEXT(6),
    });
  });

  it('段首空格删除的段不并入组，后续正文正常合并', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: '\u3000\u3000手工缩进的正文\r', tag: 'spaced' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
      ],
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 1 } },
    });
    expect(memberState(host, 'spaced').text).toBe('手工缩进的正文\r');
    expect(memberState(host, 'spaced').pf.indent).toBe(2);
    // spaced 改过文字：本轮不合并；body1-2 合并为一组。
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('屏障期间用户改字：变化成员不写，其余成员逐段回退', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
        { text: BODY_TEXT(3), tag: 'body3' },
      ],
      delayed: true,
      onFirstSettle: (target) => {
        // 模拟屏障 await 期间用户编辑了 body2。
        const edited = target.members[2];
        if (edited !== undefined) edited.text = '用户改过的第二段。\r';
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 4 });
    // 变化成员不写样式，用户文字保留。
    expect(memberState(host, 'body2').text).toBe('用户改过的第二段。\r');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('');
    // 其余成员走逐段兼容回退（member 通道），不向旧 offset 的组写。
    expect(memberState(host, 'body1').pf.indent).toBe(2);
    expect(memberState(host, 'body3').pf.indent).toBe(2);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
  });

  it('桥内偏移不可读时不合并，保持逐段路径', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5).map((entry) => ({ ...entry, noOffsets: true })),
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 5 });
    expect(result.ok && result.performance?.stylePasses).toBe(5);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('仿宋_GB2312');
    }
  });

  it('组合 Range 构造抛错：未开始组写即退回逐段兼容路径', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5),
      combinedConstructThrows: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 5 });
    expect(result.ok && result.counts?.font?.success).toBe(5);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('仿宋_GB2312');
      expect(member.pf.indent).toBe(2);
    }
  });

  it('组合 Range 文本与成员原文拼接不一致（Range 扩大）时不写组，退回逐段', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5),
      combinedTextOverflow: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 5 });
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.pf.indent).toBe(2);
    }
    // 原文一字不改。
    expect(memberState(host, 'body1').text).toBe(BODY_TEXT(1));
  });

  it('组合 Range 缺 Font：能力预检在任何写之前退回逐段', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5),
      combinedWithoutFont: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 5 });
    expect(result.ok && result.counts?.font?.success).toBe(5);
    // 预检失败必须发生在任何组写之前：零组通道事件。
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('仿宋_GB2312');
    }
  });

  it('组写开始后必要字段失败：apply-failed 锁定，不逐段重放', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(4),
      groupAlignmentThrows: true,
    });
    const result = await runHost(host, true);
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@5:s' });
    // 组写已开始（字体已经过组通道传播），但没有 member 通道的正文重放。
    expect(host.events.some((entry) => entry === 'group:Font.NameFarEast')).toBe(true);
    expect(
      host.events.some((entry) => entry.startsWith('member:body1:NameFarEast')),
    ).toBe(false);
    expect(
      host.events.some((entry) => entry.startsWith('member:body3:NameFarEast')),
    ).toBe(false);
  });

  it('documentTables=0 但 Range 确认在表格内：不改字、不写格式、整段跳过', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: '\u3000\u3000表格里的第二段\r', tag: 'body2', inTable: true },
        { text: BODY_TEXT(3), tag: 'body3' },
      ],
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 3 });
    // 明确表格正信号：即使 documentTables=0 也不写格式、不改字（含段首
    // 空格清除），也不从逐段路径写入。
    expect(memberState(host, 'body2').text).toBe('\u3000\u3000表格里的第二段\r');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('');
    expect(memberState(host, 'body2').pf.indent).toBe(0);
    expect(
      host.events.some((entry) => entry.startsWith('member:body2:')),
    ).toBe(false);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    // 两侧正文照常逐段套用。
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body3').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('冲突表格信号正优先：live 层 false + Tables.Count=2 视为表格，整段跳过', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2', conflictingTableSignals: true },
        { text: BODY_TEXT(3), tag: 'body3' },
      ],
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 3 });
    // 任一 yes 胜过 no：不得因 live 层 false 提前 return 掩盖 Tables 正信号。
    expect(memberState(host, 'body2').font.NameFarEast).toBe('');
    expect(memberState(host, 'body2').pf.indent).toBe(0);
    expect(
      host.events.some((entry) => entry.startsWith('member:body2:')),
    ).toBe(false);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
  });

  it('负数 Tables.Count 不得当作 no：该段始终逐段写，不进入合并', async () => {
    const paragraphs: GroupHostParagraphInput[] = [
      { text: '关于印发工作方案的通知\r', tag: 'title' },
      { text: BODY_TEXT(1), tag: 'body1' },
      { text: BODY_TEXT(2), tag: 'body2', negativeTablesCount: true },
      { text: BODY_TEXT(3), tag: 'body3' },
    ];
    // 编辑器未给出非表格信号：unknown 不允许合并，保持逐段。
    const withoutEvidence = createGroupHost({ paragraphs });
    const baseline = await runHost(withoutEvidence);
    expect(baseline).toMatchObject({ ok: true, applied: 4 });
    expect(
      withoutEvidence.events.some((entry) => entry.startsWith('group:Font.')),
    ).toBe(false);
    for (const tag of ['body1', 'body2', 'body3']) {
      expect(memberState(withoutEvidence, tag).font.NameFarEast).toBe('仿宋_GB2312');
    }
    // 其他段有明确非表格信号；Count=-1 的段仍是未知，只能单独写。
    const withSignal = createGroupHost({ paragraphs });
    const grouped = await runHost(withSignal, true);
    expect(grouped).toMatchObject({ ok: true, applied: 4 });
    expect(withSignal.events).toContain('member:body2:NameFarEast');
    expect(memberState(withSignal, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('屏障中从非表格变成表格的成员不写，组不跨它重合', async () => {
    const paragraphs = makeBodyDoc(6);
    paragraphs.forEach((entry) => {
      entry.inTable = false;
    });
    const host = createGroupHost({
      paragraphs,
      onFirstSettle: (target) => {
        // 模拟屏障 await 期间该段落入表格。
        const flipped = target.members[2];
        const input = paragraphs[2];
        if (flipped !== undefined && input !== undefined) input.inTable = true;
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    // 变成表格的成员不写格式、不改字。
    expect(memberState(host, 'body2').font.NameFarEast).toBe('');
    expect(memberState(host, 'body2').pf.indent).toBe(0);
    expect(memberState(host, 'body2').text).toBe(BODY_TEXT(2));
    // 组不跨它：body1 单段；body3-5 重新组组一次。
    expect(
      host.events.filter((entry) => entry === 'group:Font.NameFarEast').length,
    ).toBe(1);
    expect(memberState(host, 'body3').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body5').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('组合 Range 缺能力：16 段回退每 3 段同步，屏障后重新复核', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(18),
      combinedWithoutFont: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    // 17 个正文段 + 标题都拿到字体：组覆盖按成员数记账。
    expect(result.ok && result.counts?.font?.success).toBe(18);
    // 每最多 3 个实际段同步一次（不足保留末尾 flush）。
    let max = 0;
    let count = 0;
    for (const event of host.events) {
      if (/^member:body\d+:NameFarEast$/u.test(event)) count += 1;
      if (event === 'settle') {
        max = Math.max(max, count);
        count = 0;
      }
    }
    max = Math.max(max, count);
    expect(max).toBeLessThanOrEqual(3);
    expect(max).toBeGreaterThan(0);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('仿宋_GB2312');
    }
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
  });

  it('回退屏障期间后续正文被改字：变化成员不写，其余继续', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(8),
      combinedWithoutFont: true,
      delayed: true,
      onFirstSettle: (target) => {
        const edited = target.members[3];
        if (edited !== undefined) edited.text = '用户在屏障期间改的第三段。\r';
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    // 改字成员：用户文字保留，样式不写。
    expect(memberState(host, 'body3').text).toBe('用户在屏障期间改的第三段。\r');
    expect(memberState(host, 'body3').font.NameFarEast).toBe('');
    // 其余成员照常逐段回退（不跨变化成员合组，也不重放组写）。
    for (const tag of ['body1', 'body2', 'body4', 'body5', 'body6', 'body7']) {
      expect(memberState(host, tag).font.NameFarEast).toBe('仿宋_GB2312');
    }
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
  });

  it('回退屏障期间后续段被移位：原位置变化不写', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(7),
      combinedWithoutFont: true,
      onFirstSettle: (target) => {
        // 屏障 await 期间后续段整体后移一位。
        for (const member of target.members) {
          if (member.tag === 'body4' || member.tag === 'body5' || member.tag === 'body6') {
            member.start += 1;
            member.end += 1;
          }
        }
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body3').font.NameFarEast).toBe('仿宋_GB2312');
    for (const tag of ['body4', 'body5', 'body6']) {
      expect(memberState(host, tag).font.NameFarEast).toBe('');
      expect(memberState(host, tag).pf.indent).toBe(0);
    }
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
  });

  it('同文本位置变化在复读时拒绝组写（组通道，全成员移位）', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(6),
      onFirstSettle: (target) => {
        for (const member of target.members) {
          if (member.tag.startsWith('body')) {
            member.start += 1;
            member.end += 1;
          }
        }
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    // 原文未变但位置全部变化：一律拒绝，零组写。
    expect(
      host.events.filter((entry) => entry.startsWith('group:Font.')).length,
    ).toBe(0);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('');
      expect(member.text).toBe(BODY_TEXT(Number(member.tag.slice(4))));
    }
  });

  it('小数 offset 不得 floor 后当合法边界：不入组，走逐段', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5),
      fractionalOffsets: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 5 });
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    for (const member of host.members) {
      if (member.tag === 'title') continue;
      expect(member.font.NameFarEast).toBe('仿宋_GB2312');
      expect(member.pf.indent).toBe(2);
    }
  });

  it.each(['reject', 'noop'] as const)('段距命令 %s 时通过同一组的磅属性归零，不重放正文', async (mode) => {
    const host = createGroupHost({ paragraphs: makeBodyDoc(4), delayed: true, groupSpacingCommand: mode });
    for (const member of host.members) {
      member.pf.spaceBefore = 5;
      member.pf.spaceAfter = 5;
    }
    const original = host.members.map((member) => member.text);
    expect(await runHost(host, true)).toMatchObject({ ok: true, applied: 4 });
    expect(host.events).toContain('group:SetSpaceBefore');
    expect(host.events).toContain('group:SetSpaceAfter');
    for (const member of host.members) {
      expect(member.pf.spaceBefore).toBe(0);
      expect(member.pf.spaceAfter).toBe(0);
    }
    expect(host.members.map((member) => member.text)).toEqual(original);
    expect(host.events.some((entry) => entry.startsWith('member:body1:NameFarEast'))).toBe(false);
  });

  it('段距命令拒绝且属性抛错时组写失败，不逐段回放', async () => {
    const host = createGroupHost({ paragraphs: makeBodyDoc(4), groupSpacingCommand: 'reject', groupThrowingFields: ['SpaceBefore'] });
    expect(await runHost(host, true)).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@5:s' });
    expect(host.events.some((entry) => entry.startsWith('member:body1:NameFarEast'))).toBe(false);
  });

  it.each([
    ['SpaceBefore', 'spaceBefore', 10],
    ['SpaceAfter', 'spaceAfter', 10],
    ['LineUnitBefore', 'lineUnitBefore', 1],
    ['WidowControl', 'widowControl', true],
    ['Spacing', 'spacing', 5],
    ['SpaceBeforeAuto', 'spaceBeforeAuto', -1],
  ] as const)('组层 %s 抛错：组写不 ok 且不逐段重放', async (fieldName, pfKey, defaultValue) => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(4),
      groupThrowingFields: [fieldName],
    });
    const result = await runHost(host, true);
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@5:s' });
    // 组写已开始（字体已过组通道），但没有 member 通道的正文重放。
    expect(
      host.events.some((entry) => entry === 'group:Font.NameFarEast'),
    ).toBe(true);
    expect(
      host.events.some((entry) => entry.startsWith('member:body1:NameFarEast')),
    ).toBe(false);
    expect(
      host.events.some((entry) => entry.startsWith('member:body3:NameFarEast')),
    ).toBe(false);
    // 抛错字段的成员态保持原值。
    expect(memberState(host, 'body1').pf[pfKey]).toBe(defaultValue);
  });

  it('组合 Range Font 为原生 Promise：写前识别缺失，退回逐段', async () => {
    for (const mode of ['undefined', 'reject'] as const) {
      const host = createGroupHost({
        paragraphs: makeBodyDoc(5),
        combinedFontPromise: mode,
      });
      const result = await runHost(host, true);
      expect(result).toMatchObject({ ok: true, applied: 5 });
      expect(result.ok && result.counts?.font?.success).toBe(5);
      // 能力预检在任何写之前识别缺失：零组通道事件，全部成员逐段套用。
      expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
      for (const member of host.members) {
        if (member.tag === 'title') continue;
        expect(member.font.NameFarEast).toBe('仿宋_GB2312');
      }
    }
  });

  it('组合 preflight 期间改文字：末次核对拒绝组写，变化成员不写', async () => {
    const host = createGroupHost({
      paragraphs: makeBodyDoc(5),
      combinedFontPromise: 'deferred',
    });
    host.nonTableSignal = true;
    vi.useFakeTimers();
    try {
      const runtime = globalThis as { WPSOpenApi?: unknown };
      runtime.WPSOpenApi = host.api;
      const resultPromise = executeOneShotLayoutApply();
      // 推进到能力预检触达（组合 Font getter 被读取）。
      let guard = 0;
      while (host.groupFontAccessCount() === 0 && guard < 100) {
        await vi.advanceTimersByTimeAsync(50);
        guard += 1;
      }
      expect(host.groupFontAccessCount()).toBeGreaterThan(0);
      // 预检 await 期间用户改字；随后预检层才变为可用。
      const edited = host.members[2];
      if (edited !== undefined) edited.text = '预检期间改掉的正文。\r';
      host.resolveGroupFonts();
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({ ok: true });
      // 末次核对发现组合 Range 文本已过期：零组写，未开始任何组通道写入。
      expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
      // 变化成员不写；其余成员逐段套用。
      expect(memberState(host, 'body2').text).toBe('预检期间改掉的正文。\r');
      expect(memberState(host, 'body2').font.NameFarEast).toBe('');
      for (const tag of ['body1', 'body3', 'body4']) {
        expect(memberState(host, tag).font.NameFarEast).toBe('仿宋_GB2312');
      }
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it('超长单段（>8192）不入待合并队列：原样逐段套用，两侧组不跨它', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: `超长${'正文'.repeat(4500)}\r`, tag: 'big' },
        { text: BODY_TEXT(2), tag: 'body2' },
      ],
    });
    expect(host.members[2]?.text.length).toBeGreaterThan(8192);
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 4 });
    // 超长段不走待合并队列：成员通道直接套用，文字一字不改。
    expect(
      host.events.some((entry) => entry.startsWith('member:big:NameFarEast')),
    ).toBe(true);
    expect(memberState(host, 'big').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'big').text).toBe(`超长${'正文'.repeat(4500)}\r`);
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('组原文总长度上限严格兑现：超限即先排空再入队，不超限组写', async () => {
    const longBody = (n: number): string => `第${n}段${'很长的正文内容。'.repeat(625)}\r`;
    expect(longBody(1).length).toBe(5004);
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: longBody(1), tag: 'long1' },
        { text: longBody(2), tag: 'long2' },
      ],
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 3 });
    // 5001+5001 > 8192：第二段入队前先排空，两段都只能单段写。
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    expect(memberState(host, 'long1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'long2').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('16 段成员上限：满组即组写一次，第 17 段单独套用', async () => {
    const host = createGroupHost({ paragraphs: makeBodyDoc(18) });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 18 });
    expect(
      host.events.filter((entry) => entry === 'group:Font.NameFarEast').length,
    ).toBe(1);
    // 第 17 段（body17）走成员通道。
    expect(
      host.events.some((entry) => entry.startsWith('member:body17:NameFarEast')),
    ).toBe(true);
    // 16 个组内成员 + body17 + 标题。
    expect(result.ok && result.counts?.font?.success).toBe(18);
    expect(result.ok && result.performance?.stylePasses).toBe(3);
  });

  it('组写严格失败在段内 Text 路径触发：不被普通段落 catch 吞掉后继续写', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
        { text: '\u3000\u3000带手工缩进的第三段\r', tag: 'spaced' },
        { text: BODY_TEXT(4), tag: 'body4' },
      ],
      groupAlignmentThrows: true,
    });
    const result = await runHost(host, true);
    // spaced 的 Text 写前屏障触发待合并组排空 → 组写严格失败 →
    // 按既有 apply-failed 锁定，绝不吞掉后继续写后续段。
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@4:s' });
    expect(
      host.events.some((entry) => entry === 'group:Font.NameFarEast'),
    ).toBe(true);
    // spaced 与后续段都没有被继续写入。
    expect(
      host.events.some((entry) => entry.startsWith('member:spaced:NameFarEast')),
    ).toBe(false);
    expect(
      host.events.some((entry) => entry.startsWith('member:body4:NameFarEast')),
    ).toBe(false);
    expect(memberState(host, 'spaced').text).toBe('\u3000\u3000带手工缩进的第三段\r');
  });

  it('超过 200 段后的表格段仍按编辑器表格信号受保护', async () => {
    // 250 段，其中第 201~249 个正文段在表格中（编辑器 Information 明确为表格）。
    const paragraphs: GroupHostParagraphInput[] = [
      { text: '关于印发工作方案的通知\r', tag: 'title' },
    ];
    for (let index = 1; index <= 249; index += 1) {
      paragraphs.push({ text: BODY_TEXT(index), tag: `body${index}`, ...(index >= 201 ? { inTable: true } : {}) });
    }
    const host = createGroupHost({ paragraphs });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 201 });
    expect(memberState(host, 'body200').font.NameFarEast).toBe('仿宋_GB2312');
    for (let index = 201; index <= 249; index += 1) {
      expect(memberState(host, `body${index}`).font.NameFarEast).toBe('');
      expect(memberState(host, `body${index}`).pf.indent).toBe(0);
    }
  });

  it('遍历异常路径不遗留待合并正文：已入队成员仍被排空写入', async () => {
    // 段 4（body2 之后的段落代理）在 await 时抛错；此时 body1 已入队。
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
        { text: BODY_TEXT(3), tag: 'poisoned' },
        { text: BODY_TEXT(4), tag: 'body4' },
      ],
      poisonAt: 4,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 4 });
    // 抛错前的待合并正文在 finally 中排空：body1、body2 均已获得样式。
    expect(memberState(host, 'body1').pf.indent).toBe(2);
    expect(memberState(host, 'body2').pf.indent).toBe(2);
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
    // 抛错段被跳过不改；其后的正文照常套用。
    expect(memberState(host, 'poisoned').font.NameFarEast).toBe('');
    expect(memberState(host, 'poisoned').pf.indent).toBe(0);
    expect(memberState(host, 'body4').pf.indent).toBe(2);
    expect(memberState(host, 'poisoned').text).toBe(BODY_TEXT(3));
  });

  it('2 个正文待合并后 h2 为可写 thenable：快照缺 Font/PF 且 Doc.Range 不可用仍完整套用', async () => {
    const host = createGroupHost({
      paragraphs: [
        { text: '关于印发工作方案的通知\r', tag: 'title' },
        { text: BODY_TEXT(1), tag: 'body1' },
        { text: BODY_TEXT(2), tag: 'body2' },
        { text: '（一）总体要求\r', tag: 'h2', thenableRange: true },
      ],
      combinedConstructThrows: true,
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true, applied: 4 });
    // 排空屏障后的重定位必须保留 live 可写 thenable 代理（不被 async
    // return 同化成无格式快照）：字体与段落格式经 live 通道全部写齐。
    expect(memberState(host, 'h2').font).toMatchObject({
      NameFarEast: '楷体_GB2312',
      Name: '楷体_GB2312',
      Size: 16,
      Spacing: 0,
      Scaling: 100,
    });
    expect(memberState(host, 'h2').pf).toMatchObject({
      indent: 2,
      lineSpacing: 28,
      spaceBefore: 0,
      spaceAfter: 0,
      spacing: 0,
      widowControl: false,
      alignment: 3,
    });
    expect(memberState(host, 'h2').text).toBe('（一）总体要求\r');
    expect(
      host.events.some((entry) => entry.startsWith('member:h2:NameFarEast')),
    ).toBe(true);
    // 组合 Range 构造抛错：零组通道；两个正文段照常走逐段兼容回退。
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(false);
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
    expect(result.ok && result.counts?.font?.success).toBe(4);
  });

  it.each([
    ['h1', '一、总体要求', '黑体', 2, 3],
    ['h3', '1.总体要求', '仿宋_GB2312', 2, 3],
    ['h4', '（1）总体要求', '仿宋_GB2312', 2, 3],
    ['date', '2026年9月6日', '仿宋_GB2312', 0, 2],
    ['body', BODY_TEXT(3), '仿宋_GB2312', 2, 3],
  ] as const)(
    '屏障后重定位保留 live thenable：%s 段完整套用',
    async (tag, text, fontName, indent, alignment) => {
      const host = createGroupHost({
        paragraphs: [
          { text: '关于印发工作方案的通知\r', tag: 'title' },
          { text: BODY_TEXT(1), tag: 'body1' },
          { text: BODY_TEXT(2), tag: 'body2' },
          {
            text: `${text}\r`,
            tag,
            thenableRange: true,
            // 非组正文：Start/End 不可读，不能并入待合并队列，走排空后
            // 逐段路径（同样经过屏障后重定位与 live thenable 保留）。
            ...(tag === 'body' ? { noOffsets: true } : {}),
          },
        ],
        combinedConstructThrows: true,
      });
      const result = await runHost(host, true);
      expect(result).toMatchObject({ ok: true, applied: 4 });
      expect(memberState(host, tag).font).toMatchObject({
        NameFarEast: fontName,
        Size: 16,
      });
      expect(memberState(host, tag).pf).toMatchObject({
        indent,
        alignment,
        lineSpacing: 28,
      });
      expect(memberState(host, tag).text).toBe(`${text}\r`);
      expect(
        host.events.some((entry) =>
          entry.startsWith(`member:${tag}:NameFarEast`),
        ),
      ).toBe(true);
    },
  );

  it('屏障期间 h2 从非表格移入表格：重定位复核正信号，字体保持未写', async () => {
    const paragraphs: GroupHostParagraphInput[] = [
      { text: '关于印发工作方案的通知\r', tag: 'title' },
      { text: BODY_TEXT(1), tag: 'body1' },
      { text: BODY_TEXT(2), tag: 'body2' },
      { text: '（一）总体要求\r', tag: 'h2', inTable: false },
    ];
    const host = createGroupHost({
      paragraphs,
      onFirstSettle: () => {
        // 首次屏障即排空待合并正文的 flushFormatBatch（宿主无 PageSetup，
        // 页边距不触发屏障）：h2 在该屏障 await 期间移入表格。
        const flipped = paragraphs[3];
        if (flipped !== undefined) flipped.inTable = true;
      },
    });
    const result = await runHost(host, true);
    expect(result).toMatchObject({ ok: true });
    // 走进等待前 h2 明确不在表格（旧检查通过）；屏障后重定位必须重新
    // 核对表格正信号：明确 yes 一律不写，字体/段落格式保持未写、文字不改。
    expect(memberState(host, 'h2').text).toBe('（一）总体要求\r');
    expect(memberState(host, 'h2').font.NameFarEast).toBe('');
    expect(memberState(host, 'h2').pf.indent).toBe(0);
    expect(
      host.events.some((entry) => entry.startsWith('member:h2:')),
    ).toBe(false);
    // 两个正文段照常组写。
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
    expect(memberState(host, 'body2').font.NameFarEast).toBe('仿宋_GB2312');
    expect(host.events.some((entry) => entry.startsWith('group:Font.'))).toBe(true);
  });

  it('注入函数保持 self-contained：无模块级运行时依赖', () => {
    // 注入函数序列化后必须不引用模块作用域标识符或 require/import。
    const source = executeOneShotLayoutApply.toString();
    expect(source).toContain('WPSOpenApi');
    expect(source).not.toMatch(/\brequire\s*\(/u);
    expect(source).not.toMatch(/\bimport\s*\(/u);
    // 2.1.60 起注入入口不带参数：表格只按当前编辑器判定。
    expect(executeOneShotLayoutApply.length).toBe(0);
  });
});

function memberState(host: GroupHost, tag: string): GroupHostMemberState {
  const member = host.members.find((entry) => entry.tag === tag);
  if (member === undefined) throw new Error(`unknown member ${tag}`);
  return member;
}

function snapshotText(host: GroupHost): Record<string, string> {
  return Object.fromEntries(host.members.map((member) => [member.tag, member.text]));
}


// The inspected host's numbering model is read-only here. Formatting still
// propagates through the same observable queued/public ranges as the baseline.
/** `tables`: tags of members the native model marks as table paragraphs; `incomplete`: rows it cannot vouch for. */
async function runInspectedHost(host: GroupHost, tables: readonly string[] = [], labels = new Map<number, string>(), incomplete = false) {
  const logic = {
    collectPapxs: (pos: number, len: number) => host.members.filter(m => m.start < pos + len && m.end > pos)
      .map(m => ({ pos: m.start, len: m.end - m.start, good: !incomplete,
        prop: { ...(labels.has(m.start) ? { list_id: 7, list_level: 0 } : {}), ...(tables.includes(m.tag) ? { nest_level: 1 } : {}) } })),
    specHidden: { getText: (pos: number, len: number) => ({ text: host.members.map(m => m.text).join('').slice(pos, pos + len) }) },
  };
  const doc = { getMainTextLength: () => host.members.at(-1)?.end ?? 0, getDataLogic: () => logic };
  const autonum = { doc, dataLogic: logic,
    getAutoNumNodeByPos: (pos: number) => ({ pos, end: host.members.find(m => m.start === pos)!.end,
      rawListId: 7, level: 0, isVirtual: false }),
    formatAutoNumNode: (node: { pos: number }) => labels.get(node.pos),
  };
  vi.stubGlobal('APP', { data: { doc, autonum } });
  vi.useFakeTimers();
  const build = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
    'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
    'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
  ].map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  try {
    const pending = runWith(host.api);
    await vi.runAllTimersAsync();
    return await pending;
  } finally { build.mockRestore(); vi.useRealTimers(); vi.unstubAllGlobals(); }
}

const mixedParagraphs = (): GroupHostParagraphInput[] => [
  { text: '关于印发工作方案的通知\r', tag: 'title' },
  { text: '一、总体要求\r', tag: 'h1' },
  { text: '正文第一段。\r', tag: 'body1' },
  { text: '（一）具体措施\r', tag: 'h2' },
  { text: '正文第二段。\r', tag: 'body2' },
  { text: '2026年9月29日\r', tag: 'date' },
];

describe('common formatting across paragraph roles on inspected hosts', () => {
  it('shares common fields with automatic headings and retains each heading font and label', async () => {
    const host = createGroupHost({ paragraphs: [
      { text: '关于印发方案的通知\r', tag: 'title' },
      { text: '自动标题甲\r', tag: 'auto1' }, { text: '自动标题乙\r', tag: 'auto2' },
      { text: '正文内容。\r', tag: 'body' },
    ] });
    const labels = new Map([[host.members[1]!.start, '一、'], [host.members[2]!.start, '（一）']]);
    const before = host.members.map(m => m.text);
    expect(await runInspectedHost(host, [], labels)).toMatchObject({ ok: true, applied: 4, counts: { title: { detected: 1 } } });
    expect(host.members.map(m => m.font.NameFarEast)).toEqual(['方正小标宋简体', '黑体', '楷体_GB2312', '仿宋_GB2312']);
    expect(host.members.map(m => m.text)).toEqual(before);
    expect([...labels.values()]).toEqual(['一、', '（一）']);
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(1);
  });

  it('stops if an automatic label changes after the common write', async () => {
    const labels = new Map<number, string>();
    const host = createGroupHost({ paragraphs: mixedParagraphs(), onCommonWrite: () => {
      labels.set(host.members[1]!.start, '（一）');
    } });
    labels.set(host.members[1]!.start, '一、');
    expect(await runInspectedHost(host, [], labels)).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@7:s' });
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(1);
    expect(host.events.some(e => e.startsWith('member:h1:'))).toBe(false);
  });

  it('stops after a paragraph changes between common and specific writes', async () => {
    const host = createGroupHost({ paragraphs: mixedParagraphs(), onCommonWrite: (current) => {
      current.members[1]!.text = '二、临时修改\r';
    } });
    expect(await runInspectedHost(host)).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@7:s' });
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(1);
    expect(host.events.some(e => e.startsWith('member:h1:'))).toBe(false);
    expect(host.events.some(e => e.startsWith('member:body'))).toBe(false);
  });

  it('keeps mixed-role batches bounded to 16 paragraphs', async () => {
    const paragraphs = Array.from({ length: 24 }, (_, i) => mixedParagraphs()[i % 6]!);
    const host = createGroupHost({ paragraphs: paragraphs.map((p, i) => ({ ...p, tag: String(i) })) });
    expect(await runInspectedHost(host)).toMatchObject({ ok: true, applied: 24 });
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(2);
    for (const [start, end] of host.documentRangeCalls) {
      expect(host.members.filter(m => m.start >= start && m.end <= end).length).toBeLessThanOrEqual(16);
    }
  });
  it.each([false, true])('matches every baseline field with delayed queue=%s', async (delayed) => {
    const baseline = createGroupHost({ paragraphs: mixedParagraphs(), delayed });
    const old = await runHost(baseline, true);
    const grouped = createGroupHost({ paragraphs: mixedParagraphs(), delayed });
    const result = await runInspectedHost(grouped);
    expect(result).toMatchObject({ ok: true, applied: 6, counts: {
      font: { success: 6 }, lineSpacing: { success: 6 }, firstLineIndent: { success: 6 }, alignment: { success: 6 },
    } });
    expect(snapshotMembers(grouped)).toEqual(snapshotMembers(baseline));
    const commonCalls = (host: GroupHost) => host.events.filter(e => /:(?:Font\.)?Spacing$|:LineSpacing$|:SpaceBefore$|:SpaceAfter$/u.test(e)).length;
    expect(commonCalls(grouped)).toBe(9);
    expect(commonCalls(baseline)).toBe(90);
    expect(result.ok && result.performance!.settleCalls).toBeLessThan(old.ok ? old.performance!.settleCalls : 0);
  });

  it('merges only when the native rows prove the range is not in a table', async () => {
    const proven = createGroupHost({ paragraphs: makeBodyDoc(4) });
    expect(await runInspectedHost(proven)).toMatchObject({ ok: true, applied: 4 });
    expect(proven.events.some(e => e.startsWith('group:Font.'))).toBe(true);
    const unproven = createGroupHost({ paragraphs: makeBodyDoc(4) });
    expect(await runInspectedHost(unproven, [], new Map(), true)).toMatchObject({ ok: true, applied: 4 });
    expect(unproven.events.some(e => e.startsWith('group:Font.'))).toBe(false);
    expect(memberState(unproven, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('does not merge on a public "not in a table" when the native rows cannot decide', async () => {
    // Audit A-04: the inspected build used to fall back to Information(12)=false as proof.
    const paragraphs = makeBodyDoc(4).map(p => ({ ...p, inTable: false }));
    const host = createGroupHost({ paragraphs });
    expect(await runInspectedHost(host, [], new Map(), true)).toMatchObject({ ok: true, applied: 4 });
    expect(host.events.some(e => e.startsWith('group:Font.'))).toBe(false);
    expect(memberState(host, 'body1').font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('keeps table paragraphs unchanged and breaks ranges on both sides', async () => {
    const paragraphs = mixedParagraphs();
    paragraphs.splice(3, 0, { text: '表格内容\r', tag: 'table', inTable: true });
    const host = createGroupHost({ paragraphs });
    const before = snapshotMembers(host)[3];
    expect(await runInspectedHost(host, ['table'])).toMatchObject({ ok: true, applied: 6 });
    expect(snapshotMembers(host)[3]).toEqual(before);
    expect(host.events.some(e => e.startsWith('member:table:'))).toBe(false);
  });

  it('does not replay after a common field rejects', async () => {
    const host = createGroupHost({ paragraphs: mixedParagraphs(), groupThrowingFields: ['LineSpacing'] });
    expect(await runInspectedHost(host)).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@7:s' });
    expect(host.events.some(e => e.startsWith('member:'))).toBe(false);
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(1);
  });

  it('keeps the common write single when a later role-specific group fails', async () => {
    const paragraphs = mixedParagraphs();
    paragraphs.splice(2, 0, { text: '二、落实责任\r', tag: 'h1b' });
    const host = createGroupHost({ paragraphs, groupAlignmentThrows: true });
    expect(await runInspectedHost(host)).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@8:s' });
    expect(host.events.filter(e => e === 'group:Font.Spacing')).toHaveLength(1);
    expect(host.events.some(e => e.startsWith('member:body'))).toBe(false);
  });
});
