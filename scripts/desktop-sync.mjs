/**
 * 网页扩展 → WPS 桌面版的同步报告与基线登记。
 *
 * 基线（wps-desktop/sync-baseline.json）记录上次同步时 `src/`、`entrypoints/`
 * 每个文件的内容哈希，与 Git 提交状态无关，未提交的改动同样计入。报告把基线之后
 * 的变化分成四类：
 *   shared  —— 桌面版引用链能到达的共享模块，重建桌面版即自动生效，需要回归；
 *   port    —— sync-map 中桌面版已实现能力（ported）对应的网页版宿主文件，需要手动移植；
 *   planned —— sync-map 中桌面版尚未实现的能力，仅供参考；
 *   unused  —— 桌面版不使用的其余文件。
 *
 * 用法：node scripts/desktop-sync.mjs report [--json] | mark
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { collectDesktopReach, readBoundarySources, repoRootFromScript } from './desktop-boundary-gate.mjs';

export const BASELINE_PATH = 'wps-desktop/sync-baseline.json';
export const SYNC_MAP_PATH = 'wps-desktop/sync-map.json';
export const VERSION_PATH = 'wps-desktop/version.json';
const EXTENSION_ROOTS = ['src/', 'entrypoints/'];
const CATEGORY_ORDER = ['port', 'shared', 'planned', 'unused'];

/** @param {Map<string, string>} files */
export function hashExtensionFiles(files) {
  const hashes = {};
  for (const path of [...files.keys()].sort()) {
    if (!EXTENSION_ROOTS.some((root) => path.startsWith(root))) continue;
    hashes[path] = `sha256:${createHash('sha256').update(files.get(path)).digest('hex')}`;
  }
  return hashes;
}

/**
 * @param {{ baselineFiles: Record<string, string>, currentFiles: Record<string, string>,
 *   reached: Set<string>, syncMap: { capabilities: Array<{ id: string, name: string, status: string, extension: string[], desktop: string[] }> } }} input
 */
export function classifySyncChanges({ baselineFiles, currentFiles, reached, syncMap }) {
  const capabilityOf = new Map();
  const staleMappings = [];
  for (const capability of syncMap.capabilities) {
    for (const path of capability.extension) {
      capabilityOf.set(path, capability);
      if (!(path in currentFiles)) staleMappings.push({ capability: capability.id, path });
    }
  }
  const paths = new Set([...Object.keys(baselineFiles), ...Object.keys(currentFiles)]);
  const changes = [];
  for (const path of [...paths].sort()) {
    const before = baselineFiles[path];
    const after = currentFiles[path];
    if (before === after) continue;
    const change = before === undefined ? 'added' : after === undefined ? 'removed' : 'modified';
    const capability = capabilityOf.get(path);
    let category = 'unused';
    if (capability?.status === 'ported') category = 'port';
    else if (reached.has(path)) category = 'shared';
    else if (capability) category = 'planned';
    changes.push({ path, change, category, capability: capability?.id ?? null });
  }
  const counts = Object.fromEntries(CATEGORY_ORDER.map((category) => [
    category, changes.filter((item) => item.category === category).length,
  ]));
  return { changes, staleMappings, counts };
}

const CHANGE_TEXT = { added: '新增', modified: '修改', removed: '删除' };
const SECTION = {
  port: '需要手动移植（桌面版已实现的能力，网页版宿主层有变化）',
  shared: '自动进入桌面版（共享模块，重建桌面版即生效，需要回归）',
  planned: '桌面版尚未实现的能力（仅供参考）',
  unused: '桌面版未使用',
};

