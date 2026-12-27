// DocReview 实测样本构建器（虚构样本专用）。
// 在 test 公文 WPS 编辑器 frame 的 MAIN world 中以 (0, eval)(本文件源码) 求值，得到
//   async (spec, op, opts) => 结果
// op：state（只读概况）| verify（只读核对）| build（复位并按样本重建，同步，限小样本）
//     | start（后台构建，立即返回）| job（取后台构建结果）| edits（修订编辑，S5）| track | accept
// 返回值只含布尔值、计数、段序号、耗时和格式数值，不返回正文。
//
// 已知宿主限制（2026-11-05 实测）：
// - formatOp 15（去编号）缺少编辑器“无编号”命令的字段时服务端不确认，编辑器此后全部命令排队卡死；
//   对没有编号的段落发此命令同样卡死。本构建器不发此命令。
// - 范围包含全文最后一个段落标记时只发已验证无碍的段落命令（行距 13、段距 104/105、孤行 115）。
(() => {
  'use strict';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const aw = async (v) => (v && typeof v.then === 'function' ? await v : v);
  const ALIGN = { left: 1, center: 2, right: 3, justify: 4 };
  const VERIFIED = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
    'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
  const FINAL_MARK_SAFE = new Set([13, 104, 105, 115]);

  const env = () => {
    const app = window.APP;
    const eh = app.view.uilManager.editHandler;
    return { app, doc: app.data.doc, eh, ex: eh.cmdExecutor, api: app.data.api, typo: app.data.typoinfo,
      auto: app.data.autonum, sel: eh.selection, pf: eh.paraFormat };
  };
  const pub = async () => aw((await aw(window.WPSOpenApi.Application)).ActiveDocument);
  const verifiedBuild = () => {
    const names = new Set(performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname.split('/').pop()));
    return VERIFIED.every((n) => names.has(n));
  };

  const waitIdle = async (maxMs = 20000, settle = 120) => {
    const { api, typo } = env();
    const t0 = performance.now();
    let stable = 0;
    while (performance.now() - t0 < maxMs) {
      let idle = false;
      try { idle = api.isWholeIdle() === true && api.hasQueryCommands() === false && typo.isupdating === false; } catch { idle = false; }
      stable = idle ? stable + 1 : 0;
      if (stable >= 3) { await sleep(settle); return true; }
      await sleep(100);
    }
    return false;
  };

  const val = (prop, key) => { try { return typeof prop.getPropVal === 'function' ? prop.getPropVal(key) : prop[key]; } catch { return undefined; } };

  const snap = () => {
    const { doc, auto } = env();
    const logic = doc.getDataLogic('final');
    const L = doc.getMainTextLength();
    const raw = logic.specHidden.prime.getText(0, L);
    const utils = doc.viewSettings.utils;
    const hidden = new Uint8Array(L);
    const chars = logic.collectChpxs(0, L);
    let hiddenRuns = 0;
    for (const c of chars) if (utils.isRevisionHiddenChp(c.prop)) { hiddenRuns++; hidden.fill(1, c.pos, c.pos + c.len); }
    if (hiddenRuns) logic.specHidden.hiddens.forEachHintInRange(0, L, (h) => { hidden.fill(1, h.pos, h.end); });
    const paras = logic.collectPapxs(0, L).map((p) => {
      const nest = val(p.prop, 'nest_level') ?? 0;
      const type = val(p.prop, 'para_type') ?? 0;
      const row = p.prop.table_row !== undefined;
      let vis = '';
      for (let i = p.pos; i < p.pos + p.len; i++) if (!hidden[i]) vis += raw[i];
      let label = null, level = null;
      const listId = val(p.prop, 'list_id');
      try {
        if (p.prop.hasAutoNum()) {
          const node = auto.getAutoNumNodeByPos(p.pos);
          label = auto.formatAutoNumNode(node);
          level = node.level;
        }
      } catch { label = '?'; }
      return { pos: p.pos, len: p.len, nest, type, row, body: nest === 0 && type === 0 && !row, vis, prop: p.prop, label, level, listId };
    });
    return { logic, L, raw, hidden, hiddenRuns, chars, paras };
  };
  const stripMark = (s) => s.replace(/\r$/u, '');

  let commandCount = 0;
  const fmtOp = (pos, len, param, L) => {
    const { ex } = env();
    let n = len;
    if (L !== undefined && pos + n >= L && !FINAL_MARK_SAFE.has(param.opType)) n = L - 1 - pos;
    if (n <= 0) return true;
    commandCount++;
    try { return ex.exec({ name: 'formatOp', param: { pos, len: n, rgs: [{ pos, len: n }], ...param } }) === true; } catch { return false; }
  };

  // 一个格式字段对应的命令。
  const fieldOps = (f, key) => {
    const v = f[key];
    switch (key) {
      case 'style': return [{ opType: 12, value: v }];
      case 'font': return [{ opType: 8, value: v }];
      case 'size': return [{ opType: 4, value: Math.round(v * 20) }];
      case 'bold': return [{ opType: 0, value: !!v }];
      case 'charSpacing': return [{ opType: 56, value: v }];
      case 'scale': return [{ opType: 55, value: v }];
      case 'align': return [{ opType: 11, value: ALIGN[v] ?? v }];
      case 'leftPt': return [{ opType: 101, value: v, unit: 0 }];
      case 'left': return f.leftPt !== undefined ? [] : [{ opType: 101, value: v, unit: 4 }];
      case 'firstPt': return [{ opType: 102, value: v, unit: 0 }];
      case 'first': return f.firstPt !== undefined ? [] : [{ opType: 102, value: v, unit: 4 }];
      case 'right': return [{ opType: 103, value: v, unit: 4 }];
      case 'line':
        if (v.exact !== undefined) return [{ opType: 13, rule: 4, value: v.exact, unit: 0 }];
        if (v.atLeast !== undefined) return [{ opType: 13, rule: 3, value: v.atLeast, unit: 0 }];
        if (v.multiple !== undefined) return [{ opType: 13, rule: 0, value: v.multiple, unit: 0 }];
        return [];
      case 'before': case 'after': {
        const opType = key === 'before' ? 104 : 105;
        if (typeof v === 'number') return [{ opType, value: v, unit: 0, isAuto: false }];
        if (v.lines !== undefined) return [{ opType, value: v.lines, unit: 4, isAuto: false }];
        if (v.auto) return [{ opType, value: 0, unit: 0, isAuto: true }];
        return [];
      }
      case 'widow': return [{ opType: 115, value: !!v }];
      default: return [];
    }
  };
  // 写入顺序：样式（会清字符格式）→ 字符格式 → 段落格式。
  const ORDER = ['style', 'font', 'size', 'bold', 'charSpacing', 'scale', 'align', 'leftPt', 'left', 'firstPt', 'first', 'right', 'line', 'before', 'after', 'widow'];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const applyFields = (pos, len, f, keys, L, failures, tag) => {
    for (const key of ORDER) {
      if (!keys.includes(key) || f[key] === undefined) continue;
      for (const op of fieldOps(f, key)) if (!fmtOp(pos, len, op, L)) failures.push(`${tag}:${key}`);
    }
  };
  const applyRuns = (pos, f, L, failures, tag) => {
    for (const run of f.runs ?? []) {
      const rp = pos + run.from, rl = run.to - run.from;
      if (run.font && !fmtOp(rp, rl, { opType: 8, value: run.font }, L)) failures.push(`${tag}:runFont`);
      if (run.size && !fmtOp(rp, rl, { opType: 4, value: Math.round(run.size * 20) }, L)) failures.push(`${tag}:runSize`);
      if (run.bold !== undefined && !fmtOp(rp, rl, { opType: 0, value: !!run.bold }, L)) failures.push(`${tag}:runBold`);
    }
  };

  const mmToPx = (mm) => mm / 25.4 * 96;
  const setSections = async (sections, failures) => {
    if (!Array.isArray(sections) || sections.length === 0) return 0;
    const d = await pub();
    const secs = await aw(d.Sections);
    const count = await aw(secs.Count);
    for (let i = 1; i <= count; i++) {
      const s = sections[Math.min(i, sections.length) - 1];
      try {
        const ps = await aw((await aw(secs.Item(i))).PageSetup);
        ps.PageWidth = mmToPx(s.width ?? 210);
        ps.PageHeight = mmToPx(s.height ?? 297);
        ps.TopMargin = mmToPx(s.top);
        ps.BottomMargin = mmToPx(s.bottom);
        ps.LeftMargin = mmToPx(s.left);
        ps.RightMargin = mmToPx(s.right);
      } catch { failures.push(`section${i}`); }
      await waitIdle(5000);
    }
    return count;
  };

  const visibleMap = () => {
    const s = snap();
    let v = '';
    const map = [];
    for (let i = 0; i < s.L; i++) if (!s.hidden[i]) { v += s.raw[i] === '\r' ? '\n' : s.raw[i]; map.push(i); }
    return { s, v, map };
  };
  const editOnce = async (edit) => {
    const d = await pub();
    const { v, map } = visibleMap();
    let at = -1, from = 0;
    for (let k = 0; k <= (edit.nth ?? 0); k++) { at = v.indexOf(edit.find, from); if (at < 0) break; from = at + 1; }
    if (at < 0) return { ok: false, reason: 'not-found' };
    const vs = at + (edit.offset ?? 0);
    const ve = edit.length !== undefined ? vs + edit.length : at + edit.find.length;
    const ns = vs < map.length ? map[vs] : map[map.length - 1] + 1;
    const ne = ve === vs ? ns : map[ve - 1] + 1;
    (await aw(d.Range(ns, ne))).Text = (edit.replace ?? '').replace(/\n/gu, '\r');
    await waitIdle(8000);
    return { ok: true };
  };

  const report = async (spec) => {
    const s = snap();
    const d = await pub();
    const body = s.paras.filter((p) => p.body);
    const cells = s.paras.filter((p) => !p.body && p.type !== 2 && !p.row);
    const exp = spec.expect ?? {};
    const out = { bodyCount: body.length, cellCount: cells.length };
    const mismatches = (actual, expected) => {
      const bad = [];
      for (let i = 0; i < Math.max(actual.length, expected.length); i++) if (stripMark(actual[i]?.vis ?? '') !== expected[i]) bad.push(i + 1);
      return bad.slice(0, 20);
    };
    if (exp.body) { out.expectedBody = exp.body.length; out.bodyMismatch = mismatches(body, exp.body); }
    if (exp.cells) { out.expectedCells = exp.cells.length; out.cellMismatch = mismatches(cells, exp.cells); }
    if (exp.labels) {
      out.labelMismatch = [];
      body.forEach((p, i) => { if ((p.label ?? null) !== (exp.labels[i] ?? null)) out.labelMismatch.push(i + 1); });
      out.labelMismatch = out.labelMismatch.slice(0, 20);
    }
    out.numbered = body.filter((p) => p.label).length;
    if (spec.plan?.body) {
      const fv = env().doc.fonttable.naked_fonts.vector;
      const name = (id) => (Number.isInteger(id) && id >= 0 && id < fv.length ? fv[id].private.name : undefined);
      const bad = {};
      const note = (k, i) => { const list = (bad[k] ??= []); if (list.length < 8) list.push(i + 1); };
      body.forEach((p, i) => {
        const f = spec.plan.body[i]?.fmt;
        if (!f) return;
        const pp = p.prop;
        if (f.align && val(pp, 'horizontal_align_mode') !== (ALIGN[f.align] ?? f.align)) note('align', i);
        if (f.first !== undefined && f.firstPt === undefined && val(pp, 'first_line_indent_chars') !== Math.round(f.first * 100)) note('first', i);
        if (f.right !== undefined && val(pp, 'right_indent_chars') !== Math.round(f.right * 100)) note('right', i);
        const line = val(pp, 'line_spacing');
        if (f.line?.exact !== undefined && !(line && line.rule === 'exact' && line.value === Math.round(f.line.exact * 20))) note('line', i);
        if (typeof f.before === 'number' && (val(pp, 'para_margin_before') !== f.before * 20 || val(pp, 'para_margin_before_auto') !== false)) note('before', i);
        if (typeof f.after === 'number' && (val(pp, 'para_margin_after') !== f.after * 20 || val(pp, 'para_margin_after_auto') !== false)) note('after', i);
        if (f.widow !== undefined && val(pp, 'widow_control') !== !!f.widow) note('widow', i);
        const first = s.chars.find((c) => c.pos + c.len > p.pos && c.pos < p.pos + p.len && !s.hidden[Math.max(c.pos, p.pos)]
          && /\S/u.test(s.raw.slice(Math.max(c.pos, p.pos), Math.min(c.pos + c.len, p.pos + p.len)).replace(/\r/gu, '')));
        if (!first) return;
        const lead = f.runs?.find((r) => r.from === 0);
        const wantFont = lead?.font ?? f.font;
        if (wantFont && name(val(first.prop, 'font_name_asia_east')) !== wantFont) note('font', i);
        const wantSize = lead?.size ?? f.size;
        if (wantSize && val(first.prop, 'font_size_normal') !== Math.round(wantSize * 20)) note('size', i);
        const wantBold = lead?.bold ?? f.bold;
        if (wantBold !== undefined && !!val(first.prop, 'bold') !== !!wantBold) note('bold', i);
      });
      out.formatMismatch = bad;
    }
    out.tables = await aw((await aw(d.Tables)).Count);
    out.sections = await aw((await aw(d.Sections)).Count);
    out.track = await aw(d.TrackRevisions);
    out.revisions = await aw((await aw(d.Revisions)).Count);
    out.hiddenMode = env().doc.viewSettings.utils.isRevisionHiddenMode();
    out.hiddenChars = s.hidden.reduce((a, b) => a + b, 0);
    out.nativeLength = s.L;
    out.visibleLength = s.L - out.hiddenChars;
    if (exp.tables !== undefined) out.tablesOk = out.tables === exp.tables;
    if (exp.sections !== undefined) out.sectionsOk = out.sections === exp.sections;
    out.ok = (!out.bodyMismatch || out.bodyMismatch.length === 0) && (!out.cellMismatch || out.cellMismatch.length === 0)
      && (!out.labelMismatch || out.labelMismatch.length === 0) && out.tablesOk !== false && out.sectionsOk !== false
      && Object.keys(out.formatMismatch ?? {}).length === 0;
    return out;
  };

  const build = async (spec) => {
    const t = { start: performance.now() };
    const lap = (k) => { t[k] = Math.round(performance.now() - t.start); };
    const failures = [];
    commandCount = 0;
    const e = env();
    const d = await pub();
    // 1. 复位：接受全部修订、关闭修订、清空正文。
    const revs = await aw(d.Revisions);
    if ((await aw(revs.Count)) > 0) { await aw(revs.AcceptAll()); await waitIdle(); }
    d.TrackRevisions = false;
    await waitIdle();
    (await aw(d.Content)).Text = '';
    if (!(await waitIdle())) failures.push('reset-idle');
    lap('reset');
    if (spec.html) {
      // 2. 粘贴 Word 格式 HTML（与 Ctrl+V 同一服务端 paste 命令）。
      await e.eh.pasteHtml(spec.html, { pos: 0, len: 0 });
      if (!(await waitIdle(90000))) failures.push('paste-idle');
      // 长内容分批落地：等正文段数到齐（含末尾多出的一个空段）再继续。
      const wantedParas = spec.expect?.body?.length;
      if (wantedParas !== undefined) {
        for (let i = 0; i < 150 && snap().paras.filter((p) => p.body).length < wantedParas; i++) await sleep(200);
        await waitIdle(20000);
      }
      lap('paste');
      // 3. 删除末尾多出的空段。
      let s = snap();
      const wanted = spec.expect?.body?.length;
      const body = s.paras.filter((p) => p.body);
      if (wanted !== undefined && body.length === wanted + 1 && stripMark(body[body.length - 1].vis) === ''
        && s.raw[s.L - 2] === '\r' && s.paras.length >= 2 && s.paras[s.paras.length - 2].body) {
        // 编辑器不接受单独删除段落标记，“上一字＋标记”替换也无效；把“倒数第二个标记＋全文末段标记”
        // 置空可行（全文末段标记保留，实际删掉一个标记，2026-11-05 实测）。
        (await aw(d.Range(s.L - 2, s.L))).Text = '';
        await waitIdle();
      }
      // 4. 逐段修正文字（从后往前，段落标记不动）。
      const fixText = async (list, expected, kind) => {
        if (!expected) return;
        if (list.length !== expected.length) { failures.push(`${kind}-count:${list.length}/${expected.length}`); return; }
        for (let i = list.length - 1; i >= 0; i--) {
          const p = list[i];
          if (stripMark(p.vis) === expected[i]) continue;
          const end = p.pos + p.len - (s.raw[p.pos + p.len - 1] === '\r' ? 1 : 0);
          (await aw(d.Range(p.pos, end))).Text = expected[i];
          await waitIdle(8000);
        }
      };
      s = snap();
      await fixText(s.paras.filter((p) => p.body), spec.expect?.body, 'body');
      s = snap();
      await fixText(s.paras.filter((p) => !p.body && p.type !== 2 && !p.row), spec.expect?.cells, 'cells');
      lap('text');
    } else if (spec.text !== undefined) {
      (await aw(d.Content)).Text = spec.text.replace(/\n/gu, '\r');
      await waitIdle();
      lap('text');
    }
    // 5. 格式：先按连续正文段写基础格式，再逐段写差异与段内片段；表格段按 cellFmt。
    const formatPass = async () => {
    let s = snap();
    const L = s.L;
    const base = spec.plan?.base ?? {};
    const plans = spec.plan?.body ?? [];
    const bodyParas = s.paras.filter((p) => p.body);
    const segments = [];
    let current = null;
    s.paras.forEach((p) => {
      if (!p.body) { current = null; return; }
      const i = bodyParas.indexOf(p);
      const listed = p.label !== null || (p.listId !== undefined && p.listId !== -1);
      if (current && current.listed === listed) { current.end = p.pos + p.len; current.items.push(i); }
      else { current = { start: p.pos, end: p.pos + p.len, listed, items: [i] }; segments.push(current); }
    });
    for (const seg of segments) {
      const keys = Object.keys(base).filter((k) => !(k === 'style' && seg.listed));
      applyFields(seg.start, seg.end - seg.start, base, keys, L, failures, `seg${seg.items[0] + 1}`);
    }
    bodyParas.forEach((p, i) => {
      const f = plans[i]?.fmt;
      if (!f) return;
      const keys = Object.keys(f).filter((k) => k !== 'runs' && !same(f[k], base[k]) && !(k === 'style' && p.label !== null));
      applyFields(p.pos, p.len, f, keys, L, failures, i + 1);
      applyRuns(p.pos, f, L, failures, i + 1);
    });
    if (spec.plan?.cellFmt) {
      const cf = spec.plan.cellFmt;
      s.paras.filter((p) => !p.body && p.type !== 2 && !p.row).forEach((p, i) => applyFields(p.pos, p.len, cf, Object.keys(cf), L, failures, `c${i + 1}`));
    }
    if (!(await waitIdle(90000))) failures.push('format-idle');
    };
    await formatPass();
    // 格式核对不过（位置在落地过程中偏移）时整体再写一遍；格式命令可重复执行。
    for (let pass = 0; pass < 2; pass++) {
      const check = await report(spec);
      if (Object.keys(check.formatMismatch ?? {}).length === 0) break;
      await sleep(1000);
      await waitIdle(20000);
      await formatPass();
    }
    let s = snap();
    lap('format');
    // 6. 编号调整（界面同一路径）：降级、重新编号、套用编号。
    for (const step of spec.plan?.numbering ?? []) {
      s = snap();
      const p = s.paras.filter((x) => x.body)[step.para - 1];
      if (!p) { failures.push(`numbering:${step.para}`); continue; }
      e.sel.setPosition(p.pos, p.pos);
      await sleep(60);
      if (step.apply) { e.pf.setList(step.apply.id, false, { pos: p.pos, len: p.len - 1 }, step.apply.gallery); await waitIdle(8000); }
      if (step.tab) for (let k = 0; k < step.tab; k++) { e.eh.insertTab(false); await waitIdle(8000); }
      if (step.restart) { e.eh.changeAutoNum(19); await waitIdle(8000); }
      if (step.continue) { e.eh.changeAutoNum(18); await waitIdle(8000); }
    }
    lap('numbering');
    await setSections(spec.sections, failures);
    lap('sections');
    if (spec.track) { d.TrackRevisions = true; await waitIdle(); }
    e.sel.setPosition(0, 0);
    lap('track');
    // 大段粘贴后编辑器分批落地（2026-11-05 S2：结束时一度只读到 138/157 段），未通过时稍等重核。
    let result = await report(spec);
    for (let retry = 0; retry < 5 && !result.ok; retry++) {
      await sleep(1500);
      await waitIdle(10000);
      result = await report(spec);
    }
    lap('total');
    delete t.start;
    return { ok: result.ok && failures.length === 0, failures: failures.slice(0, 30), commands: commandCount, timing: t, report: result };
  };

  const JOB = '__docreviewFixtureJob';
  return async function run(spec, op = 'state', opts = {}) {
    try {
      if (!window.APP || !window.WPSOpenApi) return { ok: false, reason: 'no-editor' };
      if (!verifiedBuild()) return { ok: false, reason: 'unverified-build' };
      if (op === 'state') return { ok: true, report: await report(spec ?? {}) };
      if (op === 'verify') return { ok: true, report: await report(spec) };
      if (op === 'build') return await build(spec);
      if (op === 'start') {
        if (window[JOB]?.state === 'running') return { ok: false, reason: 'job-running' };
        window[JOB] = { state: 'running', id: spec.id, started: Date.now() };
        build(spec).then((r) => { window[JOB] = { state: 'done', id: spec.id, result: r }; },
          (err) => { window[JOB] = { state: 'failed', id: spec.id, message: String(err && err.message || err).slice(0, 160) }; });
        return { ok: true, started: spec.id };
      }
      if (op === 'job') { const j = window[JOB] ?? { state: 'none' }; return { ...j, ...(j.started ? { elapsed: Date.now() - j.started } : {}) }; }
      if (op === 'track') { const d = await pub(); d.TrackRevisions = !!opts.on; await waitIdle(); return { ok: true, track: await aw(d.TrackRevisions) }; }
      if (op === 'accept') { const d = await pub(); await aw((await aw(d.Revisions)).AcceptAll()); await waitIdle(); return { ok: true, revisions: await aw((await aw(d.Revisions)).Count) }; }
      if (op === 'edits') {
        const done = [];
        for (const [i, edit] of (spec.edits ?? []).entries()) { const r = await editOnce(edit); done.push(r.ok ? i + 1 : -(i + 1)); }
        return { ok: done.every((x) => x > 0), done, report: await report({ expect: spec.expectAfterEdits ?? {} }) };
      }
      return { ok: false, reason: 'unknown-op' };
    } catch (err) {
      return { ok: false, reason: 'exception', message: String(err && err.message || err).slice(0, 160) };
    }
  };
})()
