// 在 Mac 版 WPS 的 jsaddons 中安装/登记或移除 DocReview 桌面加载项。
// 用法：node wps-desktop/scripts/register.mjs install | uninstall [--dev]
//   默认：发布版 DocReviewDesktop，离线安装外壳到 jsaddons/DocReviewDesktop_1、侧栏到 DocReviewDesktop-app（不需要本机服务；desktop:release 会自动做）
//   --dev：调试版 DocReviewDesktopDev → 127.0.0.1:3891（在线，配合 desktop:dev）
// 只增删本加载项那一行，其他加载项保持不动；改动前备份原文件。改完需完全退出并重开 WPS。
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { ADDINS, INSTALL_APP_DIR, INSTALL_DIR, RELEASE_APP_DIR, installRelease, removePublishEntry, writePublishEntry } from './shared.mjs';

const args = process.argv.slice(2);
const kind = args.includes('--dev') ? 'dev' : 'release';
const { name } = ADDINS[kind];

if (args[0] === 'install') {
  if (kind === 'release') {
    if (!existsSync(join(RELEASE_APP_DIR, 'build-info.json'))) {
      console.error('还没有发布版产物，请先运行 desktop:release（它会自动安装）。');
      process.exit(1);
    }
    installRelease();
  }
  const changed = writePublishEntry(kind);
  console.log(kind === 'release' ? `已安装 ${name} 到 ${INSTALL_DIR}。` : `已登记 ${name}（${ADDINS.dev.url}）。`);
  if (changed) console.log('登记有变化：请完全退出并重新打开 WPS。');
} else if (args[0] === 'uninstall') {
  const removed = removePublishEntry(kind);
  if (kind === 'release') {
    rmSync(INSTALL_DIR, { recursive: true, force: true });
    rmSync(INSTALL_APP_DIR, { recursive: true, force: true });
  }
  console.log(removed ? `已移除 ${name}。请完全退出并重新打开 WPS。` : `${name} 没有登记，无需移除。`);
} else {
  console.log('用法：node wps-desktop/scripts/register.mjs install | uninstall [--dev]');
  process.exitCode = 1;
}
