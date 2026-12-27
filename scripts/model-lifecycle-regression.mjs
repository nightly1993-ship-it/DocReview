/* global chrome, window, setInterval, clearInterval, setTimeout, clearTimeout, fetch, WebSocket */
// Isolated Chrome, synthetic localhost requests, actual built background bundle.
// CDP attaches to pages only: attaching a debugger to the worker invalidates this test.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
const require = createRequire(import.meta.url);
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => {
  module._compile(ts.transpileModule(require('node:fs').readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, file);
};
const { createDeepSeekPreset, authBindingOf } = require('../src/review/provider/provider-profile.ts');
const { OA_PAGE_ORIGIN } = require('../src/review/sender-policy.ts');
const legacy = process.env.DOCREVIEW_LIFECYCLE_MODE === 'legacy';
const selectedCase = process.env.DOCREVIEW_LIFECYCLE_CASE;
const duration = Number(process.env.DOCREVIEW_LIFECYCLE_STREAM_MS || 310_000);
const artifacts = resolve('.output/lifecycle-regression', legacy ? 'legacy' : 'current', selectedCase || 'combined');
await mkdir(artifacts, { recursive: true });
const fixture = join(artifacts, 'extension'); await mkdir(fixture, { recursive: true });
await copyFile(resolve('.output/chrome-mv3/background.js'), join(fixture, 'background.js'));
const client = async function () {
  window.addEventListener('message', async event => {
    if (event.source !== window || event.data?.type !== 'lifecycle-start') return;
    const { id, kind, legacy } = event.data;
    let port, timer;
    try {
      if (kind === 'review') {
        port = chrome.runtime.connect({ name: 'docreview-review-progress' });
        port.onMessage.addListener(() => {});
      }
      if (!legacy) timer = setInterval(() => {
        void chrome.runtime.sendMessage({ type: 'docreview-model-heartbeat', requestId: id }).catch(() => {});
      }, 20_000);
      const message = kind === 'review' ? { type: 'docreview-review', request: {
        requestId: id, profile: 'official-v1', locale: 'zh-CN', text: '合成正文',
      } } : { type: 'docreview-chat', messages: [{ role: 'user', content: '合成对话' }], ...(!legacy ? { requestId: id } : {}) };
      const result = await chrome.runtime.sendMessage(message);
      window.postMessage({ type: 'lifecycle-done', id, ok: result?.ok === true,
        error: result?.ok ? null : result?.error ?? 'missing-result' }, window.location.origin);
    } catch {
      window.postMessage({ type: 'lifecycle-done', id, ok: false, error: 'channel-closed' }, window.location.origin);
    } finally { clearInterval(timer); port?.disconnect(); }
  });
};
await writeFile(join(fixture, 'client.js'), `(${client.toString()})();`);
await writeFile(join(fixture, 'setup.html'), '<!doctype html><title>Synthetic lifecycle setup</title>');
await writeFile(join(fixture, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'DocReview lifecycle fixture', version: '1.0',
  permissions: ['storage', 'scripting', 'webNavigation', 'identity'], host_permissions: ['http://127.0.0.1/*'],
  background: { service_worker: 'background.js' }, content_scripts: [{ matches: [`${OA_PAGE_ORIGIN}/*`], js: ['client.js'], run_at: 'document_start' }] }));
const received = new Set(), closedEarly = new Set();
const server = createServer(async (req, res) => {
  if (req.method !== 'POST') { res.end('<!doctype html><title>Synthetic model test</title>'); return; }
  let raw = ''; for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw), id = body.model; received.add(id);
  const content = id.startsWith('review') ? '{"schemaVersion":1,"issues":[]}' : '合成完成';
  let done = false, heartbeat;
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': ready\n\n');
    heartbeat = setInterval(() => res.write(': alive\n\n'), 5000);
  }
  const timer = setTimeout(() => {
    done = true;
    if (body.stream) { clearInterval(heartbeat); res.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }
    else { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] })); }
  }, body.stream ? duration : 35_000);
  res.on('close', () => { clearTimeout(timer); clearInterval(heartbeat); if (!done) closedEarly.add(id); });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profileDir = await mkdtemp(join(tmpdir(), 'docreview-lifecycle-chrome-'));
