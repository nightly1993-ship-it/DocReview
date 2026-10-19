// 在 Mac 版 WPS 的 jsaddons/publish.xml 中登记或移除 PoC 加载项。
// 用法：node register.mjs install | uninstall
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const NAME = 'DocReviewPoC';
const URL_ = 'http://127.0.0.1:3889/';
const DIR = join(homedir(), 'Library/Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/wps/jsaddons');
const FILE = join(DIR, 'publish.xml');
const ENTRY = `  <jspluginonline name="${NAME}" type="wps" url="${URL_}" debug="" enable="enable_dev" install="null" customDomain=""/>`;

async function current() {
  try {
    return await readFile(FILE, 'utf8');
  } catch {
    return null;
  }
}

const action = process.argv[2];
const existing = await current();
const withoutEntry = (existing ?? '')
  .split('\n')
  .filter((line) => !line.includes(`name="${NAME}"`))
  .join('\n');

if (action === 'install') {
  if (existing != null) await copyFile(FILE, `${FILE}.docreview-backup`);
  const base = withoutEntry.includes('<jsplugins>')
    ? withoutEntry
    : '<?xml version="1.0" encoding="UTF-8"?>\n<jsplugins>\n</jsplugins>\n';
  await writeFile(FILE, base.replace('</jsplugins>', `${ENTRY}\n</jsplugins>`));
  console.log(`已登记 ${NAME} → ${FILE}`);
} else if (action === 'uninstall') {
  if (existing == null) {
    console.log('publish.xml 不存在，无需移除');
  } else {
    await writeFile(FILE, withoutEntry);
    console.log(`已移除 ${NAME}`);
  }
} else {
  console.log('用法：node register.mjs install | uninstall');
  process.exitCode = 1;
}
