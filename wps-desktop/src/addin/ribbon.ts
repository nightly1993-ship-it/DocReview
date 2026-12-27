/**
 * Ribbon callbacks referenced by `ribbon.xml` (emitted per build mode).
 *
 * WPS loads `index.html` in a hidden page and calls these by global name.
 * The task pane id is kept in `wps.PluginStorage` (session scope) so the
 * button toggles the existing pane instead of opening another one.
 */

import { buildMode } from '../build-info';
import type { WpsRuntime } from '../host/wps-runtime';
import { initialPaneWidth } from './pane-width';

/** Per build mode, so the dev and release add-ins never toggle each other's pane. */
export const TASK_PANE_STORAGE_KEY = `docreview_desktop_taskpane_id_${buildMode}`;
export const SHOW_TASK_PANE_CONTROL_ID = 'btnShowTaskPane';
/** Ribbon icon, emitted next to ribbon.xml (path relative to the add-in root). */
export const ASSISTANT_ICON = 'images/assistant.svg';
/** msoCTPDockPositionRight */
const DOCK_RIGHT = 2;

export interface RibbonControl {
  readonly Id: string;
}

export function toggleTaskPane(runtime: WpsRuntime, taskPaneUrl: string): void {
  const savedId = runtime.PluginStorage.getItem(TASK_PANE_STORAGE_KEY);
  if (savedId) {
    const existing = runtime.GetTaskPane(savedId);
    if (existing) {
      existing.Visible = !existing.Visible;
      return;
    }
  }
  const pane = runtime.CreateTaskPane(taskPaneUrl);
  pane.DockPosition = DOCK_RIGHT;
  pane.Visible = true;
  // Set after showing: WPS sizes a pane on its own when it is shown (WPS test: a width set before
  // Visible was replaced by 268 px). The pane corrects it again once loaded (pane-size.ts).
  try {
    pane.Width = initialPaneWidth();
  } catch {
    // Width is cosmetic; WPS keeps its own default when it refuses.
  }
  runtime.PluginStorage.setItem(TASK_PANE_STORAGE_KEY, pane.ID);
}

export function createRibbonHandlers(runtime: WpsRuntime | null, taskPaneUrl: string) {
  return {
    OnAddinLoad: (): boolean => true,
    GetImage: (control: RibbonControl): string => (control.Id === SHOW_TASK_PANE_CONTROL_ID ? ASSISTANT_ICON : ''),
    OnAction: (control: RibbonControl): boolean => {
      if (runtime !== null && control.Id === SHOW_TASK_PANE_CONTROL_ID) {
        toggleTaskPane(runtime, taskPaneUrl);
      }
      return true;
    },
  };
}
