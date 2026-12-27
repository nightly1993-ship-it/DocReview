// 在 DocReview 的 service worker 中运行（chrome-devtools MCP evaluate_script，serviceWorkerId 选 DocReview 的 background.js）。
// 改下面三项后整段传入：id = 样本编号（build/<id>.json），op = state | build | verify | edits | track | accept，opts 见 builder.js。
// 只作用于标题含 “test” 的 OA 标签页里唯一的 WPS 编辑器 frame。需先运行 node serve.mjs。
async () => {
  const id = 's1', op = 'state', opts = {};
  const base = 'http://127.0.0.1:8765/';
  const [code, spec] = await Promise.all([
    fetch(base + 'lib/builder.js', { cache: 'no-store' }).then((r) => r.text()),
    id ? fetch(base + `build/${id}.json`, { cache: 'no-store' }).then((r) => r.json()) : null,
  ]);
  const tabs = await chrome.tabs.query({ url: 'http://192.168.1.2:8089/*' });
  const tab = tabs.find((t) => (t.title || '').includes('test'));
  if (!tab) return { ok: false, reason: 'no-test-tab' };
  const frames = (await chrome.webNavigation.getAllFrames({ tabId: tab.id }))
    .filter((f) => /^http:\/\/192\.168\.1\.[27]:8089\/weboffice\//u.test(f.url));
  if (frames.length !== 1) return { ok: false, reason: `wps-frames:${frames.length}` };
  const [r] = await chrome.scripting.executeScript({
    world: 'MAIN', target: { tabId: tab.id, frameIds: [frames[0].frameId] },
    func: (c, s, o, x) => (0, eval)(c)(s, o, x), args: [code, spec, op, opts],
  });
  return r.result;
}
