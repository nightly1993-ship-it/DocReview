import { describe, expect, it } from 'vitest';

import {
  createRibbonHandlers,
  SHOW_TASK_PANE_CONTROL_ID,
  TASK_PANE_STORAGE_KEY,
} from '../../wps-desktop/src/addin/ribbon';
import type { WpsRuntime, WpsTaskPane } from '../../wps-desktop/src/host/wps-runtime';

function fakeRuntime() {
  const storage = new Map<string, string>();
  const panes = new Map<string, WpsTaskPane>();
  const created: string[] = [];
  const runtime: WpsRuntime = {
    WpsApplication: () => ({ Build: 'test', ActiveDocument: null }),
    CreateTaskPane: (url) => {
      created.push(url);
      const pane = { ID: `pane-${created.length}`, Visible: false, DockPosition: 0 };
      panes.set(pane.ID, pane);
      return pane;
    },
    GetTaskPane: (id) => panes.get(id),
    PluginStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value); },
    },
  };
  return { runtime, storage, panes, created };
}

const URL_ = 'http://127.0.0.1:3890/taskpane.html';
const show = { Id: SHOW_TASK_PANE_CONTROL_ID };

describe('ribbon handlers', () => {
  it('creates one right-docked task pane, then toggles it', () => {
    const { runtime, storage, panes, created } = fakeRuntime();
    const handlers = createRibbonHandlers(runtime, URL_);

    expect(handlers.OnAction(show)).toBe(true);
    expect(created).toEqual([URL_]);
    expect(panes.get('pane-1')?.Width).toBe(380);
    expect(storage.get(TASK_PANE_STORAGE_KEY)).toBe('pane-1');
    expect(panes.get('pane-1')).toMatchObject({ Visible: true, DockPosition: 2 });

    handlers.OnAction(show);
    expect(panes.get('pane-1')?.Visible).toBe(false);
    handlers.OnAction(show);
    expect(panes.get('pane-1')?.Visible).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('recreates the pane when the saved id no longer resolves', () => {
    const { runtime, storage, created } = fakeRuntime();
    storage.set(TASK_PANE_STORAGE_KEY, 'stale');
    createRibbonHandlers(runtime, URL_).OnAction(show);
    expect(created).toEqual([URL_]);
    expect(storage.get(TASK_PANE_STORAGE_KEY)).toBe('pane-1');
  });

  it('ignores other controls and a missing runtime', () => {
    const { runtime, created } = fakeRuntime();
    expect(createRibbonHandlers(runtime, URL_).OnAction({ Id: 'other' })).toBe(true);
    expect(createRibbonHandlers(null, URL_).OnAction(show)).toBe(true);
    expect(createRibbonHandlers(runtime, URL_).OnAddinLoad()).toBe(true);
    expect(created).toEqual([]);
  });
});

describe('task pane storage key', () => {
  it('is namespaced by build mode so dev and release panes stay apart', () => {
    expect(TASK_PANE_STORAGE_KEY).toBe('docreview_desktop_taskpane_id_test');
  });

  it('gives the open button its icon and nothing else', () => {
    const handlers = createRibbonHandlers(fakeRuntime().runtime, URL_);
    expect(handlers.GetImage(show)).toBe('images/assistant.svg');
    expect(handlers.GetImage({ Id: 'other' })).toBe('');
  });
});

