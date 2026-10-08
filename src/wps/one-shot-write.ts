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
    if (activeDocument === null || typeof activeDocument !== 'object') {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const rangeFn = (activeDocument as { Range?: unknown }).Range;
    if (typeof rangeFn !== 'function') {
      return { ok: false, errorCode: 'write-failed' };
    }

    // The reader removes hidden revisions before review. Their native character
    // positions still exist, including before the first visible paragraph. Keep
    // this adapter local: executeScript serializes this function without imports.
    // The build gate and visibility rules match revision-stable-read.ts.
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
      if (!['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
        'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'].every(name => scripts.has(name))) return null;
      const app = env.APP;
      const doc = app.data.doc;
      const length = doc.getMainTextLength();
      if (!Number.isSafeInteger(length) || length < 0 || length > 500_000) throw new Error('revision-length');
      const logic = doc.getDataLogic('final');
      const hidden = logic.specHidden;
      const raw = hidden.prime.getText(0, length);
      if (typeof raw !== 'string' || raw.length !== length || hidden.getText(0, length).text !== publicText) throw new Error('revision-source');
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
      if (!['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
        'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'].every(name => scripts.has(name))) return null;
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
      return { raw, paragraphs, characters, utils };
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
    const characterSignature = (model: NonNullable<ReturnType<typeof nativeModel>>, index: number): string | undefined => {
      const run = model.characters.find(item => item.pos <= index && index < item.pos + item.len);
      return run === undefined ? undefined : JSON.stringify(CHARACTER_KEYS.map(key => stable(propVal(run.prop, key))));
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
      if (end - start !== removed.length || revision.ranges.some(range => range.start < end && range.end > start)) {
        return { ok: false, errorCode: 'range-mismatch', stage: 'revision-overlap' };
      }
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
    // Avoid splitting a UTF-16 surrogate pair at either boundary.
    if (prefix > 0 && /[\uD800-\uDBFF]/u.test(normalizedBefore[prefix - 1]!)) prefix -= 1;
    if (suffix > 0 && /[\uDC00-\uDFFF]/u.test(normalizedBefore[normalizedBefore.length - suffix]!)) suffix -= 1;
    const boundaries = [0];
    for (let at = 0; at < rangeText.length;) {
      at += rangeText[at] === '\r' && rangeText[at + 1] === '\n' ? 2 : 1;
      boundaries.push(at);
    }
    const visibleAdjacent = (index: number) => revision === null || !revision.ranges.some(range =>
      range.start < resolved.start + boundaries[index + 1]! && range.end > resolved.start + boundaries[index]!);
    // Zero-width ranges are not supported consistently by this bridge.
    // Carry an available unchanged adjacent character for insertion/deletion.
    if (prefix + suffix === normalizedBefore.length || prefix + suffix === normalizedAfter.length) {
      if (prefix > 0 && normalizedBefore[prefix - 1] !== '\n' && visibleAdjacent(prefix - 1)) {
        prefix -= 1;
        if (prefix > 0 && /[\uDC00-\uDFFF]/u.test(normalizedBefore[prefix]!)) prefix -= 1;
      } else if (suffix > 0 && normalizedBefore[normalizedBefore.length - suffix] !== '\n' && visibleAdjacent(normalizedBefore.length - suffix)) {
        suffix -= 1;
        if (suffix > 0 && /[\uD800-\uDBFF]/u.test(normalizedBefore[normalizedBefore.length - suffix - 1]!)) suffix -= 1;
      }
    }
    const localStart = boundaries[prefix]!;
    const localEnd = boundaries[normalizedBefore.length - suffix]!;
    let replacement = normalizedAfter.slice(prefix, normalizedAfter.length - suffix);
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
    const inspectNativeBoundary = async (start: number, end: number, editStart: number, editEnd: number): Promise<BoundaryInspection | null> => {
      let model: ReturnType<typeof nativeModel>;
      try { model = nativeModel(); } catch { model = null; }
      if (model === null) return null;
      const native = model;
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
        const hiddenAt = (index: number) => {
          const run = native.characters.find(item => item.pos <= index && index < item.pos + item.len);
          return run === undefined || !!native.utils.isRevisionHiddenChp?.(run.prop);
        };
        // Visible neighbour on one side of a mark, or undefined at another mark.
        const neighbour = (from: number, step: 1 | -1): number | undefined => {
          for (let index = from + step; index >= start && index < end; index += step) {
            if (hiddenAt(index)) continue;
            return native.raw[index] === '\r' || native.raw[index] === '\n' ? undefined : index;
          }
          return undefined;
        };
        for (let index = editStart; index < editEnd; index += 1) {
          if (native.raw[index] !== '\r' || hiddenAt(index)) continue;
          const left = neighbour(index, -1);
          const right = neighbour(index, 1);
          // Removing an empty paragraph joins nothing; text joined across a
          // removed mark must share one character format.
          if (left !== undefined && right !== undefined &&
            characterSignature(native, left) !== characterSignature(native, right)) return { reason: 'character-format' };
        }
        return { signature: paragraphs.signature };
      });
    };
    let boundaryFormat: string | undefined;
    let nativeBoundary = false;
    let preVisible: string | undefined;
    let visibleStartPre: number | undefined;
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
        if (normalizeEol(preVisible.slice(visibleStartPre, visibleStartPre + beforeVisible.length)) !== beforeVisible) {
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
      if (afterVisible.length === 0 || mapping.text.slice(0, at) !== preVisible.slice(0, at) ||
        normalizeEol(mapping.text.slice(at, at + afterVisible.length)) !== afterVisible ||
        mapping.text.slice(at + afterVisible.length) !== preVisible.slice(at + beforeVisible.length)) return undefined;
      const nativeStart = mapping.positions[at];
      const nativeLast = mapping.positions[at + afterVisible.length - 1];
      if (nativeStart === undefined || nativeLast === undefined) return undefined;
      let model: ReturnType<typeof nativeModel>;
      try { model = nativeModel(); } catch { model = null; }
      if (model === null) return undefined;
      const paragraphs = nativeParagraphs(model, nativeStart, nativeLast + 1);
      if ('reason' in paragraphs || paragraphs.signature !== boundaryFormat) return undefined;
      return { start: nativeStart, end: nativeLast + 1 };
    };
    const editStart = resolved.start + localStart;
    const editEnd = resolved.start + localEnd;
    if (revision !== null && revision.ranges.some(range => range.start < editEnd && range.end > editStart)) {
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
    // Construct the assignment range last: no intervening Range() call may
    // retarget a bridge that exposes live mutable range proxies.
    const range = await maybeAwait(
      (rangeFn as (s: number, e: number) => unknown).call(activeDocument, editStart, editEnd),
    );
    if (!isObjectLike(range) || await maybeAwait(range.Text) !== beforePart ||
      (revision !== null && !revision.current())) {
      return { ok: false, errorCode: 'range-mismatch', stage: 'final-range' };
    }

    // One assignment only. Extra Delete/InsertAfter/Font/ParagraphFormat calls
    // were observed to leak last-paragraph indent and freeze WPS undo/redo.
    assigned = true;
    (range as { Text?: unknown }).Text = replacement;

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
    return {
      ok: true,
      textAfter: text,
      restoreRange: {
        start: resolved.start,
        end: resolved.end - beforePart.length + replacement.length,
      },
    };
  } catch {
    return { ok: false, errorCode: assigned ? 'verify-failed' : 'write-failed' };
  }
}
