import type { WpsReadAttempt } from './wps-read';

interface RevisionReadEnvironment {
  WPSOpenApi?: unknown;
  APP?: unknown;
  performance?: Pick<Performance, 'getEntriesByType'>;
}

interface RevisionHost {
  data: { doc: {
    getMainTextLength(): number;
    getDataLogic(name: 'final'): {
      collectChpxs(start: number, length: number): Array<{
        pos: number; len: number; prop: object;
      }>;
      specHidden: {
        getText(start: number, length: number): { text: string };
        prime: { getText(start: number, length: number): string };
        hiddens: { forEachHintInRange(start: number, end: number, visit: (hint: { pos: number; end: number }) => void): void };
      };
    };
    viewSettings: { utils: { isRevisionHiddenChp(prop: object): unknown } };
  } };
}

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

/**
 * This deployment fills specHidden while glyph pages are laid out. Content.Text
 * can therefore include deleted revisions on pages not yet laid out. Keep its
 * existing hidden ranges and supplement them from the complete character runs
 * using the host's own revision visibility predicate. No host state is changed.
 * null means an unverified deployment: retain the existing public API path.
 */
export function readRevisionStableText(
  api: unknown,
  publicText: string,
  maxLength: number,
  environment: RevisionReadEnvironment = globalThis,
): WpsReadAttempt | null {
  if (environment.WPSOpenApi !== api || environment.APP == null) return null;
  try {
    const scripts = new Set(environment.performance?.getEntriesByType('resource').map(entry =>
      new URL(entry.name).pathname.split('/').pop(),
    ));
    if (!matchesVerifiedBuild(scripts)) return null;
    const app = environment.APP as RevisionHost;
    const doc = app.data.doc;
    const length = doc.getMainTextLength();
    if (!Number.isSafeInteger(length) || length < 0 || length > maxLength) {
      return { ok: false, errorCode: 'text-too-large' };
    }
    const logic = doc.getDataLogic('final');
    const hidden = logic.specHidden;
    const raw = hidden.prime.getText(0, length);
    if (typeof raw !== 'string' || raw.length !== length || hidden.getText(0, length).text !== publicText) {
      return { ok: false, errorCode: 'unknown' };
    }
    const runs = logic.collectChpxs(0, length);
    if (!Array.isArray(runs) || runs.length > 50_000) return { ok: false, errorCode: 'unknown' };
    const ranges: { start: number; end: number }[] = [];
    let cursor = 0;
    for (const run of runs) {
      if (!Number.isSafeInteger(run.pos) || !Number.isSafeInteger(run.len) || run.pos !== cursor || run.len <= 0 || !Number.isSafeInteger(run.pos + run.len) || !run.prop) {
        return { ok: false, errorCode: 'unknown' };
      }
      const end = Math.min(length, run.pos + run.len);
      if (end <= cursor) return { ok: false, errorCode: 'unknown' };
      const invisible = doc.viewSettings.utils.isRevisionHiddenChp(run.prop);
      // WPS returns the revision object (or null) through JS &&, not a boolean.
      if (invisible) ranges.push({ start: cursor, end });
      cursor = end;
    }
    if (cursor !== length) return { ok: false, errorCode: 'unknown' };
    if (ranges.length === 0) return { ok: true, text: publicText };
    hidden.hiddens.forEachHintInRange(0, length, hint => {
      if (ranges.length >= 100_000 || !Number.isSafeInteger(hint.pos) || !Number.isSafeInteger(hint.end)
        || hint.pos < 0 || hint.end <= hint.pos || hint.end > length) throw new Error('invalid-hidden-range');
      ranges.push({ start: hint.pos, end: hint.end });
    });
    ranges.sort((a, b) => a.start - b.start || a.end - b.end);
    const pieces: string[] = [];
    cursor = 0;
    for (const range of ranges) {
      if (range.start > cursor) pieces.push(raw.slice(cursor, range.start));
      cursor = Math.max(cursor, range.end);
    }
    pieces.push(raw.slice(cursor));
    if (app.data.doc !== doc || environment.APP !== app || environment.WPSOpenApi !== api
      || doc.getMainTextLength() !== length || hidden.prime.getText(0, length) !== raw
      || hidden.getText(0, length).text !== publicText) return { ok: false, errorCode: 'unknown' };
    return { ok: true, text: pieces.join('') };
  } catch {
    // A recognized host with incomplete metadata cannot authorize a text guess.
    return { ok: false, errorCode: 'unknown' };
  }
}
