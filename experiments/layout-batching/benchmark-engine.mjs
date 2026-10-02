#!/usr/bin/env node
// 正式引擎基准：在同一个合成宿主上运行「逐段基线」与「正式组写」两条路径，
// 对照最终文字、全部格式字段、段落计数、实际 writeStyle 次数（stylePasses）
// 与引擎同步次数（settleCalls），并硬校验两条路径最终状态逐字段一致。
//
// 生产引擎通过 typescript.transpileModule 加载（无新依赖；产品代码不 import
// 本目录，本目录也不 import 产品代码——引擎文件是按路径读取后独立编译）。
// 脚本把引擎的屏障/沉降计时钳制到 1ms 以加速模拟；所有耗时输出均为合成
// 宿主上的模拟值，不代表真实 OA 性能。
//
// 用法：
//   node experiments/layout-batching/benchmark-engine.mjs [--paragraphs 300]
//   node experiments/layout-batching/benchmark-engine.mjs \
//     --baseline /path/to/旧版/one-shot-layout-apply.ts
//
// --baseline 指向旧版 self-contained 引擎文件时，额外运行旧引擎作为外部
// 基线；默认仅对比同一份新引擎的「无证据逐段」与「tableScanComplete 组写」。

/* global console, process -- Node CLI 脚本；eslint.config.js 未覆盖本目录的 globals */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const typescript = require('typescript');
const ENGINE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/wps/one-shot-layout-apply.ts',
);

// 模拟时钟：把引擎内部 setTimeout 全部钳制到 1ms（仅影响合成基准）。
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, 1, ...rest);

function loadEngine(enginePath) {
  const source = readFileSync(enginePath, 'utf8');
  const { outputText } = typescript.transpileModule(source, {
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2020,
    },
  });
  const module = { exports: {} };
  const localRequire = createRequire(enginePath);
  new Function('exports', 'require', 'module', outputText)(
    module.exports,
    localRequire,
    module,
  );
  const loaded = module.exports.executeOneShotLayoutApply;
  if (typeof loaded !== 'function') {
    throw new Error(`engine not found in ${enginePath}`);
  }
  return loaded;
}

const FONT_FIELDS = ['NameFarEast', 'Name', 'Size', 'Spacing', 'Scaling'];
const PF_FIELDS = [
  ['CharacterUnitFirstLineIndent', 'indent'],
  ['Alignment', 'alignment'],
  ['LineSpacing', 'lineSpacing'],
  ['SpaceBefore', 'spaceBefore'],
  ['SpaceAfter', 'spaceAfter'],
  ['SpaceBeforeAuto', 'spaceBeforeAuto'],
  ['SpaceAfterAuto', 'spaceAfterAuto'],
  ['LineUnitBefore', 'lineUnitBefore'],
  ['LineUnitAfter', 'lineUnitAfter'],
  ['Spacing', 'spacing'],
  ['WidowControl', 'widowControl'],
];

function bodyText(index) {
  return `正文内容第${index}段，用于合并验证。\r`;
}

/**
 * 合成宿主：真实 WPS 语义的连续 Start/End、\r 结尾段文本，以及跨段组合
 * Range（Font/ParagraphFormat 写只传播到该跨度的成员段）。不提供
 * Information 信号（组写证据只来自 tableScanComplete）；无 PageSetup/Tables。
 */
function createHost(paragraphCount) {
  const events = [];
  const members = [{ tag: 'title', text: '关于印发工作方案的通知\r' }];
  for (let index = 1; index < paragraphCount; index += 1) {
    members.push({ tag: `body${index}`, text: bodyText(index) });
  }
  let cursor = 0;
  for (const member of members) {
    member.start = cursor;
    member.end = cursor + member.text.length;
    cursor = member.end;
    member.font = { NameFarEast: '', Name: '', Size: 0, Spacing: 1, Scaling: 0 };
    member.pf = {
      indent: 0,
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
    };
  }

  const makeFont = (targets, label) => {
    const font = {};
    for (const property of FONT_FIELDS) {
      Object.defineProperty(font, property, {
        get: () => targets[0]?.font[property],
        set: (value) => {
          for (const member of targets) member.font[property] = value;
          events.push(`${label}:${property}`);
        },
        enumerable: true,
        configurable: true,
      });
    }
    return font;
  };

  const makePfLayer = (targets, label) => {
    const layer = {};
    for (const [property, key] of PF_FIELDS) {
      Object.defineProperty(layer, property, {
        get: () => targets[0]?.pf[key],
        set: (value) => {
          for (const member of targets) member.pf[key] = value;
          events.push(`${label}:${property}`);
        },
        enumerable: true,
        configurable: true,
      });
    }
    return layer;
  };

  // 与产品引擎的 live+snapshot 双层解析对齐：live 层 thenable，await 得到
  // 独立 snapshot 层，两层共享同一状态（与真实桥行为一致）。
  const makePfProxy = (targets, label) => {
    const snapshot = makePfLayer(targets, label);
    const live = makePfLayer(targets, label);
    Object.defineProperty(live, 'then', {
      value: (resolve) => resolve(snapshot),
      enumerable: false,
    });
    return live;
  };

  const makeMemberRange = (member) => {
    const range = {};
    Object.defineProperty(range, 'Text', {
      get: () => member.text,
      enumerable: true,
    });
    Object.defineProperty(range, 'Start', { get: () => member.start, enumerable: true });
    Object.defineProperty(range, 'End', { get: () => member.end, enumerable: true });
    Object.defineProperty(range, 'Font', {
      get: () => makeFont([member], 'member'),
      enumerable: true,
    });
    Object.defineProperty(range, 'ParagraphFormat', {
      get: () => makePfProxy([member], 'member'),
      enumerable: true,
    });
    return range;
  };

  const ranges = new Map(members.map((member) => [member.tag, makeMemberRange(member)]));

  const paragraphsCollection = {
    Count: members.length,
    Item: (index) => {
      const member = members[index - 1];
      if (member === undefined) throw new Error('paragraph index out of range');
      return { Range: ranges.get(member.tag) };
    },
  };

  const activeDocument = {
    Content: { Paragraphs: paragraphsCollection },
    Range: (start, end) => {
      const span = members.filter((member) => member.start >= start && member.end <= end);
      const first = span[0];
      const last = span[span.length - 1];
      if (first === undefined || first.start !== start || last.end !== end) {
        return undefined;
      }
      if (span.length === 1) {
        // 单段整段跨度：等同该段自己的 Range（现有兼容覆盖通道）。
        return ranges.get(first.tag);
      }
      const range = {};
      Object.defineProperty(range, 'Text', {
        get: () => span.map((member) => member.text).join(''),
        enumerable: true,
      });
      Object.defineProperty(range, 'Start', { get: () => start, enumerable: true });
      Object.defineProperty(range, 'End', { get: () => end, enumerable: true });
      Object.defineProperty(range, 'Font', {
        get: () => makeFont(span, 'group'),
        enumerable: true,
      });
      Object.defineProperty(range, 'ParagraphFormat', {
        get: () => makePfProxy(span, 'group'),
        enumerable: true,
      });
      return range;
    },
  };

  return {
    api: {
      Application: {
        WhenStacksEmpty: () => {
          events.push('settle');
        },
        ActiveDocument: activeDocument,
      },
    },
    members,
    events,
  };
}

