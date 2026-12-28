/**
 * M4 one-shot MAIN-world WPS write executor.
 *
 * This function is injected by `chrome.scripting.executeScript` into exactly
 * one approved WPS frame with `world: 'MAIN'`. The browser serializes the
 * function source, so it must be fully self-contained: it may not reference
 * any imported binding or outer-scope helper.
 *
 * It locates and verifies the complete original context, then replaces only
 * its differing middle via Range.Text. Restore verifies the full suggestion
 * at the actual coordinates returned by this write, without relocation.
 * After any change it re-reads the full `Content.Text` and returns it.
 *
 * It never calls Undo, Save, submit, or arbitrary WPS methods, and never
 * forwards a command name. On any failed precondition it returns
 * `range-mismatch` without touching the document.
 */

export interface OneShotWriteArgs {
  phase: 'write' | 'restore';
  /** Full source-context hint for write; actual post-write context for restore. */
  rawStart: number;
  rawEnd: number;
  originalText: string;
  suggestedText: string;
  /** The edit adds a paragraph-start number: confirm live that the paragraph has no automatic number. */
  numberingGuard?: true;
  /** Background-issued epoch deadline (ms): refuse new mutations once reached (W03). */
  deadlineAt?: number;
}

export type WriteMismatchStage = 'revision-read' | 'content' | 'context' | 'coordinates' | 'revision-overlap' | 'flanks' | 'final-range';

/** Why a paragraph-boundary edit was refused before any assignment. */
export type BoundaryReason =
  | 'size' | 'encoding' | 'view' | 'objects' | 'special-content' | 'table'
  | 'numbering' | 'paragraph-format' | 'character-format' | 'unverified-editor' | 'timeout';

