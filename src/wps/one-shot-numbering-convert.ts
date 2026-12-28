/**
 * M4 numbering one-shot (2.1.59): replace one automatic number with typed text.
 *
 * On the verified builds the only local command that changes automatic
 * numbering is formatOp List_ApplyToRange (15) with value 0: the executor's
 * setList runs setPapx(list_id = -1). It carries the fields of the editor's own
 * “无编号” command, which the server needs to confirm it. Applying or joining a
 * list is a server round trip whose result cannot be checked beforehand, so it
 * is never used.
 *
 * Removing one number renumbers the rest of its list, so the later items of
 * the same list are first frozen as typed text carrying their current labels,
 * from the end backwards: at every step every visible number stays the same.
 * The target item then gets the requested label ('' removes it).
 *
 * All preconditions are checked before the first command. Each step re-reads
 * the native model and compares the whole visible text and every other
 * automatic label. A failure after the first command returns verify-failed:
 * there is no restore (re-applying a list needs the server), no Undo, Save,
 * selection or view change, and nothing is replayed.
 *
 * Injected by executeScript: fully self-contained, no module-scope references.
 */

export interface OneShotNumberingConvertArgs {
  /** LF-normalized visible text the page verified just before this request. */
  text: string;
  /** 1-based LF line of the paragraph whose automatic number changes. */
  line: number;
  /** That paragraph's automatic label as the review showed it. */
  oldLabel: string;
  /** Typed label replacing it; '' removes the number. */
  newLabel: string;
  /** Background-issued epoch deadline (ms): refuse new commands once reached (W03). */
  deadlineAt?: number;
}

/** Why a conversion was refused before anything was written. */
export type NumberingConvertRefusal =
  | 'unverified-editor' | 'not-editable' | 'view' | 'state-changed' | 'table' | 'objects'
  | 'follow' | 'level-format' | 'size' | 'unsupported';

