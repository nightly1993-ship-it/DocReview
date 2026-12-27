import { describe, expect, it } from 'vitest';

import { buildInfo, versionLabel, type DesktopBuildInfo } from '../../wps-desktop/src/build-info';
import { createDebugApi } from '../../wps-desktop/src/debug/debug-api';
import {
  chromiumMajor,
  DiagnosticsLog,
  formatDesktopDiagnostics,
  MAX_DIAGNOSTIC_EVENTS,
} from '../../wps-desktop/src/debug/diagnostics';
import type { WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

const release: DesktopBuildInfo = {
  desktopVersion: '0.2.0', extensionBaseline: '2.1.70', baselineMarkedAt: '2026-11-01',
  gitHead: 'abc1234', builtAt: '2026-11-01T08:00:00.000Z', mode: 'release',
};
const CEF_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.5112.102 Safari/537.36';

const runtime = (build: string): WpsRuntime => ({
  WpsApplication: () => ({ Build: build, ActiveDocument: null }),
  CreateTaskPane: () => { throw new Error('unused'); },
  GetTaskPane: () => null,
  PluginStorage: { getItem: () => null, setItem: () => undefined },
});

describe('desktop build info', () => {
  it('falls back to a test placeholder outside a Vite build', () => {
    expect(buildInfo.mode).toBe('test');
  });

  it('labels the version with the synced extension baseline and dev mode', () => {
    expect(versionLabel(release)).toBe('桌面版 0.2.0，同步自网页版 2.1.70');
    expect(versionLabel({ ...release, extensionBaseline: null, mode: 'dev' })).toBe('桌面版 0.2.0（调试版）');
  });
});

describe('desktop diagnostics', () => {
  it('keeps only the most recent events, with timestamps', () => {
    let tick = 0;
    const log = new DiagnosticsLog(() => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)));
    for (let index = 0; index < MAX_DIAGNOSTIC_EVENTS + 5; index += 1) log.record({ type: 'pane_opened' });
    const events = log.list();
    expect(events).toHaveLength(MAX_DIAGNOSTIC_EVENTS);
    expect(events[0]?.at).toBe('2026-01-01T00:00:05.000Z');
  });

  it('reads the Chromium major version from the CEF user agent', () => {
    expect(chromiumMajor(CEF_UA)).toBe(104);
    expect(chromiumMajor('curl/8')).toBeNull();
  });

  it('serializes only versions, enums and numbers', () => {
    const log = new DiagnosticsLog(() => new Date('2026-11-01T08:00:01.000Z'));
    log.record({ type: 'review_finished', issues: 4, manual: 1, elapsedMs: 2, numbering: 'live' });
    log.record({ type: 'accept_result', result: 'refused', reason: 'track-changes' });
    const text = formatDesktopDiagnostics({
      build: release, host: { kind: 'ready', build: '12.1.28496.28496' }, userAgent: CEF_UA, events: log.list(),
    });
    expect(JSON.parse(text)).toEqual({
      app: 'DocReview WPS 桌面版',
      desktopVersion: '0.2.0',
      extensionBaseline: '2.1.70',
      baselineMarkedAt: '2026-11-01',
      buildMode: 'release',
      builtAt: '2026-11-01T08:00:00.000Z',
      gitHead: 'abc1234',
      wpsBuild: '12.1.28496.28496',
      chromium: 104,
      events: [
        { type: 'review_finished', issues: 4, manual: 1, elapsedMs: 2, numbering: 'live', at: '2026-11-01T08:00:01.000Z' },
        { type: 'accept_result', result: 'refused', reason: 'track-changes', at: '2026-11-01T08:00:01.000Z' },
      ],
    });
  });

  it('exposes a frozen read-only debug API with the same data', () => {
    const log = new DiagnosticsLog();
    const api = createDebugApi({ build: release, runtime: runtime('12.1'), log, userAgent: CEF_UA });
    expect(Object.isFrozen(api)).toBe(true);
    const info = api.buildInfo();
    info.desktopVersion = 'changed';
    expect(api.buildInfo().desktopVersion).toBe('0.2.0');
    log.record({ type: 'pane_opened' });
    expect(api.events()).toHaveLength(1);
    expect(JSON.parse(api.diagnostics())).toMatchObject({ wpsBuild: '12.1', chromium: 104 });
    expect(JSON.parse(createDebugApi({ build: release, runtime: null, log, userAgent: '' }).diagnostics()))
      .toMatchObject({ wpsBuild: null, chromium: null });
  });

  it('sanitizes secret-like model ids at runtime (A-25)', () => {
    const log = new DiagnosticsLog(() => new Date('2026-11-01T08:00:01.000Z'));
    log.record({ type: 'settings_changed', model: 'sk-1234567890abcdef1234567890', thinking: 'none' });
    log.record({ type: 'settings_changed', model: 'https://example.com/v1', thinking: 'none' });
    log.record({ type: 'settings_changed', model: 'deepseek-chat', thinking: 'none' });
    log.record({ type: 'review_finished', issues: 1, manual: 0, elapsedMs: 1, numbering: 'none', requestedModel: '192.168.1.1:8080', servedModel: 'deepseek-reasoner' });
    const events = log.list();
    expect(events[0]).toMatchObject({ model: null });
    expect(events[1]).toMatchObject({ model: null });
    expect(events[2]).toMatchObject({ model: 'deepseek-chat' });
    expect(events[3]).toMatchObject({ requestedModel: null, servedModel: 'deepseek-reasoner' });
  });
});