export type OneShotWriteOutcome =
  | {
      ok: true;
      textAfter: string;
      /** Legacy results without this field may verify, but cannot restore. */
      restoreRange?: { start: number; end: number };
    }
  | {
      ok: false;
      errorCode:
        | 'boundary-unsupported'
        | 'range-mismatch'
        | 'no-wps-api'
        | 'read-only'
        | 'write-failed'
        | 'verify-failed'
        | 'inject-failed'
        | 'target-ambiguous'
        // Background only: the editor now holds another document; nothing was injected.
        | 'target-changed';
      stage?: WriteMismatchStage;
      /** Only with `boundary-unsupported`. */
      reason?: BoundaryReason;
    };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotWrite(
  args: OneShotWriteArgs,
): Promise<OneShotWriteOutcome> {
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
  const api = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  if (api === null || typeof api !== 'object') {
    return { ok: false, errorCode: 'no-wps-api' };
  }

  // Local helpers, fully inline (no closure over module scope).
  const maybeAwait = async (value: unknown): Promise<unknown> => {
    if (
      value !== null &&
      typeof value === 'object' &&
      typeof (value as { then?: unknown }).then === 'function'
    ) {
      return await (value as PromiseLike<unknown>);
    }
    return value;
  };
  const isObjectLike = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object';

  const normalizeEol = (value: string): string =>
    value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
  const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;
  // Inspect UTF-16 code units directly (W07): a regex with the `u` flag decodes
  // valid surrogate pairs as single non-surrogate code points and misses them.
  const scanUtf16 = (value: string): { hasSurrogatePair: boolean; malformed: boolean } => {
    let hasSurrogatePair = false;
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (isHighSurrogate(code)) {
        if (i + 1 >= value.length || !isLowSurrogate(value.charCodeAt(i + 1))) {
          return { hasSurrogatePair, malformed: true };
        }
        hasSurrogatePair = true;
        i += 1;
      } else if (isLowSurrogate(code)) {
        return { hasSurrogatePair, malformed: true };
      }
    }
    return { hasSurrogatePair, malformed: false };
  };
  if (
    typeof args?.originalText !== 'string' ||
    typeof args?.suggestedText !== 'string' ||
    scanUtf16(args.originalText).malformed ||
    scanUtf16(args.suggestedText).malformed
  ) {
    return { ok: false, errorCode: 'write-failed' };
  }

  // Cross-context deadline (W03): epoch ms generated by Background with a
  // local monotonic fallback so MAIN stops before issuing any late mutation.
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
  if (isExpired()) {
    return { ok: false, errorCode: 'verify-failed' };
  }

  let expectedBefore =
    args.phase === 'write' ? args.originalText : args.suggestedText;
  let writeText =
    args.phase === 'write' ? args.suggestedText : args.originalText;

  let assigned = false;
  try {
    const application = await maybeAwait(
      (api as { Application?: unknown }).Application,
    );
    if (application === null || typeof application !== 'object') {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const activeDocument = await maybeAwait(
      (application as { ActiveDocument?: unknown }).ActiveDocument,
    );
    if (isExpired()) {
      return { ok: false, errorCode: 'verify-failed' };
    }
    if (activeDocument === null || typeof activeDocument !== 'object') {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    // The public flag can be asynchronous. On verified builds recheck the
    // synchronous flag immediately before each assignment, including restore.
    if (await maybeAwait((activeDocument as { ReadOnly?: unknown }).ReadOnly) === true) {
      return { ok: false, errorCode: 'read-only' };
    }
    const envFlags = globalThis as { APP?: { isReadOnly?: () => boolean } };
    const observedApp = envFlags.APP;
    const watchReadOnly = typeof observedApp?.isReadOnly === 'function' &&
      matchesVerifiedBuild(new Set(performance.getEntriesByType('resource').map(entry =>
        new URL(entry.name).pathname.split('/').pop())));
    const nowReadOnly = (): boolean => watchReadOnly && observedApp?.isReadOnly?.() === true;
    if (nowReadOnly()) return { ok: false, errorCode: 'read-only' };
    const rangeFn = (activeDocument as { Range?: unknown }).Range;
    if (typeof rangeFn !== 'function') {
      return { ok: false, errorCode: 'write-failed' };
    }

    // The reader removes hidden revisions before review. Their native character
    // positions still exist, including before the first visible paragraph. Keep
    // this adapter local: executeScript serializes this function without imports.
    // The build gate and visibility rules match revision-stable-read.ts.
    let initialNativeText: string | undefined;
    const readRevisionSnapshot = (publicText: string, alwaysMap = false) => {
      const env = globalThis as unknown as {
        WPSOpenApi: unknown; APP?: { data: { doc: {
          getMainTextLength(): number;
          getDataLogic(name: 'final'): {
            collectChpxs(start: number, length: number): { pos: number; len: number; prop: object }[];
            specHidden: {
              prime: { getText(start: number, length: number): string };
              getText(start: number, length: number): { text: string };
              hiddens: { forEachHintInRange(start: number, end: number, visit: (hint: { pos: number; end: number }) => void): void };
            };
          };
          viewSettings: { utils: { isRevisionHiddenChp(prop: object): unknown } };
        } } }; performance?: Pick<Performance, 'getEntriesByType'>;
      };
      if (env.WPSOpenApi !== api || env.APP == null) return null;
      const scripts = new Set(env.performance?.getEntriesByType('resource').map(entry => new URL(entry.name).pathname.split('/').pop()));
      if (!matchesVerifiedBuild(scripts)) return null;
      const app = env.APP;
      const doc = app.data.doc;
      const length = doc.getMainTextLength();
      if (!Number.isSafeInteger(length) || length < 0 || length > 500_000) throw new Error('revision-length');
      const logic = doc.getDataLogic('final');
      const hidden = logic.specHidden;
      const raw = hidden.prime.getText(0, length);
      if (typeof raw !== 'string' || raw.length !== length || hidden.getText(0, length).text !== publicText) throw new Error('revision-source');
      // Keep native coordinates even if there are no tracked deletions.
      // Formula delimiters are omitted from the visible text.
      initialNativeText ??= raw;
      const collected = logic.collectChpxs(0, length);
      if (!Array.isArray(collected) || collected.length > 50_000) throw new Error('revision-runs');
      const runs = collected.map(run => ({ pos: run.pos, len: run.len, prop: run.prop }));
      const ranges: { start: number; end: number }[] = [];
      const visibility: boolean[] = [];
      let cursor = 0;
      for (const run of runs) {
        if (!Number.isSafeInteger(run.pos) || !Number.isSafeInteger(run.len) || run.pos !== cursor || run.len <= 0 ||
          !Number.isSafeInteger(run.pos + run.len) || !run.prop) throw new Error('revision-run');
        const end = Math.min(length, run.pos + run.len);
        if (end <= cursor) throw new Error('revision-run');
        const invisible = !!doc.viewSettings.utils.isRevisionHiddenChp(run.prop);
        visibility.push(invisible);
        if (invisible) ranges.push({ start: cursor, end });
        cursor = end;
      }
      if (cursor !== length) throw new Error('revision-coverage');
      // Boundary verification needs a visible mapping even before any hidden
      // revision exists: a tracked edit may create the first one.
      if (ranges.length === 0 && !alwaysMap) return null;
      const collectHidden = () => {
        const all = [...ranges];
        hidden.hiddens.forEachHintInRange(0, length, hint => {
          if (all.length >= 100_000 || !Number.isSafeInteger(hint.pos) || !Number.isSafeInteger(hint.end) ||
            hint.pos < 0 || hint.end <= hint.pos || hint.end > length) throw new Error('revision-hidden');
          all.push({ start: hint.pos, end: hint.end });
        });
        all.sort((a, b) => a.start - b.start || a.end - b.end);
        const merged: { start: number; end: number }[] = [];
        for (const range of all) {
          const last = merged.at(-1);
          if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
          else merged.push({ ...range });
        }
        return merged;
      };
      const merged = collectHidden();
      const positions: number[] = [];
      const pieces: string[] = [];
      const append = (start: number, end: number) => {
        pieces.push(raw.slice(start, end));
        for (let i = start; i < end; i += 1) positions.push(i);
      };
      cursor = 0;
      for (const range of merged) {
        if (range.start > cursor) append(cursor, range.start);
        cursor = Math.max(cursor, range.end);
      }
      append(cursor, length);
      const current = () => {
        if (env.APP !== app || app.data.doc !== doc || env.WPSOpenApi !== api ||
          doc.getMainTextLength() !== length || hidden.prime.getText(0, length) !== raw) return false;
        const freshRuns = logic.collectChpxs(0, length);
        const sameRuns = Array.isArray(freshRuns) && freshRuns.length === runs.length && freshRuns.every((run, i) =>
          run.pos === runs[i]!.pos && run.len === runs[i]!.len &&
          !!doc.viewSettings.utils.isRevisionHiddenChp(run.prop) === visibility[i]);
        if (!sameRuns) return false;
        // Cache warming may add/remove known revision hints, but cannot change
        // visibility of another field/control anywhere in the reviewed body.
        const freshHidden = collectHidden();
        return freshHidden.length === merged.length && freshHidden.every((range, i) =>
          range.start === merged[i]!.start && range.end === merged[i]!.end);
      };
      if (!current()) throw new Error('revision-changed');
      return { raw, text: pieces.join(''), positions, ranges: merged, current,
        // Public Range text may already hide cached revisions. Accept that
        // exact host projection only; never strip arbitrary extra characters.
        rangeView: (start: number, end: number, actual: unknown): string | undefined => {
          if (!current() || start < 0 || end > length || end <= start ||
            actual !== hidden.getText(start, end - start).text) return undefined;
          return raw.slice(start, end);
        },
      };
    };
    let revision: ReturnType<typeof readRevisionSnapshot> = null;
    // Raw main text and a per-character deleted-revision mask ('1' hidden).
    const traceState = (): { raw: string; mask: string } | undefined => {
      try {
        const env = globalThis as unknown as { APP?: { data: { doc: {
          getMainTextLength(): number;
          getDataLogic(name: 'final'): {
            collectChpxs(start: number, length: number): { pos: number; len: number; prop: object }[];
            specHidden: { prime: { getText(start: number, length: number): string } };
          };
          viewSettings: { utils: { isRevisionHiddenChp(prop: object): unknown } };
        } } } };
        const doc = env.APP?.data.doc;
        if (doc === undefined) return undefined;
        const length = doc.getMainTextLength();
        if (!Number.isSafeInteger(length) || length < 0 || length > 500_000) return undefined;
        const logic = doc.getDataLogic('final');
        const raw = logic.specHidden.prime.getText(0, length);
        const runs = logic.collectChpxs(0, length);
        if (typeof raw !== 'string' || raw.length !== length || !Array.isArray(runs)) return undefined;
        let mask = '';
        for (const run of runs) {
          if (run.pos !== mask.length || !Number.isSafeInteger(run.len) || run.len <= 0) return undefined;
          mask += (doc.viewSettings.utils.isRevisionHiddenChp(run.prop) ? '1' : '0').repeat(Math.min(run.len, length - run.pos));
        }
        return mask.length === length ? { raw, mask } : undefined;
      } catch { return undefined; }
    };

    // Native paragraph/character model on the verified builds. The public
    // bridge on these builds lacks Range.Style/ListFormat/Tables/Fields and
    // most Font/ParagraphFormat reads, so the §4.1 gate is evaluated here
    // instead. Read-only: getText, collect*, getPropVal and query methods.
    type NativeProp = { getPropVal?: (key: string) => unknown; hasAutoNum?: () => unknown; table_row?: unknown };
    type NativeRun = { pos: number; len: number; good?: unknown; prop: NativeProp };
    const nativeModel = () => {
      const env = globalThis as unknown as {
        WPSOpenApi: unknown; performance?: Pick<Performance, 'getEntriesByType'>;
        APP?: { data?: { doc?: {
          contentControls?: { collect?: (start: number, length: number) => unknown };
          getMainTextLength?: () => unknown;
          getDataLogic?: (name: 'final') => {
            collectPapxs?: (start: number, length: number) => unknown;
            collectChpxs?: (start: number, length: number) => unknown;
            specHidden?: { prime?: { getText?: (start: number, length: number) => unknown } };
          } | undefined;
          viewSettings?: { utils?: { isRevisionHiddenChp?: (prop: object) => unknown; isRevisionHiddenMode?: () => unknown } };
        } } };
      };
      if (env.WPSOpenApi !== api || env.APP?.data?.doc == null) return null;
      const scripts = new Set(env.performance?.getEntriesByType('resource').map(entry => new URL(entry.name).pathname.split('/').pop()));
      if (!matchesVerifiedBuild(scripts)) return null;
      const doc = env.APP.data.doc;
      const logic = doc.getDataLogic?.('final');
      const utils = doc.viewSettings?.utils;
      if (typeof doc.getMainTextLength !== 'function' || typeof logic?.collectPapxs !== 'function' ||
        typeof logic.collectChpxs !== 'function' || typeof logic.specHidden?.prime?.getText !== 'function' ||
        typeof utils?.isRevisionHiddenChp !== 'function') return null;
      const length = doc.getMainTextLength();
      if (!Number.isSafeInteger(length) || (length as number) < 1 || (length as number) > 500_000) return null;
      const raw = logic.specHidden.prime.getText(0, length as number);
      if (typeof raw !== 'string' || raw.length !== length) return null;
      const runsOf = (collected: unknown, cap: number): NativeRun[] | null => {
        if (!Array.isArray(collected) || collected.length < 1 || collected.length > cap) return null;
        let cursor = 0;
        for (const run of collected as NativeRun[]) {
          if (!isObjectLike(run) || run.good !== true || run.pos !== cursor || !Number.isSafeInteger(run.len) ||
            run.len < 1 || !isObjectLike(run.prop)) return null;
          cursor += run.len;
        }
        return cursor === length ? collected as NativeRun[] : null;
      };
      const paragraphs = runsOf(logic.collectPapxs(0, length as number), 10_000);
      const characters = runsOf(logic.collectChpxs(0, length as number), 100_000);
      if (paragraphs === null || characters === null) return null;
      return { raw, paragraphs, characters, utils, doc };
    };
    const propVal = (prop: NativeProp, key: string): unknown => {
      try { return typeof prop.getPropVal === 'function' ? prop.getPropVal(key) : undefined; } catch { return undefined; }
    };
    // Bounded, comparable form of a property value: primitives as-is, small
    // objects (style refs, line spacing) as their primitive fields.
    const stable = (value: unknown): unknown => {
      if (value === undefined || value === null) return null;
      if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
      if (!isObjectLike(value)) return '?';
      const fields: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort().slice(0, 16)) {
        const item = value[key];
        if (item === null || typeof item === 'number' || typeof item === 'string' || typeof item === 'boolean') fields[key] = item;
      }
      return fields;
    };
    const PARAGRAPH_KEYS = ['basestyle', 'horizontal_align_mode', 'line_spacing', 'para_margin_before', 'para_margin_after',
      'para_margin_before_auto', 'para_margin_after_auto', 'para_lineunit_margin_before', 'para_lineunit_margin_after',
      'left_indent_abs', 'first_line_indent_abs', 'right_indent_abs', 'left_indent_chars', 'first_line_indent_chars',
      'right_indent_chars', 'widow_control', 'keep_next', 'keep_lines', 'page_break_before', 'sup_line_num', 'list_level'];
    const CHARACTER_KEYS = ['font_name_ascii', 'font_name_asia_east', 'font_name_complex', 'font_size_normal', 'font_size_cs',
      'bold', 'bold_cs', 'italic', 'underline', 'underline_type', 'strike', 'double_strike', 'character_scale', 'spacing', 'font_color'];
    type BoundaryParagraphs = { reason: BoundaryReason } | { signature: string; count: number };
    /** Plain, unnumbered, non-table paragraphs with one shared format, or why not. */
    const nativeParagraphs = (model: NonNullable<ReturnType<typeof nativeModel>>, start: number, end: number): BoundaryParagraphs => {
      const hit = model.paragraphs.filter(paragraph => paragraph.pos < end && paragraph.pos + paragraph.len > start);
      if (hit.length === 0 || hit.length > 8) return { reason: 'size' };
      const signatures = new Set<string>();
      for (const paragraph of hit) {
        const nest = propVal(paragraph.prop, 'nest_level');
        const type = propVal(paragraph.prop, 'para_type');
        if (typeof nest !== 'number' || typeof type !== 'number') return { reason: 'unverified-editor' };
        if (nest !== 0 || type !== 0 || (paragraph.prop.table_row !== undefined && paragraph.prop.table_row !== null)) {
          return { reason: 'table' };
        }
        let automatic: unknown;
        try { automatic = paragraph.prop.hasAutoNum?.(); } catch { automatic = undefined; }
        if (propVal(paragraph.prop, 'list_id') !== -1 || automatic !== false) return { reason: 'numbering' };
        if (typeof propVal(paragraph.prop, 'horizontal_align_mode') !== 'number' ||
          typeof propVal(paragraph.prop, 'first_line_indent_chars') !== 'number' ||
          !isObjectLike(propVal(paragraph.prop, 'line_spacing')) || !isObjectLike(propVal(paragraph.prop, 'basestyle'))) {
          return { reason: 'unverified-editor' };
        }
        signatures.add(JSON.stringify(PARAGRAPH_KEYS.map(key => stable(propVal(paragraph.prop, key)))));
      }
      if (signatures.size !== 1) return { reason: 'paragraph-format' };
      return { signature: [...signatures][0]!, count: hit.length };
    };
    type NativeModel = NonNullable<ReturnType<typeof nativeModel>>;
    // Capture immutable values before awaiting the public bridge. Compare visible
    // characters, not run boundaries: tracking can split a run or hide an old mark.
    const captureCharacters = (model: NativeModel, start: number, end: number) => {
      const formats: string[] = [];
      let text = '';
      for (const run of model.characters) {
        if (run.pos >= end) break;
        if (run.pos + run.len <= start || model.utils.isRevisionHiddenChp?.(run.prop)) continue;
        const signature = JSON.stringify(CHARACTER_KEYS.map(key => stable(propVal(run.prop, key))));
        const part = model.raw.slice(Math.max(run.pos, start), Math.min(run.pos + run.len, end));
        text += part;
        for (let i = 0; i < part.length; i++) formats.push(signature);
      }
      return { text, formats };
    };
    type Characters = ReturnType<typeof captureCharacters>;
    const unchangedFormatting = (before: Characters, after: Characters): boolean => {
      // Removing or inserting a paragraph boundary must not restyle the
      // characters beside it. Compare both unchanged flanks of a text edit.
      const visible = (c: Characters) => c.formats.filter((_, i) => c.text[i] !== '\r' && c.text[i] !== '\n');
      const a = before.text.replace(/[\r\n]/gu, ''), b = after.text.replace(/[\r\n]/gu, '');
      const from = visible(before), to = visible(after);
      let left = 0;
      while (left < a.length && left < b.length && a[left] === b[left]) {
        if (from[left] !== to[left]) return false;
        left++;
      }
      let i = a.length - 1, j = b.length - 1;
      while (i >= left && j >= left && a[i] === b[j]) {
        if (from[i--] !== to[j--]) return false;
      }
      return true;
    };

    const readRangeText = async (
      rangeStart: number,
      rangeEnd: number,
    ): Promise<string | undefined> => {
      if (rangeStart < 0 || rangeEnd <= rangeStart) return undefined;
      try {
        const candidate = await maybeAwait(
          (rangeFn as (s: number, e: number) => unknown).call(
            activeDocument,
            rangeStart,
            rangeEnd,
          ),
        );
        if (!isObjectLike(candidate)) return undefined;
        const text = await maybeAwait(candidate.Text);
        return revision !== null ? revision.rangeView(rangeStart, rangeEnd, text)
          : typeof text === 'string' ? text : undefined;
      } catch {
        return undefined;
      }
    };

    const readContentText = async (): Promise<string | undefined> => {
      try {
        const content = await maybeAwait(
          (activeDocument as { Content?: unknown }).Content,
        );
        if (!isObjectLike(content)) return undefined;
        const text = await maybeAwait(content.Text);
        return typeof text === 'string' ? text : undefined;
      } catch {
        return undefined;
      }
    };

    const needlesFor = (text: string): string[] => {
      const needles = [text];
      if (text.includes('\n')) {
        needles.push(text.replace(/\n/g, '\r'));
        needles.push(text.replace(/\n/g, '\r\n'));
      }
      if (text.includes('\r') && !text.includes('\n')) {
        needles.push(text.replace(/\r/g, '\n'));
        needles.push(text.replace(/\r/g, '\r\n'));
      }
      return needles.filter((n, i) => needles.indexOf(n) === i);
    };

    const findIn = (
      content: string,
      text: string,
    ): { start: number; end: number } | undefined => {
      for (const needle of needlesFor(text)) {
        const start = content.indexOf(needle);
        if (needle.length === 0 || start === -1) continue;
        if (content.indexOf(needle, start + 1) !== -1) return undefined;
        return { start, end: start + needle.length };
      }
      return undefined;
    };

    const findNormalized = (
      content: string,
      text: string,
    ): { start: number; end: number } | undefined => {
      let normalized = '';
      const rawIndexAt: number[] = [];
      let index = 0;
      while (index < content.length) {
        rawIndexAt.push(index);
        const code = content.charCodeAt(index);
        if (code === 13) {
          normalized += '\n';
          index += content.charCodeAt(index + 1) === 10 ? 2 : 1;
        } else if (code === 10 || code === 11 || code === 12) {
          normalized += '\n';
          index += 1;
        } else {
          normalized += content[index];
          index += 1;
        }
      }
      const needle = Array.from(text)
        .map((char) => {
          const code = char.charCodeAt(0);
          return code === 13 || code === 10 || code === 11 || code === 12
            ? '\n'
            : char;
        })
        .join('');
      const at = normalized.indexOf(needle);
      if (
        needle.length === 0 || at === -1 ||
        normalized.indexOf(needle, at + 1) !== -1
      ) return undefined;
      const start = rawIndexAt[at];
      if (start === undefined) return undefined;
      const end =
        at + needle.length < rawIndexAt.length
          ? (rawIndexAt[at + needle.length] ?? content.length)
          : content.length;
      return { start, end };
    };

    // The strict M4 guard: the span a write may replace must read back
    // EOL-normalized-equal to the expected text. No tolerant matching here —
    // a span carrying extra characters would delete them on assignment.
    const verifies = (text: string | undefined): text is string =>
      text !== undefined && normalizeEol(text) === normalizeEol(expectedBefore);

    // Uniqueness belongs to the entire reviewed context, not its smallest
    // differing character. Even a matching hint cannot authorize one of many
    // spaces/commas. Restore is pinned to the actual post-write coordinates.
    let contentText = await readContentText();
    const publicBefore = contentText;
    let revisionContext: { start: number; end: number } | undefined;
    // Native span of an edit that covers hidden revision text, with its new visible text.
    let coveredSpan: { start: number; end: number; inserted: string } | undefined;
    // Visible (review-coordinate) start of the context; boundary verification
    // compares the visible body before and after the assignment from here.
    let visibleContextStart: number | undefined;
    if (contentText !== undefined) {
      try { revision = readRevisionSnapshot(contentText); }
      catch { return { ok: false, errorCode: 'range-mismatch', stage: 'revision-read' }; }
    }
    if (revision !== null) {
      // Locate in exactly the same visible body used for review. Then carry
      // unchanged hidden text in the context, never in the actual edit span.
      let sourceAt: number;
      let sourceEnd: number;
      if (args.phase === 'write') {
        const found = findIn(revision.text, expectedBefore) ?? findNormalized(revision.text, expectedBefore);
        const normalized = normalizeEol(revision.text);
        const needle = normalizeEol(expectedBefore);
        const at = normalized.indexOf(needle);
        if (!found || !needle || at < 0 || normalized.indexOf(needle, at + 1) !== -1) {
          return { ok: false, errorCode: 'range-mismatch', stage: 'content' };
        }
        sourceAt = found.start;
        sourceEnd = found.end;
        revisionContext = { start: revision.positions[sourceAt]!, end: revision.positions[sourceEnd - 1]! + 1 };
      } else {
        // Recovery remains pinned to this transaction's actual native range.
        sourceAt = revision.positions.findIndex(position => position >= args.rawStart);
        sourceEnd = revision.positions.findIndex(position => position >= args.rawEnd);
        if (sourceEnd < 0) sourceEnd = revision.positions.length;
        revisionContext = { start: args.rawStart, end: args.rawEnd };
      }
      const visible = revision.text.slice(sourceAt, sourceEnd);
      const before = normalizeEol(visible);
      const after = normalizeEol(writeText);
      if (sourceAt < 0 || sourceEnd <= sourceAt || before !== normalizeEol(expectedBefore) ||
        revisionContext.start !== revision.positions[sourceAt] || revisionContext.end !== revision.positions[sourceEnd - 1]! + 1) {
        return { ok: false, errorCode: 'range-mismatch', stage: 'context' };
      }
      let left = 0;
      while (left < Math.min(before.length, after.length) && before[left] === after[left]) left += 1;
      let right = 0;
      while (right < before.length - left && right < after.length - left &&
        before[before.length - right - 1] === after[after.length - right - 1]) right += 1;
      // Avoid splitting a UTF-16 surrogate pair at either boundary (A-29).
      if (left > 0 && isHighSurrogate(before.charCodeAt(left - 1))) left -= 1;
      if (right > 0 && isLowSurrogate(before.charCodeAt(before.length - right))) right -= 1;
      const removed = before.slice(left, before.length - right);
      const inserted = after.slice(left, after.length - right);
      // A paragraph-boundary edit continues to the same native §4.1 gate as an
      // ordinary document below; the edit span itself still may not touch
      // hidden revisions (checked next and again before the assignment).
      visibleContextStart = sourceAt;
      const boundaries = [0];
      for (let i = 0; i < visible.length;) {
        i += visible[i] === '\r' && visible[i + 1] === '\n' ? 2 : 1;
        boundaries.push(i);
      }
      const visibleStart = sourceAt + boundaries[left]!;
      const visibleEnd = sourceAt + boundaries[before.length - right]!;
      const start = visibleStart < sourceEnd ? revision.positions[visibleStart]! : revisionContext.end;
      const end = visibleEnd > visibleStart ? revision.positions[visibleEnd - 1]! + 1 : start;
      // 2.1.67（用户 2026-11-04 决定）：修改范围内夹着已删除修订时，以一次赋值
      // 覆盖整个范围、只写新的可见文字；编辑器把范围内的旧删除并入这次删除
      // （test 公文实测）。范围外的修订必须原样保留，写后核对。
      const hiddenInSpan = revision.ranges.reduce((count, range) =>
        count + Math.max(0, Math.min(range.end, end) - Math.max(range.start, start)), 0);
      if (end - start !== removed.length + hiddenInSpan) {
        return { ok: false, errorCode: 'range-mismatch', stage: 'revision-overlap' };
      }
      if (hiddenInSpan > 0) coveredSpan = { start, end, inserted };
      expectedBefore = revision.raw.slice(revisionContext.start, revisionContext.end);
      writeText = revision.raw.slice(revisionContext.start, start) + inserted + revision.raw.slice(end, revisionContext.end);
      contentText = revision.raw;
    }
    if (args.phase === 'write' && revision === null) {
      if (contentText === undefined || expectedBefore.length === 0) {
        return { ok: false, errorCode: 'range-mismatch', stage: 'content' };
      }
      const normalized = normalizeEol(contentText);
      const needle = normalizeEol(expectedBefore);
      const first = normalized.indexOf(needle);
      if (first === -1 || normalized.indexOf(needle, first + 1) !== -1) {
        return { ok: false, errorCode: 'range-mismatch', stage: 'content' };
      }
    }

    // Range() coordinates and Content.Text string indices disagree on the
    // real OA (observed drift). Resolve candidates in order and keep only a
    // strictly verified span: hint -> Content.Text location -> Range-full
    // anchor sweep (+/-24). Nothing is written without a verified span.
    let resolved: { start: number; end: number } | undefined = revisionContext;
    const hintStart = args.rawStart;
    const hintEnd = args.rawEnd;
    if (resolved === undefined && verifies(await readRangeText(hintStart, hintEnd))) {
      resolved = { start: hintStart, end: hintEnd };
    }

    if (args.phase === 'restore' && resolved === undefined) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'context' };
    }
    if (resolved === undefined && typeof contentText === 'string') {
      const located = findIn(contentText, expectedBefore) ??
        findNormalized(contentText, expectedBefore);
      if (located !== undefined && verifies(await readRangeText(located.start, located.end))) {
        resolved = located;
      }
    }

    if (resolved === undefined) {
      const baseLength =
        typeof contentText === 'string' ? contentText.length : 4096;
      let rangeFull = await readRangeText(0, baseLength + 4096);
      if (rangeFull === undefined || rangeFull.length === 0) {
        rangeFull = await readRangeText(0, (baseLength + 4096) * 2);
      } else if (rangeFull.length >= baseLength + 4096) {
        const wider = await readRangeText(0, (baseLength + 4096) * 2);
        if (wider !== undefined && wider.length > rangeFull.length) {
          rangeFull = wider;
        }
      }
      if (rangeFull !== undefined && rangeFull.length > 0) {
        const anchor = (findIn(rangeFull, expectedBefore) ??
          findNormalized(rangeFull, expectedBefore))?.start;
        if (anchor !== undefined) {
          const spanLength = expectedBefore.length;
          // Full-view text indices are hints, not necessarily Range offsets.
          // Infer a candidate only from an exact, unique observed substring.
          // This is bounded calibration; no writes occur during these reads.
          let probeStart = anchor;
          const visited = new Set<number>();
          for (let attempt = 0; attempt < 4 && resolved === undefined; attempt += 1) {
            if (visited.has(probeStart)) break;
            visited.add(probeStart);
            const observed = await readRangeText(probeStart, probeStart + spanLength);
            if (observed !== undefined && normalizeEol(observed) === normalizeEol(expectedBefore)) {
              resolved = { start: probeStart, end: probeStart + spanLength };
              break;
            }
            if (observed === undefined || observed.length < 4 || observed.length !== spanLength) break;
            const observedAt = rangeFull.indexOf(observed);
            if (observedAt < 0 || rangeFull.indexOf(observed, observedAt + 1) !== -1) break;
            const next = probeStart + anchor - observedAt;
            if (next < 0 || Math.abs(next - anchor) > 4096 || next === probeStart) break;
            probeStart = next;
          }
          for (let step = 0; step <= 24 && resolved === undefined; step += 1) {
            for (const direction of step === 0 ? [0] : [step, -step]) {
              const candidateStart = anchor - direction;
              if (candidateStart < 0) continue;
              if (
                verifies(
                  await readRangeText(
                    candidateStart,
                    candidateStart + spanLength,
                  ),
                )
              ) {
                resolved = {
                  start: candidateStart,
                  end: candidateStart + spanLength,
                };
                break;
              }
            }
          }
        }
      }
    }

    if (resolved === undefined) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'context' };
    }

    const contextRange = await maybeAwait(
      (rangeFn as (s: number, e: number) => unknown).call(
        activeDocument,
        resolved.start,
        resolved.end,
      ),
    );
    if (contextRange === null || typeof contextRange !== 'object') {
      return { ok: false, errorCode: 'write-failed' };
    }
    // Final pre-write guard at the resolved coordinates.
    const observedContext = await maybeAwait((contextRange as { Text?: unknown }).Text);
    const rangeText = revision !== null ? revision.rangeView(resolved.start, resolved.end, observedContext) : observedContext;
    if (typeof rangeText !== 'string' || !verifies(rangeText)) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'context' };
    }

    // Derive the minimal edit only INSIDE the verified full context. Keep
    // raw EOL boundaries so unchanged paragraph marks are never rewritten.
    const normalizedBefore = normalizeEol(rangeText);
    const normalizedAfter = normalizeEol(writeText);
    if (
      normalizedBefore === normalizedAfter ||
      resolved.end - resolved.start !== rangeText.length
    ) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'coordinates' };
    }
    let prefix = 0;
    while (
      prefix < Math.min(normalizedBefore.length, normalizedAfter.length) &&
      normalizedBefore[prefix] === normalizedAfter[prefix]
    ) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < normalizedBefore.length - prefix &&
      suffix < normalizedAfter.length - prefix &&
      normalizedBefore[normalizedBefore.length - suffix - 1] ===
        normalizedAfter[normalizedAfter.length - suffix - 1]
    ) {
      suffix += 1;
    }
    // Avoid splitting a UTF-16 surrogate pair at either boundary (check code units).
    if (prefix > 0 && isHighSurrogate(normalizedBefore.charCodeAt(prefix - 1))) prefix -= 1;
    if (suffix > 0 && isLowSurrogate(normalizedBefore.charCodeAt(normalizedBefore.length - suffix))) suffix -= 1;
    const boundaries = [0];
    for (let at = 0; at < rangeText.length;) {
      at += rangeText[at] === '\r' && rangeText[at + 1] === '\n' ? 2 : 1;
      boundaries.push(at);
    }
    const visibleAdjacent = (index: number) => revision === null || !revision.ranges.some(range =>
      range.start < resolved.start + boundaries[index + 1]! && range.end > resolved.start + boundaries[index]!);
    // Zero-width ranges are not supported consistently by this bridge.
    // Carry an available unchanged adjacent character for insertion/deletion.
    // A blank line has its own non-empty range. Carrying the first letter of
    // the next paragraph would replace it with the blank paragraph's style.
    const deleteBlank = prefix + suffix === normalizedAfter.length && normalizedBefore[prefix - 1] === '\n'
      && /^\n+$/u.test(normalizedBefore.slice(prefix, normalizedBefore.length - suffix));
    if (!deleteBlank && (prefix + suffix === normalizedBefore.length || prefix + suffix === normalizedAfter.length)) {
      if (prefix > 0 && normalizedBefore[prefix - 1] !== '\n' && visibleAdjacent(prefix - 1)) {
        prefix -= 1;
        if (prefix > 0 && isLowSurrogate(normalizedBefore.charCodeAt(prefix))) prefix -= 1;
      } else if (suffix > 0 && normalizedBefore[normalizedBefore.length - suffix] !== '\n' && visibleAdjacent(normalizedBefore.length - suffix)) {
        suffix -= 1;
        if (suffix > 0 && isHighSurrogate(normalizedBefore.charCodeAt(normalizedBefore.length - suffix - 1))) suffix -= 1;
      }
    }
    const localStart = coveredSpan !== undefined ? coveredSpan.start - resolved.start : boundaries[prefix]!;
    const localEnd = coveredSpan !== undefined ? coveredSpan.end - resolved.start : boundaries[normalizedBefore.length - suffix]!;
    let replacement = coveredSpan !== undefined ? coveredSpan.inserted
      : normalizedAfter.slice(prefix, normalizedAfter.length - suffix);
    const beforePart = rangeText.slice(localStart, localEnd);
    if (localEnd <= localStart) {
      return { ok: false, errorCode: 'range-mismatch' };
    }
    const changesBoundary = /[\r\n]/u.test(beforePart + replacement);
    // Only this branch reads structural/format properties. Ordinary single-
    // paragraph writes retain the existing API requirements. No format setter
    // is used: mixed or unavailable metadata means no boundary assignment.
    type BoundaryInspection = { signature: string } | { reason: BoundaryReason };
    // Read-only work may outlive the timer; it can never perform a write.
    const withinBoundaryBudget = async (inspect: () => Promise<BoundaryInspection>): Promise<BoundaryInspection> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          inspect().catch((): BoundaryInspection => ({ reason: 'unverified-editor' })),
          new Promise<BoundaryInspection>((resolve) => { timer = setTimeout(() => resolve({ reason: 'timeout' }), 2500); }),
        ]);
      } finally { if (timer !== undefined) clearTimeout(timer); }
    };
    // Public-bridge gate (M4 §4.1) for editors whose native model is not
    // verified. Mixed or unavailable metadata means no boundary assignment.
    const inspectBoundary = (start: number, end: number): Promise<BoundaryInspection> => withinBoundaryBudget(async () => {
      const unverified: BoundaryInspection = { reason: 'unverified-editor' };
      if (await maybeAwait((activeDocument as { TrackRevisions?: unknown }).TrackRevisions) !== false) return unverified;
      const shapes = await maybeAwait((activeDocument as { Shapes?: unknown }).Shapes);
      const shapeCount = isObjectLike(shapes) ? await maybeAwait(shapes.Count) : undefined;
      if (typeof shapeCount !== 'number') return unverified;
      if (shapeCount !== 0) return { reason: 'objects' };
      const target = await maybeAwait((rangeFn as (s: number, e: number) => unknown).call(activeDocument, start, end));
      if (!isObjectLike(target)) return unverified;
      if (typeof target.Information !== 'function') return unverified;
      const inTable = await maybeAwait((target.Information as (args: { Type: number }) => unknown).call(target, { Type: 12 }));
      if (inTable !== false && inTable !== 0) return { reason: 'table' };
      const observedText = await maybeAwait(target.Text);
      const paragraphs = await maybeAwait(target.Paragraphs);
      if (typeof observedText !== 'string' || !isObjectLike(paragraphs) ||
        await maybeAwait(paragraphs.Count) !== normalizeEol(observedText).split('\n').length) return unverified;
      for (const key of ['Tables', 'Fields', 'Revisions', 'InlineShapes', 'ContentControls', 'Hyperlinks', 'Bookmarks']) {
        const collection = await maybeAwait(target[key]);
        const count = isObjectLike(collection) ? await maybeAwait(collection.Count) : undefined;
        if (typeof count !== 'number') return unverified;
        if (count !== 0) return { reason: key === 'Tables' ? 'table' : key === 'Revisions' ? 'unverified-editor' : 'objects' };
      }
      const list = await maybeAwait(target.ListFormat);
      const listType = isObjectLike(list) ? await maybeAwait(list.ListType) : undefined;
      if (typeof listType !== 'number') return unverified;
      if (listType !== 0) return { reason: 'numbering' };
      const result: (string | number | boolean)[] = [];
      const style = await maybeAwait(target.Style);
      const styleName = typeof style === 'string' ? style : isObjectLike(style) ? await maybeAwait(style.NameLocal) : undefined;
      if (typeof styleName !== 'string' || styleName.length === 0 || styleName.length > 128) return unverified;
      result.push(styleName);
      for (const [key, properties] of [
        ['Font', ['Name', 'NameFarEast', 'Size', 'Bold', 'Italic', 'Underline', 'Color', 'StrikeThrough', 'Superscript', 'Subscript', 'Spacing', 'Scaling']],
        ['ParagraphFormat', ['Alignment', 'FirstLineIndent', 'LeftIndent', 'RightIndent', 'SpaceBefore', 'SpaceAfter', 'SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter', 'LineSpacingRule', 'LineSpacing', 'KeepWithNext', 'KeepTogether', 'PageBreakBefore', 'WidowControl', 'OutlineLevel']],
      ] as const) {
        const mixed: BoundaryInspection = { reason: key === 'Font' ? 'character-format' : 'paragraph-format' };
        const format = await maybeAwait(target[key]);
        if (!isObjectLike(format)) return unverified;
        for (const property of properties) {
          const value = await maybeAwait(format[property]);
          if (value === undefined || value === null) return unverified;
          if (property === 'Name' || property === 'NameFarEast') {
            if (typeof value !== 'string' || value.length > 128) return unverified;
            if (value.length === 0) return mixed;
          } else if (['Bold', 'Italic', 'StrikeThrough', 'Superscript', 'Subscript', 'SpaceBeforeAuto',
            'SpaceAfterAuto', 'KeepWithNext', 'KeepTogether', 'PageBreakBefore', 'WidowControl'].includes(property)) {
            if (typeof value !== 'boolean' && value !== 0 && value !== 1 && value !== -1) return mixed;
          } else if (typeof value !== 'number' || !Number.isFinite(value)) {
            return unverified;
          } else if (
            // Mixed-value sentinels are not uniform. Automatic color is a
            // valid enum (wdColorAutomatic), unlike an unknown negative value.
            value === 9999999 ||
            (property === 'Color' ? value !== -16777216 && (value < 0 || value > 0xffffff)
              : value < -10000 || value > 10000) ||
            ((property === 'Size' || property === 'Scaling') && value <= 0)) return mixed;
          result.push(value as string | number | boolean);
        }
      }
      return { signature: JSON.stringify(result) };
    });
    // Native gate on the verified builds (null: model unavailable, use the
    // public gate). Same conditions as §4.1, read from the paragraph and
    // character model; the document-level object counts still come from the
    // public bridge, where they are available.
    let boundaryBaseline: { doc: NativeModel['doc']; tracked: boolean; chars: Characters } | undefined;
    const nativeAccessFailure = (model: NativeModel, start: number, end: number): BoundaryReason | undefined => {
      if (!boundaryBaseline || model.doc !== boundaryBaseline.doc) return 'unverified-editor';
      try {
        if (boundaryBaseline.tracked && model.utils.isRevisionHiddenMode?.() !== true) return 'view';
        const controls = model.doc.contentControls?.collect?.(start, end - start);
        if (!Array.isArray(controls)) return 'unverified-editor';
        if (controls.length !== 0) return 'objects';
      } catch { return 'unverified-editor'; }
      return undefined;
    };
    const inspectNativeBoundary = async (start: number, end: number, editStart: number, editEnd: number): Promise<BoundaryInspection | null> => {
      let model: ReturnType<typeof nativeModel>;
      try { model = nativeModel(); } catch { model = null; }
      if (model === null) return null;
      const native = model;
      const chars = captureCharacters(native, start, end);
      return withinBoundaryBudget(async () => {
        if (native.raw.slice(start, end) !== rangeText) return { reason: 'unverified-editor' };
        const track = await maybeAwait((activeDocument as { TrackRevisions?: unknown }).TrackRevisions);
        if (track === true) {
          // Tracked edits are only verifiable in the final view that the
          // review reads: deleted text and marks hidden.
          let hiddenMode: unknown;
          try { hiddenMode = native.utils.isRevisionHiddenMode?.(); } catch { hiddenMode = undefined; }
          if (hiddenMode !== true) return { reason: 'view' };
        } else if (track !== false) return { reason: 'unverified-editor' };
        for (const key of ['Shapes', 'InlineShapes', 'Fields']) {
          const collection = await maybeAwait((activeDocument as Record<string, unknown>)[key]);
          const count = isObjectLike(collection) ? await maybeAwait(collection.Count) : undefined;
          if (typeof count !== 'number') return { reason: 'unverified-editor' };
          if (count !== 0) return { reason: 'objects' };
        }
        const target = await maybeAwait((rangeFn as (s: number, e: number) => unknown).call(activeDocument, start, end));
        const controls = isObjectLike(target) ? await maybeAwait(target.ContentControls) : undefined;
        const controlCount = isObjectLike(controls) ? await maybeAwait(controls.Count) : undefined;
        if (typeof controlCount !== 'number') return { reason: 'unverified-editor' };
        if (controlCount !== 0) return { reason: 'objects' };
        // Cell, field, object, page-break and line-break marks all appear as
        // control characters in the native text; only paragraph marks pass.
        if (Array.from(native.raw.slice(start, end)).some((char) => {
          const code = char.charCodeAt(0);
          return code < 32 && code !== 10 && code !== 13;
        })) return { reason: 'special-content' };
        const paragraphs = nativeParagraphs(native, start, end);
        if ('reason' in paragraphs) return paragraphs;
        // Compare the nearest visible characters across a removed paragraph
        // mark. Treat CRLF as one boundary, including in tracked documents.
        const leftText = captureCharacters(native, start, editStart).text;
        const edited = captureCharacters(native, editStart, editEnd).text;
        for (const match of edited.matchAll(/\r\n?|\n/gu)) {
          const left = leftText.length + match.index - 1, right = left + 1 + match[0].length;
          if (left >= 0 && right < chars.text.length &&
            !/[\r\n]/u.test(chars.text[left]! + chars.text[right]!) &&
            chars.formats[left] !== chars.formats[right]) return { reason: 'character-format' };
        }
        boundaryBaseline = { doc: native.doc, tracked: track === true, chars };
        return { signature: paragraphs.signature };
      });
    };
    let boundaryFormat: string | undefined;
    let nativeBoundary = false;
    let preVisible: string | undefined;
    let visibleStartPre: number | undefined;
    const verifyNativeBoundarySync = (start: number, end: number): BoundaryReason | undefined => {
      const model = nativeModel();
      if (!model || !boundaryBaseline || model.raw.slice(start, end) !== rangeText) return 'unverified-editor';
      const access = nativeAccessFailure(model, start, end);
      if (access) return access;
      const paragraphs = nativeParagraphs(model, start, end);
      if ('reason' in paragraphs) return paragraphs.reason;
      if (paragraphs.signature !== boundaryFormat) return 'paragraph-format';
      const chars = captureCharacters(model, start, end);
      const baseline = boundaryBaseline.chars;
      if (chars.text !== baseline.text || chars.formats.some((value, index) => value !== baseline.formats[index])) return 'character-format';
      return undefined;
    };
    const normalizedSpanEnd = (value: string, start: number, normalizedLength: number): number | undefined => {
      let pos = start;
      let count = 0;
      while (count < normalizedLength) {
        if (pos >= value.length) return undefined;
        pos += value[pos] === '\r' && value[pos + 1] === '\n' ? 2 : 1;
        count += 1;
      }
      return pos;
    };
    if (changesBoundary) {
      if (![normalizedBefore, normalizedAfter].every((value) => value.length <= 2048 &&
        value.split('\n').length <= 4 && value.trim().length > 0 && !value.startsWith('\n') && !value.endsWith('\n'))) {
        return { ok: false, errorCode: 'boundary-unsupported', reason: 'size' };
      }
      if ([normalizedBefore, normalizedAfter].some((value) =>
        Array.from(value).some((char) => char.charCodeAt(0) < 32 && char !== '\n'))) {
        return { ok: false, errorCode: 'boundary-unsupported', reason: 'special-content' };
      }
      // Use the editor's observed paragraph encoding, including during
      // restoration. Never turn a CRLF pair into two paragraph boundaries.
      const contentBefore = await readContentText();
      // The verified Range encoding wins over a differently normalized
      // Content.Text view. Use the full view only for a single-paragraph split.
      const separators: string[] = rangeText.match(/\r\n|\r|\n/gu) ??
        contentBefore?.match(/\r\n|\r|\n/gu) ?? [];
      if (args.phase === 'restore' && separators.length === 0) {
        // A join may have removed the document's last separator. The original
        // transaction carries its exact raw encoding for coordinate-bound restore.
        separators.push(...(args.originalText.match(/\r\n|\r|\n/gu) ?? []));
      }
      const separator = separators[0];
      if (separator === undefined || separators.some((item) => item !== separator)) {
        return { ok: false, errorCode: 'boundary-unsupported', reason: 'encoding' };
      }
      const native = await inspectNativeBoundary(resolved.start, resolved.end,
        resolved.start + localStart, resolved.start + localEnd);
      if (native === null) {
        const inspected = await inspectBoundary(resolved.start, resolved.end);
        if ('reason' in inspected) return { ok: false, errorCode: 'boundary-unsupported', reason: inspected.reason };
        boundaryFormat = inspected.signature;
      } else {
        if ('reason' in native) return { ok: false, errorCode: 'boundary-unsupported', reason: native.reason };
        // Verification compares the visible body (what review reads) before
        // and after, so record where this context starts in it.
        if (revision !== null && visibleContextStart !== undefined) {
          preVisible = revision.text;
          visibleStartPre = visibleContextStart;
        } else {
          let mapping: ReturnType<typeof readRevisionSnapshot> = null;
          try { mapping = publicBefore === undefined ? null : readRevisionSnapshot(publicBefore, true); } catch { mapping = null; }
          const at = mapping === null ? -1 : mapping.positions.indexOf(resolved.start);
          if (mapping === null || at < 0) return { ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' };
          preVisible = mapping.text;
          visibleStartPre = at;
        }
        const beforeVisible = normalizeEol(args.phase === 'write' ? args.originalText : args.suggestedText);
        const beforeEndPre = normalizedSpanEnd(preVisible, visibleStartPre, beforeVisible.length);
        if (beforeEndPre === undefined || normalizeEol(preVisible.slice(visibleStartPre, beforeEndPre)) !== beforeVisible) {
          return { ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' };
        }
        boundaryFormat = native.signature;
        nativeBoundary = true;
      }
      replacement = replacement.replaceAll('\n', separator);
    }
    // Post-write check for a native-gated boundary edit: a fresh visible
    // mapping must show exactly the expected context with the rest of the body
    // unchanged, and every native paragraph now covering it must keep the
    // pre-write format. Returns the actual native span for restoration.
    const verifyNativeBoundary = (publicAfter: string): { start: number; end: number } | undefined => {
      if (preVisible === undefined || visibleStartPre === undefined || boundaryFormat === undefined) return undefined;
      let mapping: ReturnType<typeof readRevisionSnapshot>;
      try { mapping = readRevisionSnapshot(publicAfter, true); } catch { return undefined; }
      if (mapping === null) return undefined;
      const beforeVisible = normalizeEol(args.phase === 'write' ? args.originalText : args.suggestedText);
      const afterVisible = normalizeEol(args.phase === 'write' ? args.suggestedText : args.originalText);
      const at = visibleStartPre;
      const beforeEnd = normalizedSpanEnd(preVisible, at, beforeVisible.length);
      const afterEnd = normalizedSpanEnd(mapping.text, at, afterVisible.length);
      if (afterVisible.length === 0 || beforeEnd === undefined || afterEnd === undefined ||
        mapping.text.slice(0, at) !== preVisible.slice(0, at) ||
        normalizeEol(mapping.text.slice(at, afterEnd)) !== afterVisible ||
        mapping.text.slice(afterEnd) !== preVisible.slice(beforeEnd)) return undefined;
      const nativeStart = mapping.positions[at];
      const nativeLast = mapping.positions[afterEnd - 1];
      if (nativeStart === undefined || nativeLast === undefined) return undefined;
      let model: ReturnType<typeof nativeModel>;
      try { model = nativeModel(); } catch { model = null; }
      if (model === null) return undefined;
      const paragraphs = nativeParagraphs(model, nativeStart, nativeLast + 1);
      if ('reason' in paragraphs || paragraphs.signature !== boundaryFormat) return undefined;
      if (!boundaryBaseline || nativeAccessFailure(model, nativeStart, nativeLast + 1)) return undefined;
      const chars = captureCharacters(model, nativeStart, nativeLast + 1);
      if (normalizeEol(chars.text) !== afterVisible || !unchangedFormatting(boundaryBaseline.chars, chars)) return undefined;
      return { start: nativeStart, end: nativeLast + 1 };
    };
    const editStart = resolved.start + localStart;
    const editEnd = resolved.start + localEnd;
    // A digit inside a native equation can look like ordinary prose in
    // Range.Text. Refuse the affected paragraph, not unrelated suggestions.
    if (initialNativeText !== undefined) {
      const native: string = initialNativeText;
      const from = editStart === 0 ? 0 : native.lastIndexOf('\r', editStart - 1) + 1;
      const next = native.indexOf('\r', editEnd);
      const span = native.slice(from, next < 0 ? native.length : next);
      if (span.includes('\u001a') || span.includes('\u001b')) {
        return { ok: false, errorCode: 'boundary-unsupported', reason: 'special-content' };
      }
    }
    // Never pass a sliced or malformed UTF-16 span to the host (W07).
    if (
      scanUtf16(beforePart).malformed ||
      scanUtf16(replacement).malformed ||
      (localStart > 0 && isHighSurrogate(rangeText.charCodeAt(localStart - 1)) && isLowSurrogate(rangeText.charCodeAt(localStart))) ||
      (localEnd < rangeText.length && isHighSurrogate(rangeText.charCodeAt(localEnd - 1)) && isLowSurrogate(rangeText.charCodeAt(localEnd)))
    ) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'coordinates' };
    }
    if (revision !== null && revision.ranges.some(range => range.start < editEnd && range.end > editStart)
      && (coveredSpan === undefined || coveredSpan.start !== editStart || coveredSpan.end !== editEnd)) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'revision-overlap' };
    }
    // Local Range views can also drift from full Range.Text. Check both
    // flanks as well as the edited span; a matching space alone is insufficient.
    if (
      (localStart > 0 &&
        await readRangeText(resolved.start, editStart) !== rangeText.slice(0, localStart)) ||
      (localEnd < rangeText.length &&
        await readRangeText(editEnd, resolved.end) !== rangeText.slice(localEnd))
    ) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'flanks' };
    }
    if (!verifies(await readRangeText(resolved.start, resolved.end))) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'context' };
    }
    if (isExpired()) {
      return { ok: false, errorCode: 'verify-failed' };
    }
    // Construct the assignment range last: no intervening Range() call may
    // retarget a bridge that exposes live mutable range proxies.
    const range = await maybeAwait(
      (rangeFn as (s: number, e: number) => unknown).call(activeDocument, editStart, editEnd),
    );
    if (isExpired()) {
      return { ok: false, errorCode: 'verify-failed' };
    }
    const finalText = isObjectLike(range) ? await maybeAwait(range.Text) : undefined;
    if (isExpired()) {
      return { ok: false, errorCode: 'verify-failed' };
    }
    if (!isObjectLike(range) || (revision !== null ? revision.rangeView(editStart, editEnd, finalText) : finalText) !== beforePart) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'final-range' };
    }

    // A typed paragraph-start number is written only where the editor shows
    // no automatic number (2.1.59). Read live from the native model on the
    // verified builds; an editor that cannot confirm keeps it manual.
    if (args.phase === 'write' && args.numberingGuard === true) {
      let model: ReturnType<typeof nativeModel>;
      try { model = nativeModel(); } catch { model = null; }
      if (model === null || model.raw.slice(resolved.start, resolved.end) !== rangeText) {
        return { ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' };
      }
      const touchedEnd = Math.max(editEnd, editStart + 1);
      for (const paragraph of model.paragraphs.filter(item => item.pos < touchedEnd && item.pos + item.len > editStart)) {
        let automatic: unknown;
        try { automatic = paragraph.prop.hasAutoNum?.(); } catch { automatic = undefined; }
        if (typeof automatic !== 'boolean') return { ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' };
        if (automatic || propVal(paragraph.prop, 'list_id') !== -1) {
          return { ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' };
        }
      }
    }

    // Revision state outside the edit span (raw text and per-character
    // deleted marks) before the assignment; compared again afterwards.
    const outsideBefore = revision !== null && args.phase === 'write' ? traceState() : undefined;
    if (revision !== null && args.phase === 'write' && outsideBefore === undefined) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'revision-read' };
    }

    // Raw text and deleted marks outside [start, end) must be exactly as they
    // were before an assignment. The editor may still be marking the deleted
    // text right after it (2026-11-04 实测): poll briefly before judging.
    // 2026-11-05 真机：赋值约 60 毫秒后才落到原生模型，落地前文档未变、前后文字
    // 自然“不变”。逐处写入时旧核对因此立即通过并记下写入前的状态，下一处再核对
    // 时前一处才落地，整笔修改被误判为无法确认而锁定页面。改动处本身必须已经
    // 变化（这次赋值已落地），才算核对通过。
    const keptAround = async (before: { raw: string; mask: string }, start: number, end: number): Promise<boolean> => {
      const head = before.raw.slice(0, start), headMask = before.mask.slice(0, start);
      const tail = before.raw.slice(end), tailMask = before.mask.slice(end);
      const middle = before.raw.slice(start, end), middleMask = before.mask.slice(start, end);
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (attempt > 0) await new Promise<void>((resolveTimer) => { setTimeout(resolveTimer, 30); });
        const after = traceState();
        if (after !== undefined && after.raw.length >= head.length + tail.length
          && after.raw.startsWith(head) && after.mask.startsWith(headMask)
          && after.raw.endsWith(tail) && after.mask.endsWith(tailMask)
          && (after.raw.slice(head.length, after.raw.length - tail.length) !== middle
            || after.mask.slice(head.length, after.mask.length - tail.length) !== middleMask)) return true;
      }
      return false;
    };

    // 同段多处修改逐处写入（2.1.67，用户 2026-11-04 决定）：实际修改区间内
    // 被至少两个未改字隔开的各处改动分别赋值，未改的文字连同其格式、其中的
    // 旧修订都不重写，修订痕迹只落在真正改动的位置。只用于普通写入（不跨段落、
    // 非编号卡、无代理对）；拆不开时仍按原来的一次赋值。
    type Hunk = { start: number; end: number; raw: string; visible: string; text: string };
    const splitEdit = (): Hunk[] | undefined => {
      if (args.phase !== 'write' || changesBoundary || args.numberingGuard === true) return undefined;
      const beforeUtf16 = scanUtf16(beforePart);
      const replaceUtf16 = scanUtf16(replacement);
      if (
        beforeUtf16.malformed ||
        replaceUtf16.malformed ||
        beforeUtf16.hasSurrogatePair ||
        replaceUtf16.hasSurrogatePair ||
        /[\r\n]/u.test(beforePart) ||
        /[\r\n]/u.test(replacement) ||
        beforePart.length !== editEnd - editStart
      ) {
        return undefined;
      }
      const hiddenAt = (at: number) => revision !== null && revision.ranges.some(r => r.start <= at && at < r.end);
      const visibleAt: number[] = [];
      for (let at = editStart; at < editEnd; at += 1) if (!hiddenAt(at)) visibleAt.push(at);
      const a = visibleAt.map(at => beforePart[at - editStart]!).join('');
      const b = replacement;
      const n = a.length, m = b.length;
      if (n === 0 || (n + 1) * (m + 1) > 1_000_000) return undefined;
      // Longest common subsequence of the old and new visible text.
      const width = m + 1;
      const table = new Uint16Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
          table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1
            : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
        }
      }
      const changes: { a0: number; a1: number; b0: number; b1: number }[] = [];
      let open: { a0: number; a1: number; b0: number; b1: number } | undefined;
      for (let i = 0, j = 0; i < n || j < m;) {
        if (i < n && j < m && a[i] === b[j] && table[i * width + j] === table[(i + 1) * width + j + 1]! + 1) {
          if (open !== undefined) { changes.push(open); open = undefined; }
          i += 1; j += 1;
          continue;
        }
        open ??= { a0: i, a1: i, b0: j, b1: j };
        if (j < m && (i >= n || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) j += 1;
        else i += 1;
        open.a1 = i; open.b1 = j;
      }
      if (open !== undefined) changes.push(open);
      // Changes separated by fewer than two unchanged characters stay together.
      const merged: typeof changes = [];
      for (const change of changes) {
        const last = merged.at(-1);
        if (last !== undefined && change.a0 - last.a1 < 2) { last.a1 = change.a1; last.b1 = change.b1; }
        else merged.push({ ...change });
      }
      if (merged.length < 2 || merged.length > 16) return undefined;
      const hunks: Hunk[] = [];
      let rebuilt = '';
      let cursor = 0;
      for (const change of merged) {
        let { a0, a1, b0, b1 } = change;
        // Zero-width ranges are not supported consistently by this bridge:
        // a pure insertion/deletion carries one unchanged neighbour.
        if (a0 === a1 || b0 === b1) {
          if (a0 > 0) { a0 -= 1; b0 -= 1; }
          else if (a1 < n) { a1 += 1; b1 += 1; }
          else return undefined;
        }
        if (a0 < cursor || a1 <= a0) return undefined;
        rebuilt += a.slice(cursor, a0) + b.slice(b0, b1);
        cursor = a1;
        const start = visibleAt[a0]!, end = visibleAt[a1 - 1]! + 1;
        const hunkRaw = beforePart.slice(start - editStart, end - editStart);
        const hunkVisible = a.slice(a0, a1);
        const hunkText = b.slice(b0, b1);
        if (scanUtf16(hunkRaw).malformed || scanUtf16(hunkVisible).malformed || scanUtf16(hunkText).malformed) {
          return undefined;
        }
        hunks.push({ start, end, raw: hunkRaw, visible: hunkVisible, text: hunkText });
      }
      rebuilt += a.slice(cursor);
      return rebuilt === b ? hunks : undefined;
    };
    const hunks = splitEdit();

    if (hunks === undefined) {
      if (isExpired()) {
        return { ok: false, errorCode: 'verify-failed' };
      }
      // Zero-await final native boundary recheck before assignment (A-04).
      if (changesBoundary && nativeBoundary) {
        const reason = verifyNativeBoundarySync(resolved.start, resolved.end);
        if (reason) return { ok: false, errorCode: 'boundary-unsupported', reason };
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
      }
      // One assignment only. Extra Delete/InsertAfter/Font/ParagraphFormat calls
      // were observed to leak last-paragraph indent and freeze WPS undo/redo.
      if (nowReadOnly()) return { ok: false, errorCode: 'read-only' };
      assigned = true;
      (range as { Text?: unknown }).Text = replacement;
      if (outsideBefore !== undefined && !(await keptAround(outsideBefore, editStart, editEnd))) {
        return { ok: false, errorCode: 'verify-failed' };
      }
    } else {
      // Last change first, so the native positions of earlier ones stay valid.
      // Each assignment is still exactly one Text set on a freshly verified
      // range; nothing else is written between or after them.
      for (let index = hunks.length - 1; index >= 0; index -= 1) {
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        const hunk = hunks[index]!;
        const stop = (): OneShotWriteOutcome => assigned
          ? { ok: false, errorCode: 'verify-failed' }
          : { ok: false, errorCode: 'range-mismatch', stage: 'final-range' };
        const state = revision !== null ? traceState() : undefined;
        if (revision !== null && (state === undefined || state.raw.slice(hunk.start, hunk.end) !== hunk.raw)) return stop();
        // Without the native model: the unwritten part of the context must
        // still read exactly as verified.
        if (revision === null && assigned &&
          await readRangeText(resolved.start, hunk.end) !== rangeText.slice(0, hunk.end - resolved.start)) return stop();
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        const target = await maybeAwait(
          (rangeFn as (s: number, e: number) => unknown).call(activeDocument, hunk.start, hunk.end),
        );
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        const seen = isObjectLike(target) ? await maybeAwait(target.Text) : undefined;
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        let expectedSeen: string | undefined = hunk.visible;
        if (revision !== null) {
          try {
            const env = globalThis as unknown as { APP?: { data?: { doc?: {
              getDataLogic?: (name: 'final') => { specHidden?: { getText?: (s: number, l: number) => { text?: unknown } } };
            } } } };
            const projected = env.APP?.data?.doc?.getDataLogic?.('final')?.specHidden?.getText?.(hunk.start, hunk.end - hunk.start)?.text;
            expectedSeen = typeof projected === 'string' && (projected === hunk.visible || projected === hunk.raw)
              ? projected
              : undefined;
          } catch {
            expectedSeen = undefined;
          }
        }
        if (!isObjectLike(target) || expectedSeen === undefined || seen !== expectedSeen) return stop();
        // Zero-await final native state recheck right before hunk assignment (A-05).
        if (revision !== null && state !== undefined) {
          const currentState = traceState();
          if (
            currentState === undefined ||
            currentState.raw !== state.raw ||
            currentState.mask !== state.mask ||
            currentState.raw.slice(hunk.start, hunk.end) !== hunk.raw ||
            (!assigned && !revision.current())
          ) {
            return stop();
          }
        }
        if (isExpired()) return { ok: false, errorCode: 'verify-failed' };
        if (nowReadOnly()) return { ok: false, errorCode: assigned ? 'verify-failed' : 'read-only' };
        assigned = true;
        (target as { Text?: unknown }).Text = hunk.text;
        if (state !== undefined && !(await keptAround(state, hunk.start, hunk.end))) {
          return { ok: false, errorCode: 'verify-failed' };
        }
      }
    }

    // Assignment may have taken effect. A failed reread is not a clean miss.
    const content = await maybeAwait(
      (activeDocument as { Content?: unknown }).Content,
    );
    if (content === null || typeof content !== 'object') {
      return { ok: false, errorCode: 'verify-failed' };
    }
    const text = await maybeAwait((content as { Text?: unknown }).Text);
    if (typeof text !== 'string') {
      return { ok: false, errorCode: 'verify-failed' };
    }
    if (changesBoundary && nativeBoundary) {
      // Text assignment already happened. Do not claim success or replay it
      // when paragraph structure/format preservation cannot be confirmed.
      const verified = verifyNativeBoundary(text);
      if (verified === undefined) return { ok: false, errorCode: 'verify-failed' };
      return { ok: true, textAfter: text, restoreRange: verified };
    }
    if (changesBoundary) {
      const afterEnd = resolved.end - beforePart.length + replacement.length;
      const inspected = normalizeEol(await readRangeText(resolved.start, afterEnd) ?? '') === normalizedAfter
        ? await inspectBoundary(resolved.start, afterEnd) : undefined;
      if (inspected === undefined || 'reason' in inspected || inspected.signature !== boundaryFormat) {
        // Text assignment already happened. Do not claim success or replay it
        // when paragraph structure/format preservation cannot be confirmed.
        return { ok: false, errorCode: 'verify-failed' };
      }
    }
    let restoreRange = {
      start: resolved.start,
      end: resolved.end - beforePart.length + replacement.length,
    };
    const visibleAt = visibleContextStart ?? (
      revision === null && publicBefore !== undefined && contentText === publicBefore ? resolved.start : undefined
    );
    if (visibleAt !== undefined) {
      let postMapping: ReturnType<typeof readRevisionSnapshot> = null;
      try { postMapping = readRevisionSnapshot(text, true); } catch { postMapping = null; }
      const expectedAfterVisible = normalizeEol(args.phase === 'write' ? args.suggestedText : args.originalText);
      if (postMapping !== null && postMapping.ranges.length > 0 && expectedAfterVisible.length > 0) {
        const preHead = revision !== null ? revision.text.slice(0, visibleAt) : publicBefore?.slice(0, visibleAt);
        let spanEnd = visibleAt;
        let seenNormalized = 0;
        while (spanEnd < postMapping.text.length && seenNormalized < expectedAfterVisible.length) {
          spanEnd += postMapping.text[spanEnd] === '\r' && postMapping.text[spanEnd + 1] === '\n' ? 2 : 1;
          seenNormalized += 1;
        }
        if (preHead !== undefined && postMapping.text.slice(0, visibleAt) === preHead &&
          seenNormalized === expectedAfterVisible.length &&
          normalizeEol(postMapping.text.slice(visibleAt, spanEnd)) === expectedAfterVisible) {
          const nativeStart = postMapping.positions[visibleAt];
          const nativeLast = postMapping.positions[spanEnd - 1];
          if (nativeStart !== undefined && nativeLast !== undefined) {
            restoreRange = { start: nativeStart, end: nativeLast + 1 };
          }
        }
      }
    }
    return {
      ok: true,
      textAfter: text,
      restoreRange,
    };
  } catch {
    return { ok: false, errorCode: assigned ? 'verify-failed' : 'write-failed' };
  }
}
