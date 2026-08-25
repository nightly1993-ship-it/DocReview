/**
 * M4 one-shot MAIN-world WPS write executor.
 *
 * This function is injected by `chrome.scripting.executeScript` into exactly
 * one approved WPS frame with `world: 'MAIN'`. The browser serializes the
 * function source, so it must be fully self-contained: it may not reference
 * any imported binding or outer-scope helper.
 *
 * It performs only a guarded Range.Text replace on the active document:
 * - `write` phase: only when `Range(start,end).Text === originalText`; then it
 *   sets `Range.Text = suggestedText`.
 * - `restore` phase: only when `Range(start,end).Text === suggestedText`; then
 *   it sets `Range.Text = originalText`.
 * After any change it re-reads the full `Content.Text` and returns it.
 *
 * It never calls Undo, Save, submit, or arbitrary WPS methods, and never
 * forwards a command name. On any failed precondition it returns
 * `range-mismatch` without touching the document.
 */

export interface OneShotWriteArgs {
  phase: 'write' | 'restore';
  rawStart: number;
  rawEnd: number;
  originalText: string;
  suggestedText: string;
}

export type OneShotWriteOutcome =
  | { ok: true; textAfter: string }
  | {
      ok: false;
      errorCode:
        | 'range-mismatch'
        | 'no-wps-api'
        | 'write-failed'
        | 'verify-failed'
        | 'inject-failed'
        | 'target-ambiguous';
    };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotWrite(
  args: OneShotWriteArgs,
): Promise<OneShotWriteOutcome> {
  const api = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  if (api === null || typeof api !== 'object') {
    return { ok: false, errorCode: 'no-wps-api' };
  }

  // Local helper, fully inline (no closure over module scope).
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

    // A restore targets the span the suggested text now occupies: after writing
    // suggestedText at [rawStart, rawEnd), that text lives at
    // [rawStart, rawStart + suggestedText.length). Using the original rawEnd
    // would read the wrong span whenever the replacement changes length.
    const rangeStart = args.rawStart;
    const rangeEnd =
      args.phase === 'restore'
        ? args.rawStart + args.suggestedText.length
        : args.rawEnd;
    const range = await maybeAwait(
      (activeDocument as { Range?: (s: number, e: number) => unknown }).Range?.(
        rangeStart,
        rangeEnd,
      ),
    );
    if (range === null || typeof range !== 'object') {
      return { ok: false, errorCode: 'write-failed' };
    }
    const rangeText = await maybeAwait((range as { Text?: unknown }).Text);
    if (typeof rangeText !== 'string') {
      return { ok: false, errorCode: 'write-failed' };
    }

    const normalizeEol = (value: string): string =>
      value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const expectedBefore =
      args.phase === 'write' ? args.originalText : args.suggestedText;
    if (normalizeEol(rangeText) !== normalizeEol(expectedBefore)) {
      return { ok: false, errorCode: 'range-mismatch' };
    }

    const writeText =
      args.phase === 'write' ? args.suggestedText : args.originalText;
    // One assignment only. Extra Delete/InsertAfter/Font/ParagraphFormat calls
    // were observed to leak last-paragraph indent and freeze WPS undo/redo.
    (range as { Text?: unknown }).Text = writeText;
    assigned = true;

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
    return { ok: true, textAfter: text };
  } catch {
    return { ok: false, errorCode: assigned ? 'verify-failed' : 'write-failed' };
  }
}