const chromeProcess = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--enable-unsafe-extension-debugging', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
], { stdio: 'ignore' });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws;
try {
  let port;
  for (let tries = 0; tries < 100; tries++) {
    try { port = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await wait(100); }
  }
  assert.ok(port, 'Chrome did not start');
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0; const pending = new Map();
  const simulatedSessions = new Set();
  const syntheticHtml = Buffer.from('<!doctype html><title>Synthetic model test</title>', 'utf8').toString('base64');
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  ws.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.method === 'Fetch.requestPaused' && simulatedSessions.has(data.sessionId)) {
      const { requestId, request } = data.params;
      if (request.url.startsWith(`${OA_PAGE_ORIGIN}/`)) {
        void send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: syntheticHtml,
        }, data.sessionId).catch(() => {});
      } else {
        void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, data.sessionId).catch(() => {});
      }
      return;
    }
    if (!data.id) return; const p = pending.get(data.id); if (!p) return;
    pending.delete(data.id); if (data.error) p.reject(new Error(data.error.message)); else p.resolve(data.result);
  };
  const { id: extensionId } = await send('Extensions.loadUnpacked', { path: fixture });
  const attachPage = async url => {
    const { targetId } = await send('Target.createTarget', { url });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId); return sessionId;
  };
  const attachOaPage = async url => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    simulatedSessions.add(sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Page.enable', {}, sessionId);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId);
    await send('Page.navigate', { url }, sessionId);
    for (let tries = 0; tries < 100; tries++) {
      const ready = await evaluate(sessionId, `document.readyState === 'complete' && location.origin === ${JSON.stringify(OA_PAGE_ORIGIN)}`).catch(() => false);
      if (ready) return sessionId;
      await wait(50);
    }
    throw new Error('Synthetic OA page did not finish loading');
  };
  const evaluate = async (session, expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
    if (result.exceptionDetails) throw new Error('Synthetic page evaluation failed');
    return result.result.value;
  };
  const setup = await attachPage(`chrome-extension://${extensionId}/setup.html`);
  const cases = [];
  for (const kind of ['review', 'chat']) for (const stream of [false, true]) {
    const id = `${kind}-${stream ? 'stream' : 'delayed'}`;
    if (selectedCase && id !== selectedCase) continue;
    const profile = { ...createDeepSeekPreset(), id: 'synthetic', baseUrl: origin, model: id,
      thinkingFormat: 'none', compat: { stream }, maxTokens: 16384 };
    await evaluate(setup, `chrome.storage.local.set(${JSON.stringify({ providerProfiles: [profile], activeProviderId: profile.id,
      'providerSecret:synthetic': { value: 'synthetic-test-only', binding: authBindingOf(profile), generation: 1 },
      'providerSecretGen:synthetic': 1, modelOutputBudgetUpgradeV239: true })})`);
    const session = await attachOaPage(`${OA_PAGE_ORIGIN}/test?id=${id}`);
    await evaluate(session, `window.auditResult=null;window.addEventListener('message',e=>{if(e.source===window && e.data?.type==='lifecycle-done')window.auditResult=e.data;});window.postMessage(${JSON.stringify({ type: 'lifecycle-start', id, kind, legacy })},location.origin);`);
    for (let tries = 0; tries < 100 && !received.has(id); tries++) {
      const early = await evaluate(session, 'window.auditResult');
      if (early !== null && !early.ok) {
        assert.fail(`${id} failed before reaching synthetic server: ${early.error}`);
      }
      await wait(100);
    }
    assert.ok(received.has(id), `${id} never reached synthetic server`);
    cases.push({ id, session, started: Date.now() });
  }
  assert.ok(cases.length > 0, 'Unknown lifecycle case');
  let workerAttached = false, ticks = 0;
  while (cases.some(c => !c.result) && ticks++ < Math.ceil((duration + 60_000) / 1000)) {
    await wait(1000);
    const targets = await send('Target.getTargets');
    workerAttached ||= targets.targetInfos.some(t => t.type === 'service_worker' && t.attached);
    for (const c of cases) if (!c.result) c.result = await evaluate(c.session, 'window.auditResult');
    if (ticks % 30 === 0) console.log(JSON.stringify({ mode: legacy ? 'legacy' : 'current', elapsedSeconds: ticks,
      finished: cases.filter(c => c.result).length, workerDebuggerAttached: workerAttached }));
  }
  const report = { mode: legacy ? 'legacy' : 'current', chrome: version.Browser, streamMs: duration,
    workerDebuggerAttached: workerAttached, cases: cases.map(c => ({ id: c.id, ...c.result, closedEarly: closedEarly.has(c.id) })) };
  await writeFile(join(artifacts, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.equal(workerAttached, false, 'Worker debugger changes lifecycle behavior');
  if (!legacy) assert.ok(cases.every(c => c.result?.ok), 'One or more long requests failed');
} finally {
  ws?.close(); chromeProcess.kill('SIGTERM');
  await new Promise(resolve => { if (chromeProcess.exitCode !== null) resolve(); else chromeProcess.once('exit', resolve); });
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profileDir, { recursive: true, force: true });
}
