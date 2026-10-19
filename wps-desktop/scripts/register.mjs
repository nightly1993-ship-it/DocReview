// 在 Mac 版 WPS 的 jsaddons/publish.xml 中登记或移除 DocReview 桌面加载项（在线模式，本机 HTTP）。
// 用法：node wps-desktop/scripts/register.mjs install | uninstall
// 只增删本加载项那一行，其他加载项保持不动；首次改动前备份原文件。
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const NAME = 'DocReviewDesktop';
const ADDIN_URL = 'http://127.0.0.1:3890/';
const DIR = join(homedir(), 'Library/Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/wps/jsaddons');
const FILE = join(DIR, 'publish.xml');
const ENTRY = `  <jspluginonline name="${NAME}" type="wps" url="${ADDIN_URL}" debug="" enable="enable_dev" install="null" customDomain=""/>`;
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<jsplugins>\n</jsplugins>\n';

async function readExisting() {
  try {
    return await readFile(FILE, 'utf8');
  } catch {
    return null;
  }
}

function withoutEntry(xml) {
  return xml
    .split('\n')
    .filter((line) => !line.includes(`name="${NAME}"`))
    .join('\n');
}

const action = process.argv[2];
const existing = await readExisting();

if (action === 'install') {
  await mkdir(DIR, { recursive: true });
  if (existing != null) await copyFile(FILE, `${FILE}.docreview-desktop-backup`);
  const base = existing != null && existing.includes('</jsplugins>') ? withoutEntry(existing) : EMPTY;
  await writeFile(FILE, base.replace('</jsplugins>', `${ENTRY}\n</jsplugins>`));
  console.log(`已登记 ${NAME}（${ADDIN_URL}）。请完全退出并重新打开 WPS。`);
} else if (action === 'uninstall') {
  if (existing == null) {
    console.log('publish.xml 不存在，无需移除。');
  } else {
    await writeFile(FILE, withoutEntry(existing));
    console.log(`已移除 ${NAME}。请完全退出并重新打开 WPS。`);
  }
} else {
  console.log('用法：node wps-desktop/scripts/register.mjs install | uninstall');
  process.exitCode = 1;
}
