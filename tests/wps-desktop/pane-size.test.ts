import { describe, expect, it, vi } from 'vitest';

import { trackPaneWidth } from '../../wps-desktop/src/taskpane/pane-size';

function fakeView(width: number) {
  const listeners: (() => void)[] = [];
  const view = {
    innerWidth: width,
    document: { visibilityState: 'visible' },
    addEventListener: (_type: string, listener: () => void) => { listeners.push(listener); },
    removeEventListener: () => undefined,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  };
  return { view: view as unknown as Window, resize: (next: number) => { view.innerWidth = next; listeners.forEach((listener) => listener()); } };
}

describe('trackPaneWidth', () => {
  it('ignores WPS sizing the pane while creating it and records a later drag', () => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
    const { view, resize } = fakeView(500);
    trackPaneWidth(null, view);
    resize(326);
    vi.advanceTimersByTime(1000);
    expect([...store.values()]).toEqual([]);
    vi.advanceTimersByTime(3000);
    resize(460);
    vi.advanceTimersByTime(700);
    expect([...store.values()]).toEqual(['460']);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('trackPaneWidth fitting', () => {
  function fakeRuntime(view: { innerWidth: number }) {
    const pane = { set Width(next: number) { view.innerWidth = next; widths.push(next); } };
    const widths: number[] = [];
    const runtime = {
      PluginStorage: { getItem: () => 'pane-1' },
      GetTaskPane: (id: string) => (id === 'pane-1' ? pane : null),
    };
    return { runtime: runtime as never, widths };
  }

  it('sets a pane WPS opened at its own width to the remembered width, again after WPS settles', () => {
    vi.useFakeTimers();
    const store = new Map<string, string>([['docreview_desktop_pane_width_v2', '448']]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
    const { view, resize } = fakeView(268);
    const { runtime, widths } = fakeRuntime(view as unknown as { innerWidth: number });
    trackPaneWidth(runtime, view);
    expect(widths).toEqual([448]);
    resize(268); // WPS sizes the new pane again while creating it.
    vi.advanceTimersByTime(3000);
    expect(widths).toEqual([448, 448]);
    vi.advanceTimersByTime(1000);
    expect(store.get('docreview_desktop_pane_width_v2')).toBe('448');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses the default width when none was saved and does not record its own fit', () => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
    const { view, resize } = fakeView(326);
    const { runtime, widths } = fakeRuntime(view as unknown as { innerWidth: number });
    trackPaneWidth(runtime, view);
    vi.advanceTimersByTime(3500);
    resize(380);
    vi.advanceTimersByTime(1000);
    expect(widths).toEqual([380]);
    expect(store.size).toBe(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
