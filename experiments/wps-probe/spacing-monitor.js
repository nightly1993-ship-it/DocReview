/** Temporary, observational instrumentation. No document writes or network calls. */
function installSpacingMonitor() {
  const key = '__docReviewSpacingMonitor';
  if (globalThis[key]) return { installed: false, reason: 'already-installed' };
  const started = performance.now();
  const records = [];
  const counts = Object.create(null);
  let omitted = 0;
  const restores = [];
  let total = 0;
  let active = true;
  const sensitive = /text|content|body|token|auth|cookie|secret|password|url|fingerprint|documentid|sessionid|fileid/i;
  const command = /^(method|command|cmd|action|event|type|eventName|methodName|commandName)$/i;
  const spacing = /spacing|spacebefore|spaceafter|beforelines|afterlines|lineunit|para.*(?:before|after)|^(before|after|unit)$/i;
  const identifier = /^[A-Za-z_$][A-Za-z0-9_.$:-]{0,79}$/;
  function summarize(input) {
    const shape = [];
    const names = [];
    const values = [];
    const binary = [];
    const seen = new WeakSet();
    let visited = 0;
    function walk(value, path, depth, field) {
      if (++visited > 180 || depth > 6) return;
      if (typeof value === 'string') {
        if (value.length <= 65536 && /^[\[{]/.test(value)) {
          try { walk(JSON.parse(value), path, depth + 1, field); } catch { /* opaque */ }
        } else if (command.test(field) && identifier.test(value)) names.push({ path, value });
        else if (/^arg\d+$/.test(field) && identifier.test(value) && /para|spacing|format|command/i.test(value)) names.push({ path, value });
        return;
      }
      if ((typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 10000)) && spacing.test(field)) {
        values.push({ path, value });
        return;
      }
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob) {
        binary.push({ path, bytes: value instanceof Blob ? value.size : value.byteLength });
        return;
      }
      let descriptors;
      try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { return; }
      for (const name of Object.keys(descriptors).slice(0, 48)) {
        if (sensitive.test(name) || !/^[A-Za-z0-9_$-]{1,48}$/.test(name)) continue;
        const desc = descriptors[name];
        if (!Object.hasOwn(desc, 'value')) continue; // never run getters
        const next = path ? `${path}.${name}` : name;
        if (shape.length < 60) shape.push(`${next}:${typeof desc.value}`);
        walk(desc.value, next, depth + 1, name);
      }
    }
    walk(input, '', 0, '');
    return { shape, names: names.slice(0, 12), values: values.slice(0, 24), binary: binary.slice(0, 8) };
  }
  function record(channel, args) {
    if (!active) return;
    try {
      const data = {};
      for (let i = 0; i < Math.min(args.length, 4); i++) data[`arg${i}`] = args[i];
      const summary = summarize(data);
      total++;
      counts[channel] = (counts[channel] ?? 0) + 1;
      // Keep command/form changes; aggregate opaque traffic and selection/heartbeat noise.
      const useful = summary.values.length > 0
        || summary.names.some(({ value }) => !/^(session\.ping|user\.selection\.change)$/.test(value))
        || /^editor\.|^ui\./.test(channel);
      if (!useful) { omitted++; return; }
      records.push({ ms: Math.round(performance.now() - started), channel, ...summary });
      if (records.length > 600) records.shift();
    } catch { /* monitoring must not affect the editor */ }
  }
  const hooked = [];
  function hook(holder, name, label, selectArgs) {
    if (!holder) return;
    const ownDescriptor = Object.getOwnPropertyDescriptor(holder, name);
    let descriptor = ownDescriptor;
    for (let proto = Object.getPrototypeOf(holder), depth = 0; !descriptor && proto && depth < 4; proto = Object.getPrototypeOf(proto), depth++) {
      descriptor = Object.getOwnPropertyDescriptor(proto, name);
    }
    if (!descriptor || typeof descriptor.value !== 'function' || !descriptor.writable) return;
    const original = descriptor.value;
    function observed(...args) {
      try {
        const selected = selectArgs ? selectArgs(args) : args;
        if (selected) record(label, selected);
      } catch { /* monitoring must not affect the editor */ }
      return Reflect.apply(original, this, args);
    }
    try {
      Object.defineProperty(holder, name, { ...descriptor, configurable: ownDescriptor ? descriptor.configurable : true, value: observed });
      restores.push(() => {
        if (Object.getOwnPropertyDescriptor(holder, name)?.value !== observed) return;
        if (ownDescriptor) Object.defineProperty(holder, name, ownDescriptor);
        else delete holder[name];
      });
      hooked.push(label);
    } catch { /* unavailable hook */ }
  }
  const editor = globalThis.APP?.view?.uilManager?.editHandler;
  const scalar = (value) => typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
  for (const name of ['setSpaceBefore', 'setSpaceAfter']) {
    hook(editor?.paraFormat, name, `editor.${name}`, (args) => [{
      spacingValue: scalar(args[0]), spacingUnit: scalar(args[1]), spacingAuto: scalar(args[2]),
    }]);
  }
  hook(editor?.cmdExecutor, 'exec', 'editor.spacingFormatOp', (args) => {
    const field = (value, key) => value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
    const cmd = args[0], param = field(cmd, 'param'), op = field(param, 'opType');
    if (field(cmd, 'name') !== 'formatOp' || (op !== 104 && op !== 105)) return null;
    return [{ spacingOpType: op, spacingValue: scalar(field(param, 'value')),
      spacingUnit: scalar(field(param, 'unit')), spacingAuto: scalar(field(param, 'isAuto')) }];
  });
  hook(globalThis.WPSNativeMessageChannel, 'invokeNativeMessageCallback', 'native.callback');
  hook(globalThis.WPSNativeMessageChannel?.messageHandle, 'callbackMessageHandle', 'native.reply');
  hook(globalThis.WPSNativeMessageChannel?.messageHandle, 'eventHandle', 'native.event');
  hook(globalThis.WebSocket?.prototype, 'send', 'websocket.send');
  hook(globalThis.Worker?.prototype, 'postMessage', 'worker.postMessage');
  hook(globalThis.MessagePort?.prototype, 'postMessage', 'port.postMessage');
  hook(globalThis.XMLHttpRequest?.prototype, 'send', 'xhr.send');
  const allowed = new Set([location.origin]);
  for (const origin of location.ancestorOrigins ?? []) allowed.add(origin);
  const onMessage = (event) => {
    if (allowed.has(event.origin) && (event.source === window || event.source === parent || event.source === top)) record('window.message', [event.data]);
  };
  window.addEventListener('message', onMessage);
  restores.push(() => window.removeEventListener('message', onMessage));
  const onInput = (event) => {
    const el = event.target;
    if (el instanceof HTMLInputElement && (el.type === 'number' || el.getAttribute('role') === 'spinbutton')) {
      const value = Number(el.value);
      if (Number.isFinite(value)) record(`ui.${event.type}`, [{ spacingValue: value }]);
    }
  };
  for (const type of ['input', 'change']) {
    document.addEventListener(type, onInput, true);
    restores.push(() => document.removeEventListener(type, onInput, true));
  }
  let timer;
  const snapshot = () => ({ active, elapsedMs: Math.round(performance.now() - started), total, omitted, counts: { ...counts }, hooked, records: records.slice() });
  const stop = () => {
    active = false;
    clearTimeout(timer);
    for (const restore of restores.reverse()) { try { restore(); } catch { /* best effort */ } }
    restores.length = 0;
    const result = snapshot();
    delete globalThis[key];
    return result;
  };
  globalThis[key] = { snapshot, stop, clear: () => {
    records.length = 0; total = 0; omitted = 0;
    for (const name of Object.keys(counts)) delete counts[name];
  } };
  timer = setTimeout(stop, 10 * 60 * 1000);
  return { installed: true, hooked, expiresAfterMinutes: 10 };
}
