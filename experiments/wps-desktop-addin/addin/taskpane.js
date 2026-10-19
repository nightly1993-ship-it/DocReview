// PoC 侧栏：只验证宿主能力，不复用正式扩展代码。
// 回报给本机 server.mjs 的只有白名单数值、布尔和状态，不含正文、Key 或文档路径。

const $ = (id) => document.getElementById(id);

async function val(x) {
  return x && typeof x.then === 'function' ? await x : x;
}

function report(step, data) {
  fetch('/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ step, ...data }),
  }).catch(() => {});
}

function show(id, ok, lines) {
  const el = $(id);
  el.className = ok ? 'ok' : 'fail';
  el.textContent = lines.join('\n');
}

function app() {
  return wps.WpsApplication();
}

async function activeDocument() {
  const doc = await val(app().ActiveDocument);
  if (!doc) throw new Error('没有打开的文档');
  return doc;
}

async function probe(label, fn) {
  try {
    const value = await val(fn());
    return `${label}: ${typeof value === 'string' ? JSON.stringify(value) : value}`;
  } catch (e) {
    return `${label}: 读取失败 ${e && e.message ? e.message : e}`;
  }
}

function renderEnv() {
  const hasWps = typeof wps !== 'undefined';
  let build;
  try { build = hasWps ? String(app().Build) : '无 wps 对象'; } catch (e) { build = `读取失败 ${e.message}`; }
  $('env').textContent = `wps 对象: ${hasWps ? '有' : '无'}；Build: ${build}；页面来源: ${location.origin}`;
  let apiSync;
  try { apiSync = hasWps && typeof app().Documents?.then !== 'function'; } catch { apiSync = null; }
  report('env', { hasWps, build, apiSync });
}

async function readDocument() {
  try {
    const doc = await activeDocument();
    const started = performance.now();
    const text = await val(doc.Content.Text);
    const elapsed = Math.round(performance.now() - started);
    const paragraphs = await val(doc.Paragraphs.Count);
    // 网页版 WebOffice 读不到或要走内部命令的对象，桌面版逐项探测。
    const p1 = doc.Paragraphs.Item(1);
    const probes = await Promise.all([
      probe('字符数(Characters.Count)', () => doc.Characters.Count),
      probe('修订数(Revisions.Count)', () => doc.Revisions.Count),
      probe('修订模式(TrackRevisions)', () => doc.TrackRevisions),
      probe('表格数(Tables.Count)', () => doc.Tables.Count),
      probe('是否已保存(Saved)', () => doc.Saved),
      probe('上边距磅(PageSetup.TopMargin)', () => doc.Sections.Item(1).PageSetup.TopMargin),
      probe('第1段字体(Font.NameFarEast)', () => p1.Range.Font.NameFarEast),
      probe('第1段字号(Font.Size)', () => p1.Range.Font.Size),
      probe('第1段孤行控制(WidowControl)', () => p1.Format.WidowControl),
      probe('第1段右缩进(RightIndent)', () => p1.Format.RightIndent),
      probe('第1段编号(ListFormat.ListString)', () => p1.Range.ListFormat.ListString),
    ]);
    show('readOut', true, [
      `段落数: ${paragraphs}；Content.Text 长度: ${text.length}；读取耗时: ${elapsed}ms`,
      `前 80 字: ${text.slice(0, 80)}`,
      ...probes,
    ]);
    report('read', {
      ok: true,
      paragraphs,
      length: text.length,
      elapsedMs: elapsed,
      probesOk: probes.filter((line) => !line.includes('读取失败')).length,
      probesFailed: probes.filter((line) => line.includes('读取失败')).map((line) => line.split(':')[0]),
    });
  } catch (e) {
    show('readOut', false, [`读取失败: ${e.message}`]);
    report('read', { ok: false, error: String(e.message).slice(0, 120) });
  }
}

async function writeOnce() {
  const find = $('findText').value;
  const replacement = $('replaceText').value;
  try {
    if (!find) throw new Error('原文为空');
    const doc = await activeDocument();
    const before = await val(doc.Content.Text);
    const start = before.indexOf(find);
    if (start < 0) throw new Error('文档中找不到原文');
    if (before.indexOf(find, start + 1) >= 0) throw new Error('原文在文档中不唯一，拒绝写入');
    const end = start + find.length;
    const range = await val(doc.Range(start, end));
    const preCheck = await val(range.Text);
    // 写前复核：字符偏移与 Range 坐标不一致（域、隐藏文字等）时拒写。
    if (preCheck !== find) throw new Error(`写前复核不符：Range 文字为 ${JSON.stringify(preCheck)}`);
    range.Text = replacement;
    const after = await val(doc.Content.Text);
    const expected = before.slice(0, start) + replacement + before.slice(end);
    const rangeAfter = await val(doc.Range(start, start + replacement.length).Text);
    const ok = after === expected && rangeAfter === replacement;
    show('writeOut', ok, [
      `写前复核: 通过（位置 ${start}-${end}）`,
      `写后目标区间: ${JSON.stringify(rangeAfter)}`,
      `全文复读与预期一致: ${after === expected ? '是' : '否'}`,
      ok ? '结论: 写入并复读通过' : '结论: 复读不符，应锁定',
    ]);
    report('write', { ok, start, findLength: find.length, replacementLength: replacement.length, fullTextMatch: after === expected });
  } catch (e) {
    show('writeOut', false, [`写入失败: ${e.message}`]);
    report('write', { ok: false, error: String(e.message).split('：')[0].slice(0, 40) });
  }
}

async function callDeepSeek() {
  const key = $('apiKey').value.trim();
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const started = performance.now();
  try {
    // 只发合成句，不发文档正文。
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: '这是一条连接测试，请只回复“连接正常”。' }],
        max_tokens: 20,
        stream: false,
      }),
    });
    const elapsed = Math.round(performance.now() - started);
    const body = await response.json().catch(() => null);
    const reply = body?.choices?.[0]?.message?.content ?? '';
    const lines = [`HTTP ${response.status}；耗时 ${elapsed}ms`];
    if (response.status === 401) lines.push('跨域与网络正常（未带 Key 或 Key 无效，服务返回 401）');
    if (reply) lines.push(`模型 ${body.model} 回复: ${reply}`);
    if (body?.error?.message) lines.push(`服务说明: ${body.error.message}`);
    show('fetchOut', response.ok || response.status === 401, lines);
    report('fetch', { status: response.status, elapsedMs: elapsed, withKey: Boolean(key), model: body?.model ?? null, replied: Boolean(reply) });
  } catch (e) {
    show('fetchOut', false, [`请求失败（可能是跨域或网络被拦截）: ${e.message}`]);
    report('fetch', { status: 0, withKey: Boolean(key), error: String(e.message).slice(0, 120) });
  }
}

$('btnRead').addEventListener('click', readDocument);
$('btnWrite').addEventListener('click', writeOnce);
$('btnFetch').addEventListener('click', callDeepSeek);
renderEnv();
