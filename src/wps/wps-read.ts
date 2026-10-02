/**
 * Guarded read of the single, fixed WPS read path:
 *
 *   WPSOpenApi.Application.ActiveDocument.Content.Text
 *
 * The public source uses this exact literal property chain; the function never
 * accepts a command name, never forwards arbitrary WPS methods, and never
 * calls Range, assignment, Undo, save, submit, or formatting APIs. Every step
 * is awaited (WPS returns thenables for property access) and any thrown error
 * fails closed to `unknown`.
 *
 * On the verified deployment, a read-only native revision check stabilizes
 * layout-dependent hidden text. Other hosts retain the public property path.
 */

import { readRevisionStableText } from './revision-stable-read';

import {
  MAX_TEXT_LENGTH,
  type WpsReadErrorCode,
} from './read-protocol';

export type WpsReadAttempt =
  | { ok: true; text: string }
  | { ok: false; errorCode: WpsReadErrorCode };

async function maybeAwait<T>(value: T): Promise<T> {
  const maybeThenable = value as PromiseLike<T> | null | undefined;
  if (maybeThenable != null && typeof maybeThenable.then === 'function') {
    return await maybeThenable;
  }
  return value;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/**
 * Reads the active document text through the fixed path. `api` is the raw
 * value of `window.WPSOpenApi` in the MAIN world (treated as untrusted).
 */
export async function readActiveDocumentText(
  api: unknown,
  maxTextLength: number = MAX_TEXT_LENGTH,
): Promise<WpsReadAttempt> {
  try {
    if (!isObject(api)) return { ok: false, errorCode: 'no-wps-api' };
    const application = await maybeAwait(
      (api as { Application?: unknown }).Application,
    );
    if (!isObject(application)) {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    const activeDocument = await maybeAwait(
      (application as { ActiveDocument?: unknown }).ActiveDocument,
    );
    if (!isObject(activeDocument)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    const content = await maybeAwait(
      (activeDocument as { Content?: unknown }).Content,
    );
    if (!isObject(content)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    const text = await maybeAwait((content as { Text?: unknown }).Text);
    if (typeof text !== 'string') {
      return { ok: false, errorCode: 'not-string' };
    }
    if (text.length > maxTextLength) {
      return { ok: false, errorCode: 'text-too-large' };
    }
    return readRevisionStableText(api, text, maxTextLength) ?? { ok: true, text };
  } catch {
    return { ok: false, errorCode: 'unknown' };
  }
}
