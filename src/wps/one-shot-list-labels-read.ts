/**
 * Read-only probe: Paragraphs.Item(i).Range.ListFormat.ListString.
 * Official docs list this path; this OA bridge is unverified. Fail closed.
 * Never reads paragraph Text, never assigns, never saves.
 */

export const LIST_LABEL_SCAN_CAP = 80;
export const LIST_LABEL_SAMPLE_CAP = 8;
export const LIST_LABEL_MAX_CHARS = 16;

export type ListLabelsReadErrorCode =
  | 'no-wps-api'
  | 'api-unsupported'
  | 'target-ambiguous'
  | 'inject-failed'
  | 'unknown';

export type OneShotListLabelsReadOutcome =
  | {
      ok: true;
      scanned: number;
      labeled: number;
      samples: readonly string[];
    }
  | { ok: false; errorCode: 'no-wps-api' | 'api-unsupported' | 'unknown' };

export type ListLabelsReadOutcome =
  | {
      ok: true;
      scanned: number;
      labeled: number;
      samples: readonly string[];
    }
  | { ok: false; errorCode: ListLabelsReadErrorCode };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotListLabelsRead(): Promise<OneShotListLabelsReadOutcome> {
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
  const sanitizeLabel = (raw: string): string | null => {
    const trimmed = raw.replace(/[\t ]+$/u, '').trim();
    if (trimmed.length === 0 || trimmed.length > 16) return null;
    if (/[\r\n]/u.test(trimmed)) return null;
    return trimmed;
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
    const paragraphs = await maybeAwait(activeDocument.Paragraphs);
    if (!isObject(paragraphs) || typeof paragraphs.Item !== 'function') {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    const rawCount = await maybeAwait(paragraphs.Count);
    if (typeof rawCount !== 'number' || !Number.isFinite(rawCount) || rawCount < 1) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    const limit = Math.min(Math.floor(rawCount), 80);
    const samples: string[] = [];
    let scanned = 0;
    let labeled = 0;
    let readable = 0;
    const item = paragraphs.Item as (index: number) => unknown;
    for (let index = 1; index <= limit; index += 1) {
      try {
        const paragraph = await maybeAwait(item.call(paragraphs, index));
        if (!isObject(paragraph)) continue;
        scanned += 1;
        const range = await maybeAwait(paragraph.Range);
        if (!isObject(range)) continue;
        const listFormat = await maybeAwait(range.ListFormat);
        if (!isObject(listFormat)) continue;
        const listString = await maybeAwait(listFormat.ListString);
        if (typeof listString !== 'string') continue;
        readable += 1;
        const label = sanitizeLabel(listString);
        if (label === null) continue;
        labeled += 1;
        if (samples.length < 8) samples.push(label);
      } catch {
        continue;
      }
    }
    if (readable === 0) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    return { ok: true, scanned, labeled, samples };
  } catch {
    return { ok: false, errorCode: 'unknown' };
  }
}