export function formatSyncReport(result, meta, syncMap) {
  const lines = [
    `基线：网页版 ${meta.baselineExtensionVersion ?? '未登记'} / 桌面版 ${meta.baselineDesktopVersion ?? '未登记'}（${meta.markedAt ?? '无记录'}）`,
    `当前：网页版 ${meta.extensionVersion} / 桌面版 ${meta.desktopVersion}`,
    `变化：需移植 ${result.counts.port}，自动生效 ${result.counts.shared}，未实现能力 ${result.counts.planned}，未使用 ${result.counts.unused}`,
  ];
  const capabilityName = new Map(syncMap.capabilities.map((item) => [item.id, item]));
  for (const category of CATEGORY_ORDER) {
    const items = result.changes.filter((item) => item.category === category);
    if (items.length === 0) continue;
    lines.push('', `## ${SECTION[category]}`);
    for (const item of category === 'unused' ? items.slice(0, 20) : items) {
      const capability = item.capability ? capabilityName.get(item.capability) : null;
      const target = category === 'port' && capability ? ` → ${capability.desktop.join('、')}` : '';
      const label = capability ? `［${capability.name}］` : '';
      lines.push(`- ${CHANGE_TEXT[item.change]} ${item.path}${label}${target}`);
    }
    if (category === 'unused' && items.length > 20) lines.push(`- ……另有 ${items.length - 20} 个`);
  }
  if (result.staleMappings.length > 0) {
    lines.push('', '## sync-map 映射失效（文件已不存在，请更新 wps-desktop/sync-map.json）');
    for (const item of result.staleMappings) lines.push(`- ${item.capability}: ${item.path}`);
  }
  lines.push('', result.counts.port + result.counts.shared === 0
    ? '结论：没有影响桌面版的变化。'
    : '结论：按 wps-desktop/SYNC.md 移植并回归后，运行 desktop:sync-mark 登记新基线。');
  return lines.join('\n');
}

/** 只校验桌面版这一侧可控的内容；网页版文件改名/删除由报告里的“映射失效”提示，不阻断网页版开发。 */
export function validateSyncMap(syncMap, desktopFileExists) {
  const problems = [];
  const ids = new Set();
  for (const capability of syncMap.capabilities ?? []) {
    if (typeof capability.id !== 'string' || ids.has(capability.id)) problems.push(`重复或缺失的 id：${capability.id}`);
    ids.add(capability.id);
    if (!['ported', 'planned'].includes(capability.status)) problems.push(`${capability.id}：status 只能是 ported 或 planned`);
    if (!Array.isArray(capability.extension) || capability.extension.length === 0) problems.push(`${capability.id}：extension 不能为空`);
    if (!Array.isArray(capability.desktop)) problems.push(`${capability.id}：desktop 必须是数组`);
    if (capability.status === 'ported' && (capability.desktop ?? []).length === 0) problems.push(`${capability.id}：已移植的能力必须写明桌面版文件`);
    for (const path of capability.desktop ?? []) {
      if (!path.startsWith('wps-desktop/') || !desktopFileExists(path)) problems.push(`${capability.id}：桌面版文件不存在 ${path}`);
    }
  }
  return problems;
}

function readJson(root, path) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

function currentState(root) {
  const files = readBoundarySources(root);
  return {
    hashes: hashExtensionFiles(files),
    reached: new Set(collectDesktopReach(files).keys()),
    extensionVersion: readJson(root, 'package.json').version,
    desktopVersion: readJson(root, VERSION_PATH).version,
  };
}

function gitHead(root) {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

export function readSyncMap(root) {
  return readJson(root, SYNC_MAP_PATH);
}

export function runSyncCli(root, args) {
  const [command, ...flags] = args;
  const state = currentState(root);
  if (command === 'mark') {
    const baseline = {
      extensionVersion: state.extensionVersion,
      desktopVersion: state.desktopVersion,
      markedAt: new Date().toISOString().slice(0, 10),
      gitHead: gitHead(root),
      files: state.hashes,
    };
    writeFileSync(join(root, BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`);
    return `已登记同步基线：网页版 ${baseline.extensionVersion} / 桌面版 ${baseline.desktopVersion}，${Object.keys(baseline.files).length} 个文件。`;
  }
  if (command === 'report') {
    const baseline = existsSync(join(root, BASELINE_PATH)) ? readJson(root, BASELINE_PATH) : { files: {} };
    const syncMap = readJson(root, SYNC_MAP_PATH);
    const result = classifySyncChanges({
      baselineFiles: baseline.files, currentFiles: state.hashes, reached: state.reached, syncMap,
    });
    if (flags.includes('--json')) return JSON.stringify(result, null, 2);
    return formatSyncReport(result, {
      baselineExtensionVersion: baseline.extensionVersion,
      baselineDesktopVersion: baseline.desktopVersion,
      markedAt: baseline.markedAt,
      extensionVersion: state.extensionVersion,
      desktopVersion: state.desktopVersion,
    }, syncMap);
  }
  throw new Error('用法：node scripts/desktop-sync.mjs report [--json] | mark');
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  try {
    console.log(runSyncCli(repoRootFromScript, process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
