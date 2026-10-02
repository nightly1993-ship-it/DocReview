/**
 * One-shot MAIN-world jump: select/scroll to original text.
 *
 * Injected into exactly one approved WPS frame. It never assigns Text, Font,
 * ParagraphFormat, HighlightColorIndex, or any other format field, and never
 * calls Save/Undo. Isolated-world offsets are only a hint: this function
 * re-locates originalText in ActiveDocument.Content.Text (same world as
 * Range) because WPS Range.Text often includes \r / \\u0007 and may not
 * share Isolated Content.Text offsets.
 */

export interface OneShotRevealArgs {
  rawStart: number;
  rawEnd: number;
  originalText: string;
}

export type OneShotRevealOutcome =
  | { ok: true }
  | {
      ok: false;
      errorCode:
        | 'range-mismatch'
        | 'no-wps-api'
        | 'api-unsupported'
        | 'inject-failed'
        | 'target-ambiguous';
      /** Which guard failed; a bounded stage marker for diagnostics. */
      stage?: 'content' | 'range';
      /** Bounded diagnostics for the range stage; numbers only. */
      contentLength?: number;
      rangeLength?: number;
      divergenceIndex?: number;
    };

export async function executeOneShotReveal(
  args: OneShotRevealArgs,
): Promise<OneShotRevealOutcome> {
  const api = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  if (api === null || typeof api !== 'object') {
    return { ok: false, errorCode: 'no-wps-api' };
  }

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

  const stripForCompare = (value: string): string =>
    value
      .replaceAll('\u0007', '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n+$/u, '');

  const textsAlign = (actual: string, expected: string): boolean =>
    stripForCompare(actual) === stripForCompare(expected);

  const needlesFor = (originalText: string): string[] => {
    const needles = [originalText];
    if (originalText.includes('\n')) {
      needles.push(originalText.replace(/\n/g, '\r'));
      needles.push(originalText.replace(/\n/g, '\r\n'));
    }
    if (originalText.includes('\r') && !originalText.includes('\n')) {
      needles.push(originalText.replace(/\r/g, '\n'));
      needles.push(originalText.replace(/\r/g, '\r\n'));
    }
    return needles.filter((needle, index) => needles.indexOf(needle) === index);
  };

  const findInContent = (
    content: string,
    originalText: string,
  ): { start: number; end: number } | undefined => {
    for (const needle of needlesFor(originalText)) {
      const start = content.indexOf(needle);
      if (start === -1) continue;
      return { start, end: start + needle.length };
    }
    return undefined;
  };

  // Insertion tolerance: the two coordinate spaces may differ by a few extra
  // characters inside the span itself (observed +7 on the real document).
  // Match the needle as two ordered halves with a bounded gap, then verify
  // the whole span allowing only those extra characters.
  const alignsWithInsertions = (
    actual: string,
    expected: string,
    maxExtra: number,
  ): boolean => {
    let i = 0;
    let j = 0;
    let extra = 0;
    while (j < expected.length) {
      if (i < actual.length && actual[i] === expected[j]) {
        i += 1;
        j += 1;
        continue;
      }
      if (extra < maxExtra && i < actual.length) {
        extra += 1;
        i += 1;
        continue;
      }
      return false;
    }
    extra += actual.length - i;
    return extra <= maxExtra;
  };

  const findSplitSpan = (
    content: string,
    originalText: string,
    gap: number,
  ): { start: number; end: number } | undefined => {
    const attempts = Math.min(originalText.length - 1, 64);
    for (let split = 2; split <= attempts; split += 1) {
      const left = originalText.slice(0, split);
      const right = originalText.slice(split);
      if (right.length < 2) break;
      const leftAt = content.indexOf(left);
      if (leftAt === -1) continue;
      const searchFrom = leftAt + left.length;
      const searchTo = searchFrom + gap;
      const rightAt = content.indexOf(right, searchFrom);
      if (rightAt === -1 || rightAt > searchTo) continue;
      return { start: leftAt, end: rightAt + right.length };
    }
    return undefined;
  };

  // EOL-divergence fallback: search an EOL-normalized copy of Content.Text
  // and map the hit back to raw offsets, so a bridge read and a direct read
  // that disagree on \r vs \r\n still land on the same span.
  const findNormalized = (
    content: string,
    originalText: string,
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
    const foldBreaks = (value: string): string =>
      Array.from(value)
        .map((char) => {
          const code = char.charCodeAt(0);
          return code === 13 || code === 10 || code === 11 || code === 12
            ? '\n'
            : char;
        })
        .join('');
    const needle = foldBreaks(originalText);
    const at = normalized.indexOf(needle);
    if (at === -1) return undefined;
    const start = rawIndexAt[at];
    if (start === undefined) return undefined;
    const end =
      at + needle.length < rawIndexAt.length
        ? (rawIndexAt[at + needle.length] ?? content.length)
        : content.length;
    return { start, end };
  };

  const callIfFunction = async (
    holder: unknown,
    methodName: string,
    argsList: readonly unknown[],
  ): Promise<boolean> => {
    if (!isObjectLike(holder)) return false;
    const method = holder[methodName];
    if (typeof method !== 'function') return false;
    try {
      await maybeAwait(
        (method as (...values: unknown[]) => unknown).apply(
          holder,
          argsList as unknown[],
        ),
      );
      return true;
    } catch {
      return false;
    }
  };

  try {
    const application = await maybeAwait(
      (api as { Application?: unknown }).Application,
    );
    if (!isObjectLike(application)) {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const activeDocument = await maybeAwait(application.ActiveDocument);
    if (!isObjectLike(activeDocument)) {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const rangeFn = activeDocument.Range;
    if (typeof rangeFn !== 'function') {
      return { ok: false, errorCode: 'api-unsupported' };
    }

    let start = args.rawStart;
    let end = args.rawEnd;
    const contentHolder = await maybeAwait(activeDocument.Content);
    const contentText = isObjectLike(contentHolder)
      ? await maybeAwait(contentHolder.Text)
      : undefined;
    if (typeof contentText === 'string') {
      const hinted = contentText.slice(args.rawStart, args.rawEnd);
      // Trust the hinted offsets only when they align AND the strings have
      // equal length: equal-after-normalization but unequal length means the
      // two reads disagree on EOL encoding, so the offsets cannot be shared.
      if (
        !textsAlign(hinted, args.originalText) ||
        hinted.length !== args.originalText.length
      ) {
        const found =
          findInContent(contentText, args.originalText) ??
          findNormalized(contentText, args.originalText);
        if (found === undefined) {
          return { ok: false, errorCode: 'range-mismatch', stage: 'content' };
        }
        start = found.start;
        end = found.end;
      }
    }

    // Range() offsets on this OA build do not share the Content.Text string
    // coordinate space, and simple delta candidates did not close the gap on
    // the real document. Work purely in Range coordinates instead: read the
    // whole document text THROUGH Range itself, locate the needle in that
    // string, then verify the final Range before selecting. Every candidate
    // is verified by Range.Text; an unverified offset is never selected.
    const readRangeText = async (
      rangeStart: number,
      rangeEnd: number,
    ): Promise<string | undefined> => {
      if (rangeStart < 0 || rangeEnd <= rangeStart) return undefined;
      try {
        const candidate = await maybeAwait(
          (rangeFn as (rangeStart: number, rangeEnd: number) => unknown).call(
            activeDocument,
            rangeStart,
            rangeEnd,
          ),
        );
        if (!isObjectLike(candidate)) return undefined;
        const candidateText = await maybeAwait(candidate.Text);
        return typeof candidateText === 'string' ? candidateText : undefined;
      } catch {
        // One unsupported candidate must not abort the remaining calibration.
        return undefined;
      }
    };

    const alignsAt = async (
      rangeStart: number,
      rangeEnd: number,
    ): Promise<boolean> => {
      if (rangeStart < 0 || rangeEnd <= rangeStart) return false;
      const text = await readRangeText(rangeStart, rangeEnd);
      return text !== undefined && textsAlign(text, args.originalText);
    };

    let verifiedRange: unknown;
    let verifiedStart = start;
    let verifiedEnd = end;
    let verifiedTolerant = false;
    let rangeFullLength: number | undefined;
    let divergenceIndex: number | undefined;
    if (await alignsAt(start, end)) {
      verifiedRange = await maybeAwait(
        (rangeFn as (rangeStart: number, rangeEnd: number) => unknown).call(
          activeDocument,
          start,
          end,
        ),
      );
    } else {
      const baseLength =
        typeof contentText === 'string' ? contentText.length : 4096;
      let rangeFull = await readRangeText(0, baseLength + 4096);
      if (rangeFull === undefined || rangeFull.length === 0) {
        rangeFull = await readRangeText(0, (baseLength + 4096) * 2);
      } else if (rangeFull.length >= baseLength + 4096) {
        // Possibly truncated before the document end; widen once.
        const wider = await readRangeText(0, (baseLength + 4096) * 2);
        if (wider !== undefined && wider.length > rangeFull.length) {
          rangeFull = wider;
        }
      }
      if (rangeFull !== undefined) {
        rangeFullLength = rangeFull.length;
        // rangeFull and Range(a, b) themselves disagree on coordinates on
        // this build (full reads and sub reads drift by a few characters),
        // so treat any located anchor as approximate: sweep a bounded window
        // around it and accept only a span whose Range.Text verifies.
        const found =
          findInContent(rangeFull, args.originalText) ??
          findNormalized(rangeFull, args.originalText);
        const split =
          found === undefined
            ? findSplitSpan(rangeFull, args.originalText, 16)
            : undefined;
        const anchor = found?.start ?? split?.start;
        const spanLength = found
          ? found.end - found.start
          : split
            ? split.end - split.start
            : 0;
        let located = false;
        if (anchor !== undefined && spanLength > 0) {
          const needleLength = args.originalText.length;
          // Use an exact observed substring to calibrate larger post-edit
          // coordinate shifts. Do not infer a shift from document lengths.
          if (found !== undefined) {
            let probeStart = anchor;
            const visited = new Set<number>();
            for (let attempt = 0; attempt < 4 && !located; attempt += 1) {
              if (visited.has(probeStart)) break;
              visited.add(probeStart);
              const observed = await readRangeText(probeStart, probeStart + needleLength);
              if (observed !== undefined && textsAlign(observed, args.originalText)) {
                verifiedStart = probeStart;
                verifiedEnd = probeStart + needleLength;
                located = true;
                break;
              }
              if (observed === undefined || observed.length < 4 || observed.length !== needleLength) break;
              const observedAt = rangeFull.indexOf(observed);
              if (observedAt < 0 || rangeFull.indexOf(observed, observedAt + 1) !== -1) break;
              const next = probeStart + anchor - observedAt;
              if (next < 0 || Math.abs(next - anchor) > 4096 || next === probeStart) break;
              probeStart = next;
            }
          }
          for (let step = 0; step <= 24 && !located; step += 1) {
            for (const direction of step === 0 ? [0] : [step, -step]) {
              const candidateStart = anchor - direction;
              const candidateEnd =
                candidateStart +
                (found !== undefined ? needleLength : spanLength);
              if (candidateStart < 0) continue;
              const text = await readRangeText(candidateStart, candidateEnd);
              if (text === undefined) continue;
              if (textsAlign(text, args.originalText)) {
                verifiedStart = candidateStart;
                verifiedEnd = candidateEnd;
                verifiedTolerant = false;
                located = true;
                break;
              }
              if (alignsWithInsertions(text, args.originalText, 16)) {
                verifiedStart = candidateStart;
                verifiedEnd = candidateEnd;
                verifiedTolerant = true;
                located = true;
                break;
              }
            }
          }
          if (located) {
            verifiedRange = await maybeAwait(
              (rangeFn as (rangeStart: number, rangeEnd: number) => unknown).call(
                activeDocument,
                verifiedStart,
                verifiedEnd,
              ),
            );
          }
        }
        if (
          verifiedRange === undefined &&
          typeof contentText === 'string' &&
          contentText.length > 0 &&
          rangeFull.length > 0
        ) {
          // Report exactly where the two views first disagree.
          const limit = Math.min(contentText.length, rangeFull.length);
          let index = 0;
          while (index < limit && contentText[index] === rangeFull[index]) {
            index += 1;
          }
          divergenceIndex = index;
        }
      }
    }
    const finalText = await readRangeText(verifiedStart, verifiedEnd);
    const finalAligned =
      finalText !== undefined &&
      (verifiedTolerant
        ? alignsWithInsertions(finalText, args.originalText, 16)
        : textsAlign(finalText, args.originalText));
    if (
      verifiedRange === undefined ||
      !isObjectLike(verifiedRange) ||
      !finalAligned
    ) {
      return {
        ok: false,
        errorCode: 'range-mismatch',
        stage: 'range',
        ...(typeof contentText === 'string'
          ? { contentLength: contentText.length }
          : {}),
        ...(rangeFullLength !== undefined ? { rangeLength: rangeFullLength } : {}),
        ...(divergenceIndex === undefined ? {} : { divergenceIndex }),
      };
    }
    const range = verifiedRange;

    // Every channel discovery is independently guarded: one throwing
    // accessor (for example ActiveWindow on some bridge builds) must never
    // abort the remaining channels.
    const guarded = async <T>(access: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await access();
      } catch {
        return undefined;
      }
    };

    // 1. A fresh range at the verified coordinates, then Select.
    const freshRange = await guarded(() =>
      maybeAwait(
        (rangeFn as (rangeStart: number, rangeEnd: number) => unknown).call(
          activeDocument,
          verifiedStart,
          verifiedEnd,
        ),
      ),
    );
    if (isObjectLike(freshRange) && (await callIfFunction(freshRange, 'Select', []))) {
      return { ok: true };
    }
    if (isObjectLike(range) && (await callIfFunction(range, 'Select', []))) {
      return { ok: true };
    }

    // 2. Range.SetRange (documented on this bridge) repositions the range;
    //    some editors also scroll to it once selected.
    const setRangeHolder = isObjectLike(freshRange) ? freshRange : range;
    if (isObjectLike(setRangeHolder)) {
      if (
        await callIfFunction(setRangeHolder, 'SetRange', [
          verifiedStart,
          verifiedEnd,
        ])
      ) {
        if (await callIfFunction(setRangeHolder, 'Select', [])) {
          return { ok: true };
        }
      }
    }

    // 3. Selection through whichever parent exposes it.
    let selection: unknown;
    selection = await guarded(() => maybeAwait(application.Selection));
    if (!isObjectLike(selection)) {
      const activeWindow = await guarded(() => maybeAwait(application.ActiveWindow));
      if (isObjectLike(activeWindow)) {
        selection = await guarded(() => maybeAwait(activeWindow.Selection));
      }
    }
    if (!isObjectLike(selection)) {
      const documentWindow = await guarded(() =>
        maybeAwait(activeDocument.ActiveWindow),
      );
      if (isObjectLike(documentWindow)) {
        selection = await guarded(() => maybeAwait(documentWindow.Selection));
      }
    }
    if (isObjectLike(selection)) {
      if (
        await callIfFunction(selection, 'SetRange', [verifiedStart, verifiedEnd])
      ) {
        return { ok: true };
      }
      if (
        await callIfFunction(selection, 'SetRange', [
          { Start: verifiedStart, End: verifiedEnd },
        ])
      ) {
        return { ok: true };
      }
      const selectionRange = await guarded(() =>
        maybeAwait((selection as Record<string, unknown>).Range),
      );
      if (isObjectLike(selectionRange)) {
        if (
          await callIfFunction(selectionRange, 'SetRange', [
            verifiedStart,
            verifiedEnd,
          ])
        ) {
          return { ok: true };
        }
        if (
          await callIfFunction(selectionRange, 'SetRange', [
            { Start: verifiedStart, End: verifiedEnd },
          ])
        ) {
          return { ok: true };
        }
        if (await callIfFunction(selectionRange, 'Select', [])) {
          return { ok: true };
        }
      }
    }

    return { ok: false, errorCode: 'api-unsupported' };
  } catch {
    return { ok: false, errorCode: 'api-unsupported' };
  }
}
