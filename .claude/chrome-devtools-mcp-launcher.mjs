// Claude 桌面版 chrome-devtools MCP 启动器。由 chrome-devtools-mcp.sh 以 exec 方式运行，
// 使检查与子进程都归属于 node 程序本身（Claude 以 disclaimer 方式启动本地 MCP，不继承 Claude 的权限）。
// 端口文件可读 → 连接日常 Chrome（--autoConnect）；否则 → 启动独立调试 Chrome（固定资料夹，保留登录）。
// 日志只记时间、node 实际路径与模式，不记端口文件内容。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const logPath = path.join(here, '..', '.output', 'claude-setup', 'chrome-devtools-mcp.log');
const portFile = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/DevToolsActivePort');
const profile = path.join(os.homedir(), '.cache/chrome-devtools-mcp/docreview-profile');
const common = ['--categoryExtensions', '--no-usage-statistics', '--no-performance-crux', '--redact-network-headers'];

let mode;
let note;
try {
  fs.readFileSync(portFile);
  mode = ['--autoConnect'];
  note = '连接日常 Chrome';
} catch (error) {
  fs.mkdirSync(profile, { recursive: true });
  mode = ['--userDataDir', profile];
  note = `独立调试 Chrome（端口文件${error.code === 'ENOENT' ? '不存在' : `不可读 ${error.code}`}）`;
}
fs.mkdirSync(path.dirname(logPath), { recursive: true });
fs.appendFileSync(logPath, `== ${new Date().toLocaleString('zh-CN', { hour12: false })} pid=${process.pid} node=${fs.realpathSync(process.execPath)} 模式：${note}\n`);

const npxCli = fs.realpathSync(path.join(path.dirname(process.execPath), 'npx'));
const errFd = fs.openSync(logPath, 'a');
const child = spawn(process.execPath, [npxCli, '-y', 'chrome-devtools-mcp@1.9.0', ...mode, ...common], {
  stdio: ['inherit', 'inherit', errFd],
});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