export type OneShotNumberingConvertOutcome =
  | { ok: true; converted: { line: number; label: string }[] }
  | { ok: false; errorCode: 'numbering-unsupported'; reason: NumberingConvertRefusal }
  | { ok: false; errorCode: 'no-wps-api' | 'verify-failed' };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotNumberingConvert(
  args: OneShotNumberingConvertArgs,
): Promise<OneShotNumberingConvertOutcome> {
  // Chrome serializes each one-shot in isolation. Match a whole deployment, never a mix.
  const matchesVerifiedBuild = (resources: ReadonlySet<string | undefined>): boolean => [
    [
      'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
      'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
    ],
    [
      'index-pc.217f3671.chunk.zh-CN.js', 'doc_application_pc.566f24f7.chunk.zh-CN.js',
      'doc_rc_handler_pc.843453cc.chunk.zh-CN.js', 'uilManager_pc.d50b276c.chunk.zh-CN.js',
      'app-ready-common.5036283c.chunk.zh-CN.js', 'app-ready-common-writer_core.53da242c.chunk.zh-CN.js',
      'pc.72d6c1eb.chunk.zh-CN.js', 'openapi.ccc77c06.chunk.zh-CN.js',
    ],
  ].some(build => build.every(name => resources.has(name)));
  type Obj = Record<string, unknown>;
  type Refusal = NumberingConvertRefusal;
  const obj = (v: unknown): v is Obj => v !== null && typeof v === 'object';
  const get = (v: unknown, k: string): unknown => { try { return obj(v) ? v[k] : undefined; } catch { return undefined; } };
  const call = (v: unknown, k: string, ...a: unknown[]): unknown => {
    const fn = get(v, k);
    return typeof fn === 'function' ? (fn as (...x: unknown[]) => unknown).apply(v, a) : undefined;
  };
  const val = (prop: unknown, key: string): unknown => {
    try { return typeof get(prop, 'getPropVal') === 'function' ? call(prop, 'getPropVal', key) : get(prop, key); }
    catch { return undefined; }
  };
  const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const validListId = (v: unknown): v is number | string =>
    integer(v) || (typeof v === 'string' && v.length > 0 && v.length <= 128 && v !== '-1' &&
      ![...v].some(c => /\s/u.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127));
  const integerOrSigned = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 1_000_000;
  const sane = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64 &&
    ![...v].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
  const maybeAwait = async (value: unknown): Promise<unknown> =>
    obj(value) && typeof (value as { then?: unknown }).then === 'function' ? await (value as unknown as PromiseLike<unknown>) : value;
  const refuse = (reason: Refusal): OneShotNumberingConvertOutcome => ({ ok: false, errorCode: 'numbering-unsupported', reason });
  const deadlineAt =
    typeof args?.deadlineAt === 'number' && Number.isFinite(args.deadlineAt)
      ? args.deadlineAt
      : undefined;
  const deadlineStartPerf =
    deadlineAt !== undefined && typeof performance?.now === 'function'
      ? performance.now()
      : undefined;
  const deadlineBudgetMs =
    deadlineAt !== undefined ? Math.max(0, deadlineAt - Date.now()) : undefined;
  const isExpired = (): boolean => {
    if (deadlineAt === undefined) return false;
    if (Date.now() >= deadlineAt) return true;
    if (deadlineStartPerf !== undefined && deadlineBudgetMs !== undefined) {
      return performance.now() - deadlineStartPerf >= deadlineBudgetMs;
    }
    return false;
  };

  let mutated = false;
  try {
    if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
    if (typeof args?.text !== 'string' || args.text.length === 0 || args.text.length > 1_000_000 ||
      !integer(args.line) || args.line < 1 || !sane(args.oldLabel) || typeof args.newLabel !== 'string' ||
      args.newLabel.length > 16 || /\s/u.test(args.newLabel) ||
      [...args.newLabel].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return refuse('unsupported');
    const runtime = globalThis as unknown as { APP?: unknown; WPSOpenApi?: unknown };
    const api = runtime.WPSOpenApi;
    if (!obj(api)) return { ok: false, errorCode: 'no-wps-api' };
    const scripts = new Set(performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname.split('/').pop()));
    if (!matchesVerifiedBuild(scripts)) {
      return refuse('unverified-editor');
    }
    const app = runtime.APP, data = get(app, 'data'), doc = get(data, 'doc');
    const logic = call(doc, 'getDataLogic', 'final');
    const utils = get(get(doc, 'viewSettings'), 'utils');
    const auto = get(data, 'autonum');
    const editor = get(get(get(app, 'view'), 'uilManager'), 'editHandler');
    const executor = get(editor, 'cmdExecutor');
    const exec = get(executor, 'exec');
    const application = await maybeAwait(get(api, 'Application'));
    if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
    const activeDocument = await maybeAwait(get(application, 'ActiveDocument'));
    if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
    const rangeFn = get(activeDocument, 'Range');
    if (!obj(doc) || !obj(logic) || typeof get(utils, 'isRevisionHiddenChp') !== 'function' ||
      typeof get(auto, 'getAutoNumNodeByPos') !== 'function' || typeof get(auto, 'formatAutoNumNode') !== 'function' ||
      typeof exec !== 'function' || get(get(editor, 'paraFormat'), 'docCmdExec') !== executor ||
      !obj(activeDocument) || typeof rangeFn !== 'function') return refuse('unverified-editor');
    const selectionInfo = (): unknown => call(get(get(data, 'selection'), 'selInfo'), 'getSelectionInfo');
    // Same editable context as the layout writes: the executor would apply a
    // command elsewhere (header, text box, protected area) or not at all.
    const editable = (): boolean => {
      try {
        if (runtime.APP !== app || get(data, 'doc') !== doc || runtime.WPSOpenApi !== api ||
          get(editor, 'cmdExecutor') !== executor || get(executor, 'exec') !== exec ||
          call(app, 'isReadOnly') !== false || get(get(app, 'restrictEditHandler'), 'isRestrictProtectOn') !== false ||
          call(get(data, 'api'), 'isConnected') !== true || call(get(data, 'api'), 'hasBlocking') !== false ||
          get(get(get(data, 'selection'), 'selContext'), 'isInHeaderFooter') !== false) return false;
        const info = selectionInfo();
        return ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
          'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
          'isIncludeUnEditableControl', 'isOutOfEditableArea'].every((key) => get(info, key) === false);
      } catch { return false; }
    };
    if (!editable()) return refuse('not-editable');
    const track = await maybeAwait(get(activeDocument, 'TrackRevisions'));
    if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
    if (track === true) {
      // Tracked changes are verifiable only in the final view the review reads.
      let hiddenMode: unknown;
      try { hiddenMode = call(utils, 'isRevisionHiddenMode'); } catch { hiddenMode = undefined; }
      if (hiddenMode !== true) return refuse('view');
    } else if (track !== false) return refuse('unverified-editor');

    // 段落缩进（用户 2026-11-06 决定放宽：编号级别带缩进时，转换后把段落缩进写回原值）。
    const INDENT_KEYS = ['left_indent_abs', 'left_indent_chars', 'first_line_indent_abs', 'first_line_indent_chars',
      'right_indent_abs', 'right_indent_chars'] as const;
    type Indents = Record<(typeof INDENT_KEYS)[number], unknown>;
    const noContentControls = (pos: number, len: number): boolean => {
      try {
        const controls = call(get(doc, 'contentControls'), 'collect', pos, len);
        return Array.isArray(controls) && controls.length === 0;
      } catch {
        return false;
      }
    };
    interface Para {
      pos: number; end: number; first: number; line: number; text: string; auto: boolean;
      table: boolean; baseList?: number | string; label?: string; follow?: string; levelOk?: boolean;
      levelTabs?: boolean; indents: Indents;
    }
    interface State { raw: string; hiddenAt: Uint8Array; visible: string; paras: Para[] }
    /** Visible paragraphs with their LF lines and live labels; undefined if unreadable. */
    const snapshot = (): State | undefined => {
      const length = call(doc, 'getMainTextLength');
      if (!integer(length) || length < 1 || length > 1_000_000) return undefined;
      const hidden = get(logic, 'specHidden');
      const raw = call(get(hidden, 'prime'), 'getText', 0, length);
      if (typeof raw !== 'string' || raw.length !== length) return undefined;
      const contiguous = (runs: unknown, cap: number): runs is Obj[] => {
        if (!Array.isArray(runs) || runs.length < 1 || runs.length > cap) return false;
        let pos = 0;
        for (const run of runs) {
          if (!obj(run) || run.good !== true || run.pos !== pos || !integer(run.len) || run.len < 1 || !obj(run.prop)) return false;
          pos += run.len;
        }
        return pos === length;
      };
      const paragraphs = call(logic, 'collectPapxs', 0, length);
      const chars = call(logic, 'collectChpxs', 0, length);
      if (!contiguous(paragraphs, 10_000) || !contiguous(chars, 100_000)) return undefined;
      const hiddenAt = new Uint8Array(length);
      let hiddenRuns = 0;
      for (const run of chars) {
        if (call(utils, 'isRevisionHiddenChp', run.prop)) {
          hiddenRuns += 1;
          hiddenAt.fill(1, run.pos as number, (run.pos as number) + (run.len as number));
        }
      }
      if (hiddenRuns > 0) {
        let hints = 0;
        call(get(hidden, 'hiddens'), 'forEachHintInRange', 0, length, (hint: unknown) => {
          const pos = get(hint, 'pos'), end = get(hint, 'end');
          if (++hints > 100_000 || !integer(pos) || !integer(end) || end <= pos || end > length) throw new Error('hint');
          hiddenAt.fill(1, pos, end);
        });
      }
      let visibleRaw = '';
      const lineAt = new Int32Array(length).fill(-1);
      let line = 1;
      let previous = '';
      for (let i = 0; i < length; i += 1) {
        if (hiddenAt[i] === 1) continue;
        const c = raw[i]!;
        visibleRaw += c;
        lineAt[i] = line;
        if (c === '\n' && previous === '\r') { previous = c; continue; }
        if (c === '\r' || c === '\n') line += 1;
        previous = c;
      }
      if (hiddenRuns === 0 && get(call(hidden, 'getText', 0, length), 'text') !== visibleRaw) return undefined;
      const startsLine = (index: number): boolean => {
        for (let i = index - 1; i >= 0; i -= 1) {
          if (hiddenAt[i] === 1) continue;
          return raw[i] === '\r' || raw[i] === '\n';
        }
        return true;
      };
      const paras: Para[] = [];
      for (const paragraph of paragraphs) {
        const pos = paragraph.pos as number, end = pos + (paragraph.len as number), prop = paragraph.prop;
        let first = -1;
        for (let i = pos; i < end; i += 1) if (hiddenAt[i] === 0) { first = i; break; }
        if (first < 0) continue;
        let automatic: unknown;
        try { automatic = call(prop, 'hasAutoNum'); } catch { automatic = undefined; }
        if (typeof automatic !== 'boolean') return undefined;
        const markVisible = hiddenAt[end - 1] === 0 && (raw[end - 1] === '\r' || raw[end - 1] === '\n');
        let text = '';
        for (let i = first; i < (markVisible ? end - 1 : end); i += 1) if (hiddenAt[i] === 0) text += raw[i];
        const table = val(prop, 'nest_level') !== 0 || val(prop, 'para_type') !== 0 ||
          (get(prop, 'table_row') !== undefined && get(prop, 'table_row') !== null);
        const indents = Object.fromEntries(INDENT_KEYS.map((key) => [key, val(prop, key)])) as Indents;
        const para: Para = { pos, end, first, line: lineAt[first]!, text, auto: automatic, table, indents };
        if (automatic) {
          const listId = val(prop, 'list_id'), level = val(prop, 'list_level');
          // Numbered text merged into another line has no line of its own.
          if (!markVisible || !startsLine(first) || !integer(level) || level > 8 || !validListId(listId)) return undefined;
          const node = call(auto, 'getAutoNumNodeByPos', pos);
          if (get(auto, 'doc') !== doc || get(auto, 'dataLogic') !== logic || get(node, 'pos') !== pos ||
            get(node, 'end') !== end || get(node, 'isVirtual') !== false || get(node, 'rawListId') !== listId ||
            get(node, 'level') !== level) return undefined;
          const baseList = get(node, 'listId');
          if (!validListId(baseList)) return undefined;
          const label = call(auto, 'formatAutoNumNode', node);
          if (typeof label !== 'string' || !sane(label.trim())) return undefined;
          const levels = get(get(node, 'format'), 'levels');
          const definition = Array.isArray(levels) ? levels[level] : undefined;
          const follow = get(definition, 'charFollow');
          const papx = get(definition, 'papx');
          para.label = label.trim();
          para.baseList = baseList;
          // Word/WPS ixchFollow: 0 tab, 1 space, 2 nothing. 用户 2026-11-06 决定：编号后的制表符
          // 转成文字时不保留（公文序号紧接正文），本部署粘贴来的列表都是制表符。
          if (follow === 1) para.follow = ' ';
          else if (follow === 2 || follow === 0) para.follow = '';
          // The level may carry indents (both the toolbar gallery and pasted lists do on this
          // build); they are restored onto the paragraph after the number is removed. Pasted
          // lists also carry the tab stop for the tab after the number; it only places tabs, so
          // it is harmless once that tab is dropped, unless the text itself has a tab (checked
          // below). Any other paragraph property carried by the level would disappear with the
          // number: refuse.
          const present = (key: string): boolean => {
            const item = get(papx, key);
            return item !== undefined && item !== null && typeof item !== 'function';
          };
          para.levelOk = obj(papx) && Object.keys(papx).every((key) => !present(key) || key === 'mixMarks'
            || key === 'tab_stops' || (INDENT_KEYS as readonly string[]).includes(key));
          para.levelTabs = obj(papx) && present('tab_stops');
        }
        paras.push(para);
      }
      return { raw, hiddenAt, visible: visibleRaw.replace(/\r\n?/gu, '\n'), paras };
    };

    const s0 = snapshot();
    if (s0 === undefined) return refuse('unsupported');
    if (s0.visible !== args.text) return refuse('state-changed');
    const target = s0.paras.find((p) => p.auto && p.line === args.line);
    if (target === undefined || target.label !== args.oldLabel.trim() || !validListId(target.baseList)) return refuse('state-changed');
    if (args.newLabel === target.label) return refuse('state-changed');
    const tail = s0.paras.filter((p) => p.auto && p.pos >= target.pos && p.baseList === target.baseList);
    if (tail.length > 200) return refuse('size');
    for (const q of tail) {
      if (q.table) return refuse('table');
      if (q.follow === undefined) return refuse('follow');
      if (q.levelOk !== true || (q.levelTabs === true && q.text.includes('\t'))) return refuse('level-format');
      const indentAxes = [
        ['left_indent_chars', 'left_indent_abs'],
        ['first_line_indent_chars', 'first_line_indent_abs'],
        ['right_indent_chars', 'right_indent_abs'],
      ] as const;
      if (!indentAxes.every(([chars, abs]) => integerOrSigned(q.indents[chars]) && integerOrSigned(q.indents[abs]))) {
        return refuse('unsupported');
      }
      if (q.text.length === 0) return refuse('unsupported');
      // A-18: refuse lone surrogates or a high surrogate whose low pair is missing/hidden/paragraph-mark.
      const firstCode = s0.raw.charCodeAt(q.first);
      if (firstCode >= 0xdc00 && firstCode <= 0xdfff) return refuse('unsupported');
      if (firstCode >= 0xd800 && firstCode <= 0xdbff) {
        const nextCode = q.first + 1 < q.end - 1 ? s0.raw.charCodeAt(q.first + 1) : -1;
        if (!(nextCode >= 0xdc00 && nextCode <= 0xdfff) || s0.hiddenAt[q.first + 1] !== 0
          || q.text.length < 2 || q.text.charCodeAt(1) !== nextCode) return refuse('unsupported');
      }
      if (s0.raw.charCodeAt(q.first) < 32) return refuse('objects');
      const controls = call(get(doc, 'contentControls'), 'collect', q.pos, q.end - q.pos);
      if (!Array.isArray(controls)) return refuse('unverified-editor');
      if (controls.length !== 0) return refuse('objects');
    }
    const prefixOf = (q: Para): string =>
      q === target ? (args.newLabel === '' ? '' : args.newLabel + q.follow!) : q.label! + q.follow!;

    // 2026-11-05 真机：公开接口按顺序逐个执行，WhenStacksEmpty 要等整个接口队列清空；
    // 它等待期间若有别的调用排进队列，二者互等，编辑器公开接口全部卡死。改用一次排在
    // 写入之后的只读调用（读修订状态）作屏障——它返回时前面的写入都已执行——再等编辑器
    // 命令队列空闲，都有上限。命令 3 秒内仍未被确认（如服务端不确认）返回 false，调用方
    // 停止并按结果无法确认处理，不再往卡住的队列里继续写。
    const settle = async (): Promise<boolean> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.resolve().then(() => maybeAwait(get(activeDocument, 'TrackRevisions'))).catch(() => undefined),
          new Promise<void>((resolve) => { timer = setTimeout(resolve, 3000); }),
        ]);
      } finally { if (timer !== undefined) clearTimeout(timer); }
      const nativeApi = get(data, 'api');
      for (let waited = 0; ; waited += 50) {
        if (call(nativeApi, 'isWholeIdle') === true && call(nativeApi, 'hasQueryCommands') === false &&
          call(nativeApi, 'hasBlocking') === false) return true;
        if (waited >= 3000 || isExpired()) return false;
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
    };
    const expectedLines = args.text.split('\n');
    const baseline = new Map(s0.paras.filter((p) => p.auto).map((p) => [p.line, { label: p.label!, baseList: p.baseList! }]));
    const removed = new Set<number>();
    const converted = new Map<number, string>();
    // Whole visible text as planned so far, and every automatic label and list
    // identity either unchanged or (for items already handled) gone.
    const matches = (state: State | undefined): state is State => {
      if (state === undefined || state.visible !== expectedLines.join('\n')) return false;
      const now = new Map(state.paras.filter((p) => p.auto).map((p) => [p.line, { label: p.label, baseList: p.baseList }]));
      for (const [line, info] of baseline) {
        const current = now.get(line);
        if (removed.has(line) ? current !== undefined : current === undefined || current.label !== info.label || current.baseList !== info.baseList) return false;
      }
      return [...now.keys()].every((line) => baseline.has(line));
    };

    for (const planned of [...tail].reverse()) {
      if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
      const before = snapshot();
      if (!matches(before)) return mutated ? { ok: false, errorCode: 'verify-failed' } : refuse('state-changed');
      const q = before.paras.find((p) => p.line === planned.line);
      if (q === undefined || !q.auto || q.label !== planned.label || q.pos !== planned.pos || q.end !== planned.end ||
        !validListId(q.baseList) || q.baseList !== planned.baseList) {
        return mutated ? { ok: false, errorCode: 'verify-failed' } : refuse('state-changed');
      }
      if (!noContentControls(q.pos, q.end - q.pos)) return mutated ? { ok: false, errorCode: 'verify-failed' } : refuse('objects');
      if (!editable()) return mutated ? { ok: false, errorCode: 'verify-failed' } : refuse('not-editable');
      if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
      mutated = true;
      // Same fields as the editor's own “无编号” command. Without them the real
      // server never confirmed the command (2026-11-05 test document): it stayed
      // pending and every later edit queued behind it until a page reload.
      const param = { pos: q.pos, len: q.end - q.pos, opType: 15, value: 0, bBullet: false, bOpByKeyboard: false,
        bSendGlyphTailBack: true, glyphTail: false, rgs: [{ pos: q.pos, len: q.end - q.pos }] };
      if ((exec as (command: unknown) => unknown).call(executor, { name: 'formatOp', param }) !== true) {
        return { ok: false, errorCode: 'verify-failed' };
      }
      if (!(await settle())) return { ok: false, errorCode: 'verify-failed' };
      removed.add(q.line);
      const middle = snapshot();
      if (!matches(middle)) return { ok: false, errorCode: 'verify-failed' };
      const prefix = prefixOf(planned);
      if (prefix !== '') {
        const current = middle.paras.find((p) => p.line === q.line);
        if (current === undefined || current.auto || current.first !== q.first) return { ok: false, errorCode: 'verify-failed' };
        // No zero-width range on this bridge: replace the first visible
        // character (a whole surrogate pair) with the label plus itself.
        const firstCode = middle.raw.charCodeAt(current.first);
        if (firstCode >= 0xdc00 && firstCode <= 0xdfff) return { ok: false, errorCode: 'verify-failed' };
        let width = 1;
        if (firstCode >= 0xd800 && firstCode <= 0xdbff) {
          const nextCode = current.first + 1 < current.end - 1 ? middle.raw.charCodeAt(current.first + 1) : -1;
          if (!(nextCode >= 0xdc00 && nextCode <= 0xdfff) || middle.hiddenAt[current.first + 1] !== 0 || current.text.length < 2 || current.text.charCodeAt(1) !== nextCode) {
            return { ok: false, errorCode: 'verify-failed' };
          }
          width = 2;
        }
        const original = middle.raw.slice(current.first, current.first + width);
        const range = await maybeAwait((rangeFn as (s: number, e: number) => unknown).call(activeDocument, current.first, current.first + width));
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        if (!obj(range) || await maybeAwait(get(range, 'Text')) !== original || !editable() || isExpired()) {
          return { ok: false, errorCode: 'verify-failed' };
        }
        const rechecked = snapshot();
        const recheckedPara = rechecked?.paras.find((p) => p.line === q.line);
        if (!matches(rechecked) || recheckedPara === undefined || recheckedPara.auto ||
          recheckedPara.first !== current.first || recheckedPara.pos !== current.pos || recheckedPara.end !== current.end ||
          !noContentControls(recheckedPara.pos, recheckedPara.end - recheckedPara.pos) ||
          (width === 2 && rechecked.hiddenAt[recheckedPara.first + 1] !== 0) ||
          rechecked.raw.slice(recheckedPara.first, recheckedPara.first + width) !== original) {
          return { ok: false, errorCode: 'verify-failed' };
        }
        range.Text = prefix + original;
        if (!(await settle())) return { ok: false, errorCode: 'verify-failed' };
      }
      expectedLines[q.line - 1] = prefix + expectedLines[q.line - 1]!;
      converted.set(q.line, prefix);
      const afterLabel = snapshot();
      if (!matches(afterLabel)) return { ok: false, errorCode: 'verify-failed' };
      // 2026-11-06 真机：“无编号”会改写段落缩进（首行 2 字变成左缩进 2 字）。按转换前读到的
      // 缩进写回（与套用同一路径：formatOp 101 左、102 首行、103 右；字符单位 4，磅单位 0），
      // 写后核对；写不回就按结果无法确认处理。
      const now = afterLabel.paras.find((p) => p.line === q.line);
      if (now === undefined || now.auto) return { ok: false, errorCode: 'verify-failed' };
      const axes = [{ op: 101, chars: 'left_indent_chars', abs: 'left_indent_abs' },
        { op: 102, chars: 'first_line_indent_chars', abs: 'first_line_indent_abs' },
        { op: 103, chars: 'right_indent_chars', abs: 'right_indent_abs' }] as const;
      const same = (p: Para, axis: (typeof axes)[number]): boolean => p.indents[axis.chars] === planned.indents[axis.chars]
        && (planned.indents[axis.chars] !== 0 || p.indents[axis.abs] === planned.indents[axis.abs]);
      const readable = axes.every((axis) => integerOrSigned(planned.indents[axis.chars]) && integerOrSigned(planned.indents[axis.abs]));
      if (!axes.every((axis) => same(now, axis))) {
        if (!readable) return { ok: false, errorCode: 'verify-failed' };
        for (const axis of axes) {
          if (same(now, axis)) continue;
          const chars = planned.indents[axis.chars] as number, abs = planned.indents[axis.abs] as number;
          const writes = chars !== 0 ? [{ value: chars / 100, unit: 4 }] : [{ value: 0, unit: 4 }, { value: abs / 20, unit: 0 }];
          for (const write of writes) {
            if (isExpired() || !editable() || !noContentControls(now.pos, now.end - now.pos)) {
              return { ok: false, errorCode: 'verify-failed' };
            }
            const indentParam = { pos: now.pos, len: now.end - now.pos, opType: axis.op, value: write.value, unit: write.unit,
              rgs: [{ pos: now.pos, len: now.end - now.pos }] };
            if ((exec as (command: unknown) => unknown).call(executor, { name: 'formatOp', param: indentParam }) !== true) {
              return { ok: false, errorCode: 'verify-failed' };
            }
          }
        }
        if (!(await settle())) return { ok: false, errorCode: 'verify-failed' };
        const restored = snapshot();
        const back = restored?.paras.find((p) => p.line === q.line);
        if (!matches(restored) || back === undefined || !axes.every((axis) => same(back, axis))) {
          return { ok: false, errorCode: 'verify-failed' };
        }
      }
    }
    return {
      ok: true,
      converted: [...converted].map(([line, label]) => ({ line, label })).sort((a, b) => a.line - b.line),
    };
  } catch {
    return mutated ? { ok: false, errorCode: 'verify-failed' } : refuse('unsupported');
  }
}
