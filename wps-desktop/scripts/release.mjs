// 发布桌面版：构建外壳与侧栏（.output/wps-desktop/shell、app）并离线安装进 WPS，或回退到上一次发布。
// 外壳装在 jsaddons/DocReviewDesktop_1（内容不变就不动，WPS 不会再问），侧栏装在旁边的 DocReviewDesktop-app。
// 用法：node wps-desktop/scripts/release.mjs [--allow-unsynced] | --rollback
//
// 发布前要求同步基线是最新的：网页版在基线之后若有影响桌面版的变化（需移植或自动生效），
// 先按 wps-desktop/SYNC.md 处理并 desktop:sync-mark；确需临时发布用 --allow-unsynced。
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { runSyncCli } from '../../scripts/desktop-sync.mjs';
import { BACKUP_ROOT, RELEASE_APP_DIR, RELEASE_DIR, REPO_ROOT, installRelease, readJsonIfExists, runVite, writePublishEntry } from './shared.mjs';

const BACKUP_PREFIX = 'wps-desktop-';

function timestamp() {
  return new Date().toISOString().replace(/[-:]/gu, '').replace('T', '-').slice(0, 15);
}

function backups() {
  if (!existsSync(BACKUP_ROOT)) return [];
  return readdirSync(BACKUP_ROOT).filter((name) => name.startsWith(BACKUP_PREFIX)).sort();
}

function rollback() {
  const latest = backups().at(-1);
  if (!latest) {
    console.error('没有可回退的桌面版备份。');
    return 1;
  }
  if (!existsSync(join(BACKUP_ROOT, latest, 'app', 'build-info.json'))) {
    console.error(`${latest} 是拆分外壳之前的旧格式备份，不能直接回退；请从源码重新发布需要的版本。`);
    return 1;
  }
  rmSync(RELEASE_DIR, { recursive: true, force: true });
  cpSync(join(BACKUP_ROOT, latest), RELEASE_DIR, { recursive: true });
  const info = readJsonIfExists(join(RELEASE_APP_DIR, 'build-info.json'));
  console.log(`已回退到 ${latest}（桌面版 ${info?.desktopVersion ?? '未知'}）。`);
  install();
  return 0;
}

async function release(allowUnsynced) {
  const sync = JSON.parse(runSyncCli(REPO_ROOT, ['report', '--json']));
  const pending = sync.counts.port + sync.counts.shared;
  if (pending > 0 && !allowUnsynced) {
    console.error(`同步基线之后网页版有 ${pending} 处影响桌面版的变化（需移植 ${sync.counts.port}，自动生效 ${sync.counts.shared}）。`);
    console.error('请先运行 desktop:sync-report，按 wps-desktop/SYNC.md 处理并 desktop:sync-mark 后再发布；确需临时发布加 --allow-unsynced。');
    return 1;
  }
  const previous = readJsonIfExists(join(RELEASE_APP_DIR, 'build-info.json')) ?? readJsonIfExists(join(RELEASE_DIR, 'build-info.json'));
  if (previous) {
    mkdirSync(BACKUP_ROOT, { recursive: true });
    const target = join(BACKUP_ROOT, `${BACKUP_PREFIX}${previous.desktopVersion}-${timestamp()}`);
    cpSync(RELEASE_DIR, target, { recursive: true });
    console.log(`已备份上一版到 ${target}`);
  }
  rmSync(RELEASE_DIR, { recursive: true, force: true });
  for (const mode of ['release-shell', 'release']) {
    const code = await runVite(['build', '--mode', mode]);
    if (code !== 0) return code;
  }
  const info = readJsonIfExists(join(RELEASE_APP_DIR, 'build-info.json'));
  console.log(`已发布桌面版 ${info.desktopVersion}（同步自网页版 ${info.extensionBaseline ?? '未登记'}）。`);
  install();
  console.log('回退：desktop:rollback');
  return 0;
}

function install() {
  const { shellChanged } = installRelease();
  const registered = writePublishEntry('release');
  if (registered || shellChanged) {
    console.log('已安装进 WPS；外壳（功能区）有变化：请完全退出并重新打开 WPS，启动时 WPS 会确认一次。');
  } else {
    console.log('已安装进 WPS（外壳未变，WPS 不会再确认）：已打开的侧栏点「立即更新」。');
  }
}

const args = process.argv.slice(2);
process.exitCode = args.includes('--rollback') ? rollback() : await release(args.includes('--allow-unsynced'));
