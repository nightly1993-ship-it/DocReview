/**
 * Read-only MAIN probe for the review's numbering view on the verified
 * builds: each visible paragraph's automatic label exactly as the editor
 * computes it, mapped to the LF lines of the text the page reviewed.
 *
 * The visible text is rebuilt with the same rule as revision-stable-read.ts
 * (hidden revision runs plus the host's hidden hints) and must equal the
 * reviewed text exactly; otherwise nothing is returned. A numbered paragraph
 * that does not start its own visible line (merged by a hidden paragraph
 * mark, or inside a table row) fails the whole read closed.
 *
 * Injected by executeScript: fully self-contained. No assignment, command,
 * selection or view change; only line/level/label/pattern data leaves MAIN.
 */

export interface OneShotNumberingReadArgs {
  /** The LF-normalized text the page is about to review. */
  text: string;
}

export interface LiveNumberingParagraph {
  line: number;
  level: number;
  label: string;
  pattern?: string;
}

export type OneShotNumberingReadOutcome =
  /**
   * `tableLines`: LF lines whose paragraph is inside a table, ascending; present only when every
   * paragraph could be classified. Local use only (marking suggestions that must be made by hand
   * when they are shown, 2026-11-11); never sent to the model.
   */
  | { ok: true; paragraphs: LiveNumberingParagraph[]; tableLines?: number[] }
  | { ok: false; errorCode: 'unverified-editor' | 'text-mismatch' | 'unsupported' | 'unknown' };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotNumberingRead(
  args: OneShotNumberingReadArgs,
): Promise<OneShotNumberingReadOutcome> {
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
  const sane = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64 &&
    ![...v].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
  // A-18: mirror validListId from one-shot-numbering-convert.ts (2026-12-26 #04).
  const validListId = (v: unknown): v is string | number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) ||
    (typeof v === 'string' && v.trim().length > 0 && v.trim() !== '-1' && sane(v));
  try {
    if (typeof args?.text !== 'string' || args.text.length === 0 || args.text.length > 1_000_000) {
      return { ok: false, errorCode: 'unknown' };
    }
    const runtime = globalThis as unknown as { APP?: unknown; WPSOpenApi?: unknown };
    const scripts = new Set(performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname.split('/').pop()));
    if (runtime.WPSOpenApi == null || !matchesVerifiedBuild(scripts)) {
      return { ok: false, errorCode: 'unverified-editor' };
    }
    const app = runtime.APP, data = get(app, 'data'), doc = get(data, 'doc');
    const logic = call(doc, 'getDataLogic', 'final');
    const length = call(doc, 'getMainTextLength');
    const hidden = get(logic, 'specHidden'), prime = get(hidden, 'prime');
    const utils = get(get(doc, 'viewSettings'), 'utils');
    const auto = get(data, 'autonum');
    if (!obj(doc) || !obj(logic) || !integer(length) || length < 1 || length > 1_000_000 ||
      typeof get(utils, 'isRevisionHiddenChp') !== 'function' || typeof get(auto, 'getAutoNumNodeByPos') !== 'function' ||
      typeof get(auto, 'formatAutoNumNode') !== 'function') return { ok: false, errorCode: 'unverified-editor' };
    const raw = call(prime, 'getText', 0, length);
    if (typeof raw !== 'string' || raw.length !== length) return { ok: false, errorCode: 'unknown' };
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
    if (!contiguous(paragraphs, 10_000) || !contiguous(chars, 100_000)) return { ok: false, errorCode: 'unknown' };

    // Same visibility as the review text: hidden revision runs and, when any
    // exist, the host's hidden hints. Without hidden runs the host projection
    // must already be the whole visible text.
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
    let visible = '';
    for (let i = 0; i < length; i += 1) if (hiddenAt[i] === 0) visible += raw[i];
    if (hiddenRuns === 0 && get(call(hidden, 'getText', 0, length), 'text') !== visible) {
      return { ok: false, errorCode: 'unsupported' };
    }
    if (visible.replace(/\r\n?/gu, '\n') !== args.text) return { ok: false, errorCode: 'text-mismatch' };

    // LF line of every raw index that is visible (CRLF counts once).
    const lineAt = new Int32Array(length).fill(-1);
    let line = 1;
    let previous = '';
    for (let i = 0; i < length; i += 1) {
      if (hiddenAt[i] === 1) continue;
      lineAt[i] = line;
      const c = raw[i]!;
      if (c === '\n' && previous === '\r') { previous = c; continue; }
      if (c === '\r' || c === '\n') line += 1;
      previous = c;
    }
    const startsLine = (index: number): boolean => {
      for (let i = index - 1; i >= 0; i -= 1) {
        if (hiddenAt[i] === 1) continue;
        return raw[i] === '\r' || raw[i] === '\n';
      }
      return true;
    };

    const result: LiveNumberingParagraph[] = [];
    // Same table test as the write gate (one-shot-write.ts nativeParagraphs).
    const tableLines = new Set<number>();
    let tablesKnown = true;
    for (const paragraph of paragraphs) {
      const pos = paragraph.pos as number, end = pos + (paragraph.len as number), prop = paragraph.prop;
      const nest = val(prop, 'nest_level'), type = val(prop, 'para_type');
      if (typeof nest !== 'number' || typeof type !== 'number') tablesKnown = false;
      else if (nest !== 0 || type !== 0 || (get(prop, 'table_row') !== undefined && get(prop, 'table_row') !== null)) {
        for (let i = pos; i < end; i += 1) if (hiddenAt[i] === 0) tableLines.add(lineAt[i]!);
      }
      let automatic: unknown;
      try { automatic = call(prop, 'hasAutoNum'); } catch { automatic = undefined; }
      if (automatic === false) continue;
      if (automatic !== true) return { ok: false, errorCode: 'unsupported' };
      const listId = val(prop, 'list_id'), level = val(prop, 'list_level');
      let first = -1;
      for (let i = pos; i < end; i += 1) if (hiddenAt[i] === 0) { first = i; break; }
      if (first < 0) continue;
      // A hidden mark merges this numbered text into the next visible line,
      // and a numbered paragraph that does not start a line has no LF line.
      if (hiddenAt[end - 1] === 1 || !['\r', '\n'].includes(raw[end - 1]!) || !startsLine(first)) {
        return { ok: false, errorCode: 'unsupported' };
      }
      const node = call(auto, 'getAutoNumNodeByPos', pos);
      const baseList = get(node, 'listId');
      if (!validListId(listId) || !validListId(baseList) ||
        get(auto, 'doc') !== doc || get(auto, 'dataLogic') !== logic || get(node, 'pos') !== pos ||
        get(node, 'end') !== end || get(node, 'isVirtual') !== false || get(node, 'rawListId') !== listId ||
        !integer(level) || level > 8 || get(node, 'level') !== level) return { ok: false, errorCode: 'unsupported' };
      const label = call(auto, 'formatAutoNumNode', node);
      if (typeof label !== 'string' || !sane(label.trim())) return { ok: false, errorCode: 'unsupported' };
      const levels = get(get(node, 'format'), 'levels');
      const xst = get(Array.isArray(levels) ? levels[level] : undefined, 'xst');
      result.push({ line: lineAt[first]!, level, label: label.trim(), ...(sane(xst) ? { pattern: xst } : {}) });
      if (result.length > 2000) return { ok: false, errorCode: 'unsupported' };
    }
    for (let i = 1; i < result.length; i += 1) if (result[i]!.line <= result[i - 1]!.line) return { ok: false, errorCode: 'unsupported' };
    return tablesKnown && tableLines.size <= 20_000
      ? { ok: true, paragraphs: result, tableLines: [...tableLines].sort((a, b) => a - b) }
      : { ok: true, paragraphs: result };
  } catch {
    return { ok: false, errorCode: 'unknown' };
  }
}
