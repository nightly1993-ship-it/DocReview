/**
 * Ribbon callbacks referenced by `public/ribbon.xml`.
 *
 * WPS loads `index.html` in a hidden page and calls these by global name.
 * The task pane id is kept in `wps.PluginStorage` (session scope) so the
 * button toggles the existing pane instead of opening another one.
 */

import type { WpsRuntime } from '../host/wps-runtime';

export const TASK_PANE_STORAGE_KEY = 'docreview_desktop_taskpane_id';
export const SHOW_TASK_PANE_CONTROL_ID = 'btnShowTaskPane';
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
  runtime.PluginStorage.setItem(TASK_PANE_STORAGE_KEY, pane.ID);
}

export function createRibbonHandlers(runtime: WpsRuntime | null, taskPaneUrl: string) {
  return {
    OnAddinLoad: (): boolean => true,
    OnAction: (control: RibbonControl): boolean => {
      if (runtime !== null && control.Id === SHOW_TASK_PANE_CONTROL_ID) {
        toggleTaskPane(runtime, taskPaneUrl);
      }
      return true;
    },
  };
}
