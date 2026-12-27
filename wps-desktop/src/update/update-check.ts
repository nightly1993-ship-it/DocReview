/**
 * Detects a newer release of the task pane itself.
 *
 * WPS keeps a task pane page alive when it is hidden and shown again, so a
 * `desktop:release` is not picked up by reopening the pane. The pane compares
 * its embedded build info with the `build-info.js` currently installed next to
 * it and offers a reload. Ribbon handlers (`src/addin/`) and `ribbon.xml`
 * still need a full WPS restart.
 */

import type { DesktopBuildInfo } from '../build-info';

export type UpdateCheck =
  | { status: 'current' }
  | { status: 'available'; latest: Pick<DesktopBuildInfo, 'desktopVersion' | 'extensionBaseline' | 'builtAt'> }
  | { status: 'unknown' };

export type FetchJson = (url: string) => Promise<unknown>;

export const UPDATE_CHECK_INTERVAL_MS = 10_000;

function isBuildInfo(value: unknown): value is DesktopBuildInfo {
  const info = value as Partial<DesktopBuildInfo> | null;
  return typeof info?.desktopVersion === 'string' && typeof info.builtAt === 'string' && typeof info.mode === 'string';
}

export async function checkForUpdate(
  current: DesktopBuildInfo,
  buildInfoUrl: string,
  fetchJson: FetchJson,
): Promise<UpdateCheck> {
  if (current.mode === 'test' || current.mode === 'check') return { status: 'unknown' };
  let served: unknown;
  try {
    served = await fetchJson(buildInfoUrl);
  } catch {
    return { status: 'unknown' };
  }
  if (!isBuildInfo(served) || served.mode !== current.mode) return { status: 'unknown' };
  if (served.builtAt === current.builtAt) return { status: 'current' };
  return {
    status: 'available',
    latest: { desktopVersion: served.desktopVersion, extensionBaseline: served.extensionBaseline ?? null, builtAt: served.builtAt },
  };
}

/** Global set by the `build-info.js` emitted next to the pages (see vite.config.mjs). */
export const SERVED_BUILD_GLOBAL = '__DOCREVIEW_DESKTOP_SERVED_BUILD__';

/**
 * Uncached read of the build info installed next to the pane. The release add-in runs from local
 * files (file://), where fetch cannot read files, so this loads `build-info.js` as a classic script.
 */
export function loadServedBuildInfo(url: string, view: Window = window): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const global = view as unknown as Record<string, unknown>;
    const script = view.document.createElement('script');
    const finish = () => {
      script.remove();
      const value = global[SERVED_BUILD_GLOBAL];
      delete global[SERVED_BUILD_GLOBAL];
      return value;
    };
    script.onload = () => resolve(finish());
    script.onerror = () => { finish(); reject(new Error('build info not loaded')); };
    script.src = `${url}?t=${Date.now()}`;
    view.document.head.appendChild(script);
  });
}

/** Throttles checks triggered by focus/visibility events. */
export function createThrottle(intervalMs: number, now: () => number = Date.now) {
  let last = -Infinity;
  return () => {
    const current = now();
    if (current - last < intervalMs) return false;
    last = current;
    return true;
  };
}
