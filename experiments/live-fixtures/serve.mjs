// 本地样本服务：只监听 127.0.0.1，只读提供本目录下的构建器与样本数据（虚构内容）。
// 用法：node experiments/live-fixtures/serve.mjs   （默认端口 8765，可用 PORT 覆盖）
// DocReview 的 service worker 通过 fetch 取 lib/builder.js 与 build/<样本>.json，
// 再用 chrome.scripting.executeScript 注入 WPS 编辑器 frame 的 MAIN world 执行。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8765);
const types = { '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };

createServer(async (req, res) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Allow-Headers': '*',
    'Cache-Control': 'no-store',
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
  if (path === 'ping.json') { res.writeHead(200, { ...headers, 'Content-Type': types['.json'] }); res.end('{"ok":true}'); return; }
  if (path.includes('..') || !/^(lib|build)\/[\w.-]+\.(js|json)$/.test(path)) { res.writeHead(404, headers); res.end(); return; }
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { ...headers, 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, headers); res.end();
  }
}).listen(port, '127.0.0.1', () => console.log(`live-fixtures 服务已启动：http://127.0.0.1:${port}`));
