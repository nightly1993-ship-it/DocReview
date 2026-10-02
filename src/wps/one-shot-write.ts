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
        | 'target-ambiguous';
      stage?: WriteMismatchStage;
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
    const readRevisionSnapshot = (publicText: string) => {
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
      if (ranges.length === 0) return null;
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
    let revisionContext: { start: number; end: number } | undefined;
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
      // Revision-aware mapping does not open the cross-paragraph write gate.
      if (/[\r\n]/u.test(removed + inserted)) return { ok: false, errorCode: 'boundary-unsupported' };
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
    const inspectBoundary = async (start: number, end: number): Promise<string | undefined> => {
      const inspect = async (): Promise<string | undefined> => {
        if (await maybeAwait((activeDocument as { TrackRevisions?: unknown }).TrackRevisions) !== false) return undefined;
        const shapes = await maybeAwait((activeDocument as { Shapes?: unknown }).Shapes);
        if (!isObjectLike(shapes) || await maybeAwait(shapes.Count) !== 0) return undefined;
        const target = await maybeAwait((rangeFn as (s: number, e: number) => unknown).call(activeDocument, start, end));
        if (!isObjectLike(target)) return undefined;
        if (typeof target.Information !== 'function') return undefined;
        const inTable = await maybeAwait((target.Information as (args: { Type: number }) => unknown).call(target, { Type: 12 }));
        if (inTable !== false && inTable !== 0) return undefined;
        const observedText = await maybeAwait(target.Text);
        const paragraphs = await maybeAwait(target.Paragraphs);
        if (typeof observedText !== 'string' || !isObjectLike(paragraphs) ||
          await maybeAwait(paragraphs.Count) !== normalizeEol(observedText).split('\n').length) return undefined;
        for (const key of ['Tables', 'Fields', 'Revisions', 'InlineShapes', 'ContentControls', 'Hyperlinks', 'Bookmarks']) {
          const collection = await maybeAwait(target[key]);
          if (!isObjectLike(collection) || await maybeAwait(collection.Count) !== 0) return undefined;
        }
        const list = await maybeAwait(target.ListFormat);
        if (!isObjectLike(list) || await maybeAwait(list.ListType) !== 0) return undefined;
        const result: (string | number | boolean)[] = [];
        const style = await maybeAwait(target.Style);
        const styleName = typeof style === 'string' ? style : isObjectLike(style) ? await maybeAwait(style.NameLocal) : undefined;
        if (typeof styleName !== 'string' || styleName.length === 0 || styleName.length > 128) return undefined;
        result.push(styleName);
        for (const [key, properties] of [
          ['Font', ['Name', 'NameFarEast', 'Size', 'Bold', 'Italic', 'Underline', 'Color', 'StrikeThrough', 'Superscript', 'Subscript', 'Spacing', 'Scaling']],
          ['ParagraphFormat', ['Alignment', 'FirstLineIndent', 'LeftIndent', 'RightIndent', 'SpaceBefore', 'SpaceAfter', 'SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter', 'LineSpacingRule', 'LineSpacing', 'KeepWithNext', 'KeepTogether', 'PageBreakBefore', 'WidowControl', 'OutlineLevel']],
        ] as const) {
          const format = await maybeAwait(target[key]);
          if (!isObjectLike(format)) return undefined;
          for (const property of properties) {
            const value = await maybeAwait(format[property]);
            if (property === 'Name' || property === 'NameFarEast') {
              if (typeof value !== 'string' || value.length === 0 || value.length > 128) return undefined;
            } else if (['Bold', 'Italic', 'StrikeThrough', 'Superscript', 'Subscript', 'SpaceBeforeAuto',
              'SpaceAfterAuto', 'KeepWithNext', 'KeepTogether', 'PageBreakBefore', 'WidowControl'].includes(property)) {
              if (typeof value !== 'boolean' && value !== 0 && value !== 1 && value !== -1) return undefined;
            } else if (typeof value !== 'number' || !Number.isFinite(value) ||
              // Mixed-value sentinels are not uniform. Automatic color is a
              // valid enum (wdColorAutomatic), unlike an unknown negative value.
              value === 9999999 ||
              (property === 'Color' ? value !== -16777216 && (value < 0 || value > 0xffffff)
                : value < -10000 || value > 10000) ||
              ((property === 'Size' || property === 'Scaling') && value <= 0)) return undefined;
            result.push(value as string | number | boolean);
          }
        }
        return JSON.stringify(result);
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // Read-only work may outlive this timer; it can never perform a write.
        return await Promise.race([inspect().catch(() => undefined), new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), 2500);
        })]);
      } finally { if (timer !== undefined) clearTimeout(timer); }
    };
    let boundaryFormat: string | undefined;
    if (changesBoundary) {
      if (![normalizedBefore, normalizedAfter].every((value) => value.length <= 2048 &&
        value.split('\n').length <= 4 && value.trim().length > 0 && !value.startsWith('\n') && !value.endsWith('\n') &&
        !Array.from(value).some((char) => char.charCodeAt(0) < 32 && char !== '\n'))) {
        return { ok: false, errorCode: 'boundary-unsupported' };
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
        return { ok: false, errorCode: 'boundary-unsupported' };
      }
      boundaryFormat = await inspectBoundary(resolved.start, resolved.end);
      if (boundaryFormat === undefined) return { ok: false, errorCode: 'boundary-unsupported' };
      replacement = replacement.replaceAll('\n', separator);
    }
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
    if (changesBoundary) {
      const afterEnd = resolved.end - beforePart.length + replacement.length;
      if (normalizeEol(await readRangeText(resolved.start, afterEnd) ?? '') !== normalizedAfter ||
        await inspectBoundary(resolved.start, afterEnd) !== boundaryFormat) {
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
