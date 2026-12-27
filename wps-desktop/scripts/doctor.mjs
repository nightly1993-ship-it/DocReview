// 桌面版环境自检：WPS、加载项登记、发布产物与安装、调试服务、同步状态。只读，不改任何文件。
// 用法：node wps-desktop/scripts/doctor.mjs
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { runSyncCli } from '../../scripts/desktop-sync.mjs';
import { ADDINS, INSTALL_APP_DIR, INSTALL_DIR, RELEASE_APP_DIR, REPO_ROOT, publishLine, readPublishXml, readJsonIfExists } from './shared.mjs';

const WPS_APP = '/Applications/wpsoffice.app';
const results = [];
const ok = (text) => results.push(`✓ ${text}`);
const warn = (text, hint) => results.push(`! ${text}${hint ? `\n    → ${hint}` : ''}`);
const fail = (text, hint) => results.push(`✗ ${text}${hint ? `\n    → ${hint}` : ''}`);

function command(file, args) {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// 1. WPS
if (existsSync(WPS_APP)) {
  const version = command('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(WPS_APP, 'Contents/Info.plist')]);
  ok(`已安装 WPS ${version ?? '（版本未知）'}`);
  const running = command('pgrep', ['-f', 'Contents/MacOS/wpsoffice$']) !== null;
  if (running) ok('WPS 正在运行（刚登记或改了 ribbon.xml 时需完全退出再打开）');
  else warn('WPS 未运行');
} else {
  fail('没有找到 /Applications/wpsoffice.app', '安装 Mac 版 WPS；Windows 版尚未适配');
}

// 2. 加载项登记
const publish = readPublishXml();
const releaseLine = publishLine(publish, 'release');
const releaseFolder = `${ADDINS.release.name}_${ADDINS.release.version}`;
if (releaseLine?.includes('<jsplugin ') && releaseLine.includes(`url="${releaseFolder}"`)) ok(`已登记 ${ADDINS.release.name}（离线，${releaseFolder}）`);
else if (releaseLine) fail(`${ADDINS.release.name} 的登记不是离线安装（旧的在线登记需要本机服务）`, '运行 desktop:register install，然后完全退出并重开 WPS');
else fail(`未登记 ${ADDINS.release.name}`, '运行 desktop:release（会自动安装登记），然后完全退出并重开 WPS');
if (releaseLine?.includes('debug=')) warn('发布版登记带 debug 属性，功能区会出现「打开JS调试器」', '运行 desktop:register install');
const devLine = publishLine(publish, 'dev');
if (devLine?.includes(`url="${ADDINS.dev.url}"`)) ok(`已登记调试版 ${ADDINS.dev.name} → ${ADDINS.dev.url}`);
else if (devLine) fail(`${ADDINS.dev.name} 登记的地址不是 ${ADDINS.dev.url}`, '重新运行 desktop:register install --dev');
else warn(`未登记调试版 ${ADDINS.dev.name}（只在用 desktop:dev 调试时需要）`);

// 3. 发布产物
const version = readJsonIfExists(join(REPO_ROOT, 'wps-desktop/version.json'))?.version;
const baseline = readJsonIfExists(join(REPO_ROOT, 'wps-desktop/sync-baseline.json'));
const released = readJsonIfExists(join(RELEASE_APP_DIR, 'build-info.json'));
if (!released) {
  fail('还没有发布版产物 .output/wps-desktop', '运行 desktop:release');
} else {
  const builtAt = released.builtAt.slice(0, 19).replace('T', ' ');
  const stale = released.desktopVersion !== version || released.extensionBaseline !== (baseline?.extensionVersion ?? null);
  if (stale) {
    warn(`发布版是桌面版 ${released.desktopVersion}／同步自网页版 ${released.extensionBaseline}，源码已是 ${version}／${baseline?.extensionVersion}`, '确认同步完成后运行 desktop:release');
  } else {
    ok(`发布版：桌面版 ${released.desktopVersion}，同步自网页版 ${released.extensionBaseline ?? '未登记'}，构建于 ${builtAt} UTC`);
  }
}

// 4. 安装进 WPS 的版本
if (!existsSync(join(INSTALL_DIR, 'ribbon.xml'))) fail(`WPS 加载项文件夹里没有外壳（${INSTALL_DIR}）`, '运行 desktop:release 或 desktop:register install');
const installed = readJsonIfExists(join(INSTALL_APP_DIR, 'build-info.json'));
if (!installed) fail(`WPS 侧栏文件夹里没有发布版（${INSTALL_APP_DIR}）`, '运行 desktop:release 或 desktop:register install');
else if (released && installed.builtAt !== released.builtAt) warn(`WPS 里装的是 ${installed.desktopVersion}（${installed.builtAt}），与发布产物不一致`, '运行 desktop:register install');
else ok(`WPS 里装的是桌面版 ${installed.desktopVersion}`);

// 5. 调试服务（只在 desktop:dev 运行时有）
const served = await fetchJson(new URL('build-info.json', ADDINS.dev.url));
if (served) ok(`${ADDINS.dev.url} 正在提供调试版 ${served.desktopVersion}`);
else if (devLine) warn(`${ADDINS.dev.url} 无法访问：调试版侧栏打不开`, '需要调试时运行 desktop:dev');

// 6. 同步状态
const sync = JSON.parse(runSyncCli(REPO_ROOT, ['report', '--json']));
const pending = sync.counts.port + sync.counts.shared;
if (!baseline) warn('还没有同步基线', '运行 desktop:sync-mark');
else if (pending === 0) ok(`网页版自基线（${baseline.extensionVersion}，${baseline.markedAt}）以来没有影响桌面版的变化`);
else warn(`网页版自基线（${baseline.extensionVersion}）以来：需移植 ${sync.counts.port}，自动生效 ${sync.counts.shared}`, '运行 desktop:sync-report 查看明细，按 wps-desktop/SYNC.md 处理');
if (sync.staleMappings.length > 0) warn(`sync-map 有 ${sync.staleMappings.length} 条映射失效`, '运行 desktop:sync-report 查看并更新 wps-desktop/sync-map.json');

console.log(results.join('\n'));
process.exitCode = results.some((line) => line.startsWith('✗')) ? 1 : 0;
