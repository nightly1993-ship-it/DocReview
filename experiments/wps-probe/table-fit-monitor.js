/** Temporary transparent observer; never invokes a table command or saves. */
function installTableFitMonitor() {
  const key = '__docReviewTableFitMonitor';
  if (globalThis[key]) return { installed: false, reason: 'already-installed' };
  const records = [], restores = [], hooked = [];
  const started = performance.now();
  let active = true, timer;
  const field = (o, k) => o && typeof o === 'object' ? Object.getOwnPropertyDescriptor(o, k)?.value : undefined;
  const numeric = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000000 ? v : undefined;
  function summarize(o) {
    const r = {};
    for (const name of ['pos', 'len', 'mode', 'typoWidth', 'error']) {
      const value = numeric(field(o, name));
      if (value !== undefined) r[name] = value;
    }
    return r;
  }
  function record(channel, data) {
    if (!active) return;
    records.push({ ms: Math.round(performance.now() - started), channel, ...data });
    if (records.length > 80) records.shift();
  }
  function hook(holder, name, label, select) {
    if (!holder) return;
    const own = Object.getOwnPropertyDescriptor(holder, name);
    let descriptor = own;
    for (let p = Object.getPrototypeOf(holder), i = 0; !descriptor && p && i < 4; p = Object.getPrototypeOf(p), i++) {
      descriptor = Object.getOwnPropertyDescriptor(p, name);
    }
    if (!descriptor?.writable || typeof descriptor.value !== 'function') return;
    const original = descriptor.value;
    function observed(...args) {
      let data;
      try { data = select(args); if (data) record(label, data); } catch { /* observational only */ }
      try {
        const result = Reflect.apply(original, this, args);
        try { if (data) record(`${label}.return`, { kind: typeof result, accepted: typeof result === 'boolean' ? result : undefined }); } catch { /* no impact */ }
        return result;
      } catch (error) {
        try { if (data) record(`${label}.throw`, {}); } catch { /* no impact */ }
        throw error;
      }
    }
    try {
      Object.defineProperty(holder, name, { ...descriptor, configurable: own ? descriptor.configurable : true, value: observed });
      restores.push(() => {
        if (Object.getOwnPropertyDescriptor(holder, name)?.value !== observed) return;
        if (own) Object.defineProperty(holder, name, own); else delete holder[name];
      });
      hooked.push(label);
    } catch { /* unavailable */ }
  }
  const app = globalThis.APP, editor = app?.view?.uilManager?.editHandler;
  hook(editor, 'autoAdjustTable', 'editor.autoAdjustTable', args => ({ ...summarize(args[0]), mode: numeric(args[1]) }));
  hook(editor?.cmdExecutor, 'exec', 'executor.exec', args => field(args[0], 'name') === 'autoAdjustTable' ? summarize(field(args[0], 'param')) : null);
  hook(app?.data?.api, 'sendCommandBlock', 'api.sendCommandBlock', args => args[0] === 'autoAdjustTable' ? summarize(args[1]) : null);
  hook(app?.data?.api, 'executeCmdCallback', 'api.reply', args => field(args[0], 'cmdName') === 'autoAdjustTable' ? summarize(args[0]) : null);
  const snapshot = () => ({ active, elapsedMs: Math.round(performance.now() - started), hooked, records: records.slice() });
  function stop() {
    active = false;
    clearTimeout(timer);
    for (const restore of restores.reverse()) { try { restore(); } catch { /* best effort */ } }
    restores.length = 0;
    delete globalThis[key];
    return snapshot();
  }
  globalThis[key] = { snapshot, stop };
  timer = setTimeout(stop, 10 * 60 * 1000);
  return { installed: true, hooked, expiresAfterMinutes: 10 };
}
