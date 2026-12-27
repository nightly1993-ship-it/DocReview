/**
 * Build metadata injected by `vite.config.mjs` (`define`). Outside a Vite
 * build (unit tests) the constant is absent and a `test` placeholder is used.
 */

export interface DesktopBuildInfo {
  desktopVersion: string;
  /** Extension version recorded by the last `desktop:sync-mark`. */
  extensionBaseline: string | null;
  baselineMarkedAt: string | null;
  gitHead: string | null;
  builtAt: string;
  mode: 'check' | 'release' | 'dev' | 'test';
}

declare const __DOCREVIEW_DESKTOP_BUILD__: DesktopBuildInfo | undefined;
declare const __DOCREVIEW_DESKTOP_MODE__: DesktopBuildInfo['mode'] | undefined;

/**
 * The build mode alone. The ribbon (release shell) uses only this, so the shell carries no version or
 * build time and stays byte-identical between releases (WPS asks again whenever add-in files change).
 */
export const buildMode: DesktopBuildInfo['mode'] = typeof __DOCREVIEW_DESKTOP_MODE__ !== 'undefined' ? __DOCREVIEW_DESKTOP_MODE__ : 'test';

export const buildInfo: DesktopBuildInfo = typeof __DOCREVIEW_DESKTOP_BUILD__ !== 'undefined'
  ? __DOCREVIEW_DESKTOP_BUILD__
  : {
      desktopVersion: '0.0.0-test',
      extensionBaseline: null,
      baselineMarkedAt: null,
      gitHead: null,
      builtAt: '1970-01-01T00:00:00.000Z',
      mode: 'test',
    };

export function versionLabel(info: DesktopBuildInfo): string {
  const synced = info.extensionBaseline ? `，同步自网页版 ${info.extensionBaseline}` : '';
  const mode = info.mode === 'dev' ? '（调试版）' : '';
  return `桌面版 ${info.desktopVersion}${synced}${mode}`;
}