function snapshot(host) {
  return JSON.stringify(
    host.members.map((member) => ({
      text: member.text,
      start: member.start,
      end: member.end,
      font: member.font,
      pf: member.pf,
    })),
  );
}

async function runEngine(label, engine, host, tablePrefixes, tableScanComplete) {
  const runtime = globalThis;
  const previous = runtime.WPSOpenApi;
  runtime.WPSOpenApi = host.api;
  const startedAt = Date.now();
  try {
    const outcome = await engine(tablePrefixes, tableScanComplete);
    if (!outcome.ok) throw new Error(`${label}: engine returned ${outcome.errorCode}`);
    return {
      label,
      applied: outcome.applied,
      counts: outcome.counts,
      performance: outcome.performance,
      simulatedMs: Date.now() - startedAt,
    };
  } finally {
    if (previous === undefined) delete runtime.WPSOpenApi;
    else runtime.WPSOpenApi = previous;
  }
}

function report(result) {
  const performance = result.performance ?? {};
  return {
    路径: result.label,
    applied: result.applied,
    字体成功: result.counts?.font?.success ?? 0,
    对齐成功: result.counts?.alignment?.success ?? 0,
    缩进成功: result.counts?.firstLineIndent?.success ?? 0,
    writeStyle次数: performance.stylePasses ?? 0,
    回退Pass: performance.fallbackPasses ?? 0,
    同步次数: performance.settleCalls ?? 0,
    模拟耗时ms: result.simulatedMs,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let paragraphCount = 300;
  let baselinePath;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--paragraphs') {
      paragraphCount = Number(args[index + 1]) || 300;
    }
    if (args[index] === '--baseline') {
      baselinePath = args[index + 1];
    }
  }
  const engine = loadEngine(ENGINE_PATH);

  // 基线：同一宿主、不带 tableScanComplete（无证据 → 逐段路径）。
  const baselineHost = createHost(paragraphCount);
  const baseline = await runEngine('逐段基线（无证据）', engine, baselineHost, [], false);

  // 组写：tableScanComplete=true（已保存 docx 完整解析证据）。
  const groupedHost = createHost(paragraphCount);
  const grouped = await runEngine(
    '正式组写（scanComplete）',
    engine,
    groupedHost,
    [],
    true,
  );

  const rows = [report(baseline), report(grouped)];
  if (snapshot(baselineHost) !== snapshot(groupedHost)) {
    throw new Error('最终状态不一致：逐段基线与组写结果存在字段差异');
  }
  if (baselinePath !== undefined) {
    const legacyEngine = loadEngine(path.resolve(baselinePath));
    const legacyHost = createHost(paragraphCount);
    // 旧引擎签名只有 tablePrefixes；第二个参数被旧引擎忽略。
    const legacy = await runEngine('旧引擎基线', legacyEngine, legacyHost, [], undefined);
    rows.push(report(legacy));
    if (snapshot(legacyHost) !== snapshot(groupedHost)) {
      throw new Error('最终状态不一致：旧引擎基线与组写结果存在字段差异');
    }
  }
  console.table(rows);
  console.log(
    `\n段数 ${paragraphCount}：最终文字/全字段/段计数逐字段一致（硬校验通过）；` +
      `writeStyle ${rows[0].writeStyle次数} → ${rows[1].writeStyle次数}，` +
      `同步 ${rows[0].同步次数} → ${rows[1].同步次数}。计时为合成宿主模拟值。`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
