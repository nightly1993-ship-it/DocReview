// 仅本机 127.0.0.1 的静态服务，供 WPS 在线模式加载项读取 addin/。
// POST /report 只把侧栏回报的白名单字段打印到终端，不写磁盘。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 3889;
const ROOT = fileURLToPath(new URL('./addin/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (req.method === 'POST' && url.pathname === '/report') {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) break;
    }
    console.log(`[report ${new Date().toISOString()}] ${body.slice(0, 4096)}`);
    res.writeHead(204).end();
    return;
  }
  const relative = normalize(url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1));
  const file = join(ROOT, relative);
  if (!file.startsWith(ROOT) || relative.split(sep).includes('..')) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(file);
    console.log(`[get] ${url.pathname}`);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch {
    console.log(`[404] ${url.pathname}`);
    res.writeHead(404).end();
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`DocReview WPS PoC: http://127.0.0.1:${PORT}/`));
