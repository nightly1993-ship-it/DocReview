import { describe, expect, it } from 'vitest';

import type { DesktopBuildInfo } from '../../wps-desktop/src/build-info';
import { checkForUpdate, createThrottle, loadServedBuildInfo, SERVED_BUILD_GLOBAL } from '../../wps-desktop/src/update/update-check';

const current: DesktopBuildInfo = {
  desktopVersion: '0.1.0', extensionBaseline: '2.1.63', baselineMarkedAt: '2026-10-19',
  gitHead: 'abc', builtAt: '2026-10-19T08:00:00.000Z', mode: 'release',
};
const URL_ = 'file:///jsaddons/DocReviewDesktop_1/build-info.js';

describe('task pane update check', () => {
  it('reports current when the served build matches', async () => {
    expect(await checkForUpdate(current, URL_, async () => ({ ...current }))).toEqual({ status: 'current' });
  });

  it('offers a newer release served next to the pane', async () => {
    const served = { ...current, desktopVersion: '0.2.0', extensionBaseline: '2.1.70', builtAt: '2026-11-01T08:00:00.000Z' };
    const requested: string[] = [];
    const result = await checkForUpdate(current, URL_, async (url) => { requested.push(url); return served; });
    expect(requested).toEqual([URL_]);
    expect(result).toEqual({
      status: 'available',
      latest: { desktopVersion: '0.2.0', extensionBaseline: '2.1.70', builtAt: '2026-11-01T08:00:00.000Z' },
    });
  });

  it('stays unknown on failures, malformed data, another mode, or unpublished builds', async () => {
    expect(await checkForUpdate(current, URL_, async () => { throw new Error('offline'); })).toEqual({ status: 'unknown' });
    expect(await checkForUpdate(current, URL_, async () => ({ version: 1 }))).toEqual({ status: 'unknown' });
    expect(await checkForUpdate(current, URL_, async () => ({ ...current, mode: 'dev', builtAt: 'x' }))).toEqual({ status: 'unknown' });
    let called = false;
    const spy = async () => { called = true; return current; };
    expect(await checkForUpdate({ ...current, mode: 'test' }, URL_, spy)).toEqual({ status: 'unknown' });
    expect(await checkForUpdate({ ...current, mode: 'check' }, URL_, spy)).toEqual({ status: 'unknown' });
    expect(called).toBe(false);
  });

  it('throttles focus-triggered checks', () => {
    let now = 0;
    const allow = createThrottle(10_000, () => now);
    expect(allow()).toBe(true);
    now = 9_999;
    expect(allow()).toBe(false);
    now = 10_000;
    expect(allow()).toBe(true);
  });

  it('reads the installed build info through a script tag and clears the global', async () => {
    const appended: { src: string; onload: (() => void) | null; onerror: (() => void) | null; removed: boolean }[] = [];
    const view = {
      document: {
        createElement: () => {
          const script = { src: '', onload: null, onerror: null, removed: false, remove() { script.removed = true; } };
          return script;
        },
        head: { appendChild: (script: (typeof appended)[number]) => { appended.push(script); } },
      },
    } as unknown as Window & Record<string, unknown>;
    const loaded = loadServedBuildInfo(URL_, view);
    expect(appended[0]?.src.startsWith(`${URL_}?t=`)).toBe(true);
    view[SERVED_BUILD_GLOBAL] = { ...current };
    appended[0]!.onload!();
    expect(await loaded).toEqual(current);
    expect(view[SERVED_BUILD_GLOBAL]).toBeUndefined();
    expect(appended[0]!.removed).toBe(true);

    const failed = loadServedBuildInfo(URL_, view);
    appended[1]!.onerror!();
    await expect(failed).rejects.toThrow();
    expect(appended[1]!.removed).toBe(true);
  });
});
