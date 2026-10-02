/**
 * Minimal M7 one-shot MAIN-world PageSetup reader.
 *
 * The function is serialized into one already-approved WPS frame, so every
 * helper stays inside it. It only follows the fixed PageSetup paths below and
 * reads six numeric properties; it never reads document text or formatting
 * and never assigns, saves, or forwards a command.
 */

import type { LiveLayoutReadResult } from './one-shot-live-layout-read';
import type { LayoutValues } from '../layout/values';

export type OneShotLayoutReadOutcome =
  | { ok: true; values: LayoutValues; live?: LiveLayoutReadResult }
  | { ok: false; errorCode: 'no-wps-api' | 'api-unsupported' | 'unknown' };

/** Layout read error codes the Background may surface (extends one-shot set). */
export type LayoutReadErrorCode =
  | 'no-wps-api'
  | 'api-unsupported'
  | 'target-ambiguous'
  | 'inject-failed'
  | 'unknown';

export type LayoutReadOutcome =
  | { ok: true; values: LayoutValues; live?: LiveLayoutReadResult }
  | { ok: false; errorCode: LayoutReadErrorCode };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotLayoutRead(): Promise<OneShotLayoutReadOutcome> {
  const api = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  if (api === null || typeof api !== 'object') {
    return { ok: false, errorCode: 'no-wps-api' };
  }

  const maybeAwait = async (value: unknown): Promise<unknown> => {
    if (
      value !== null &&
      (typeof value === 'object' || typeof value === 'function') &&
      typeof (value as { then?: unknown }).then === 'function'
    ) {
      return await (value as PromiseLike<unknown>);
    }
    return value;
  };
  const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const unwrapNumber = async (value: unknown, depth = 0): Promise<number | undefined> => {
    const resolved = await maybeAwait(value);
    if (typeof resolved === 'number') {
      return Number.isFinite(resolved) ? resolved : undefined;
    }
    if (typeof resolved === 'string') {
      const trimmed = resolved.trim();
      if (trimmed.length === 0 || trimmed.length > 32) return undefined;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    if (depth >= 2 || !isObject(resolved)) return undefined;
    if (Object.hasOwn(resolved, 'Value')) {
      return await unwrapNumber(resolved.Value, depth + 1);
    }
    if (Object.hasOwn(resolved, 'value')) {
      return await unwrapNumber(resolved.value, depth + 1);
    }
    return undefined;
  };
  const readNumber = async (
    owner: Record<string, unknown>,
    read: () => unknown,
  ): Promise<number | undefined> => {
    try {
      const value = read();
      const candidate =
        typeof value === 'function'
          ? (value as () => unknown).call(owner)
          : value;
      return await unwrapNumber(candidate);
    } catch {
      return undefined;
    }
  };

  try {
    const application = await maybeAwait(
      (api as { Application?: unknown }).Application,
    );
    if (!isObject(application)) {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const activeDocument = await maybeAwait(application.ActiveDocument);
    if (!isObject(activeDocument)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }

    let pageSetup: unknown = null;
    try {
      const sections = await maybeAwait(activeDocument.Sections);
      if (isObject(sections) && typeof sections.Item === 'function') {
        const first = await maybeAwait(
          (sections.Item as (index: number) => unknown).call(sections, 1),
        );
        if (isObject(first)) pageSetup = await maybeAwait(first.PageSetup);
      }
    } catch {
      pageSetup = null;
    }
    if (!isObject(pageSetup)) {
      try {
        pageSetup = await maybeAwait(activeDocument.PageSetup);
      } catch {
        pageSetup = null;
      }
    }
    if (!isObject(pageSetup)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }

    const values: LayoutValues = {};
    const pageWidth = await readNumber(pageSetup, () => pageSetup.PageWidth);
    if (pageWidth !== undefined) values.pageWidth = pageWidth;
    const pageHeight = await readNumber(pageSetup, () => pageSetup.PageHeight);
    if (pageHeight !== undefined) values.pageHeight = pageHeight;
    const topMargin = await readNumber(pageSetup, () => pageSetup.TopMargin);
    if (topMargin !== undefined) values.topMargin = topMargin;
    const bottomMargin = await readNumber(pageSetup, () => pageSetup.BottomMargin);
    if (bottomMargin !== undefined) values.bottomMargin = bottomMargin;
    const leftMargin = await readNumber(pageSetup, () => pageSetup.LeftMargin);
    if (leftMargin !== undefined) values.leftMargin = leftMargin;
    const rightMargin = await readNumber(pageSetup, () => pageSetup.RightMargin);
    if (rightMargin !== undefined) values.rightMargin = rightMargin;
    return { ok: true, values };
  } catch {
    return { ok: false, errorCode: 'unknown' };
  }
}
