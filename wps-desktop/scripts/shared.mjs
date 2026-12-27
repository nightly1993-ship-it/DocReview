// 桌面版脚本共用的路径与小工具（只用 Node 内置模块）。
import { spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const REPO_ROOT = dirname(dirname(import.meta.dirname));
export const CONFIG = 'wps-desktop/vite.config.mjs';
export const RELEASE_DIR = join(REPO_ROOT, '.output/wps-desktop');
/** Release build parts (vite.config.mjs): the shell WPS checks, and the pane app opened from next to it. */
export const RELEASE_SHELL_DIR = join(RELEASE_DIR, 'shell');
export const RELEASE_APP_DIR = join(RELEASE_DIR, 'app');
export const BACKUP_ROOT = join(REPO_ROOT, '.output/backups');
export const JSADDONS_DIR = join(homedir(), 'Library/Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/wps/jsaddons');
export const PUBLISH_XML = join(JSADDONS_DIR, 'publish.xml');
export const ADDINS = {
  // 发布版离线安装：WPS 从 jsaddons/<name>_<version> 读文件，不需要本机服务。WPS 按名称和加载方式记录信任，
  // version 固定为 1，升级只替换文件夹内容，不会再弹信任框（真实版本见文件夹里的 build-info.json）。
  release: { name: 'DocReviewDesktop', version: '1' },
  // 调试版在线加载 desktop:dev 的本机服务，改代码后侧栏点「立即更新」即可。
  dev: { name: 'DocReviewDesktopDev', url: 'http://127.0.0.1:3891/' },
};
export const INSTALL_DIR = join(JSADDONS_DIR, `${ADDINS.release.name}_${ADDINS.release.version}`);
/**
 * The pane app, outside the folder WPS checks: WPS asks「已被修改，是否继续加载」at the next start whenever
 * the add-in folder's files change, so only the shell lives there and a release replaces just this folder.
 */
export const APP_FOLDER = `${ADDINS.release.name}-app`;
export const INSTALL_APP_DIR = join(JSADDONS_DIR, APP_FOLDER);

/**
 * 本加载项在 publish.xml 中的那一行。enable_dev 是 WPS 记录的“已信任并启用”（写 enable 会在启动时弹信任框，
 * 点「允许」后 WPS 自己改回 enable_dev）；debug 属性（空值也算）会在功能区加「打开JS调试器」，只给调试版。
 */
export function publishEntry(kind) {
  const addin = ADDINS[kind];
  if (kind === 'dev') {
    return `  <jspluginonline name="${addin.name}" type="wps" url="${addin.url}" debug="" enable="enable_dev" install="null" customDomain=""/>`;
  }
  return `  <jsplugin name="${addin.name}" type="wps" url="${addin.name}_${addin.version}" version="${addin.version}" enable="enable_dev" install="null" customDomain=""/>`;
}

const EMPTY_PUBLISH = '<?xml version="1.0" encoding="UTF-8"?>\n<jsplugins>\n</jsplugins>\n';

export function readPublishXml() {
  return existsSync(PUBLISH_XML) ? readFileSync(PUBLISH_XML, 'utf8') : null;
}

/** 本加载项现有的那一行（WPS 改写后属性顺序会变，只按名称找）。 */
export function publishLine(xml, kind) {
  return xml?.split('\n').find((line) => line.includes(`name="${ADDINS[kind].name}"`)) ?? null;
}

function withoutEntry(xml, kind) {
  return xml.split('\n').filter((line) => !line.includes(`name="${ADDINS[kind].name}"`)).join('\n');
}

/** 登记已是同一种加载方式和地址时不动文件；否则只改本加载项那一行，其他加载项保持不动，改前备份。 */
export function writePublishEntry(kind) {
  const existing = readPublishXml();
  const line = publishLine(existing, kind);
  const target = kind === 'dev' ? `url="${ADDINS.dev.url}"` : `url="${ADDINS.release.name}_${ADDINS.release.version}"`;
  const tag = kind === 'dev' ? '<jspluginonline ' : '<jsplugin ';
  if (line?.includes(tag) && line.includes(target)) return false;
  mkdirSync(JSADDONS_DIR, { recursive: true });
  if (existing != null) copyFileSync(PUBLISH_XML, `${PUBLISH_XML}.docreview-desktop-backup`);
  const base = existing != null && existing.includes('</jsplugins>') ? withoutEntry(existing, kind) : EMPTY_PUBLISH;
  writeFileSync(PUBLISH_XML, base.replace('</jsplugins>', `${publishEntry(kind)}\n</jsplugins>`));
  return true;
}

export function removePublishEntry(kind) {
  const existing = readPublishXml();
  if (existing == null || publishLine(existing, kind) == null) return false;
  writeFileSync(PUBLISH_XML, withoutEntry(existing, kind));
  return true;
}

/** Relative path → bytes of every file under `dir` (empty when it does not exist). */
function treeOf(dir) {
  const files = new Map();
  const walk = (at, prefix) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
      else files.set(`${prefix}${entry.name}`, readFileSync(path));
    }
  };
  if (existsSync(dir)) walk(dir, '');
  return files;
}

function sameTree(a, b) {
  const left = treeOf(a);
  const right = treeOf(b);
  return left.size === right.size && [...left].every(([name, bytes]) => right.get(name)?.equals(bytes) === true);
}

/** Replaces `target` with a copy of `source` (copied to a staging folder first, so WPS never reads half a folder). */
function replaceDir(source, target) {
  const staging = `${target}.installing`;
  rmSync(staging, { recursive: true, force: true });
  cpSync(source, staging, { recursive: true });
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
}

/**
 * Installs the release build into WPS: the pane app always, the shell only when its files differ from
 * what is installed (an identical shell keeps WPS from asking again). Returns whether the shell changed.
 */
export function installRelease() {
  replaceDir(RELEASE_APP_DIR, INSTALL_APP_DIR);
  if (sameTree(RELEASE_SHELL_DIR, INSTALL_DIR)) return { shellChanged: false };
  replaceDir(RELEASE_SHELL_DIR, INSTALL_DIR);
  return { shellChanged: true };
}

export function readJsonIfExists(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** 运行工作区自带的 vite（node_modules/.bin/vite），继承输出，返回退出码。 */
export function runVite(args, { wait = true } = {}) {
  const child = spawn(join(REPO_ROOT, 'node_modules/.bin/vite'), [...args, '--config', CONFIG], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (!wait) return child;
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}
