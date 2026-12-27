/**
 * Keeps the pane width the user chooses: WPS lets the user drag the docked pane's left border, and
 * the width seen here after such a resize is remembered for the next time the pane is created.
 * A pane that opens at another width (WPS's own sizing) is set to the remembered width, or the
 * default when none was saved.
 */

import { initialPaneWidth, savePaneWidth } from '../addin/pane-width';
import { TASK_PANE_STORAGE_KEY } from '../addin/ribbon';
import type { WpsRuntime } from '../host/wps-runtime';

/** Below this the pane is hidden or collapsing, not a width the user chose. */
const MIN_RECORDED_WIDTH = 120;
/**
 * WPS resizes a new pane on its own while creating it (WPS test: a new window's pane settled at
 * 326 px and was recorded as the user's width). Resizes this soon after load are not recorded.
 */
const SETTLE_MS = 3000;
/** Rounding between WPS's Width and the page's innerWidth. */
const FIT_TOLERANCE = 2;

export function trackPaneWidth(runtime: WpsRuntime | null, view: Window = window): () => void {
  const fit = () => {
    const target = initialPaneWidth();
    if (runtime === null || view.innerWidth <= 0 || Math.abs(view.innerWidth - target) <= FIT_TOLERANCE) return;
    try {
      const id = runtime.PluginStorage.getItem(TASK_PANE_STORAGE_KEY);
      const pane = id ? runtime.GetTaskPane(id) : null;
      if (pane) pane.Width = target;
    } catch {
      // Cosmetic only.
    }
  };
  // Once on load and once after WPS has finished sizing the new pane (it can override the first).
  fit();
  const settle = view.setTimeout(fit, SETTLE_MS);
  let timer: number | undefined;
  const loadedAt = Date.now();
  const onResize = () => {
    if (Date.now() - loadedAt < SETTLE_MS) return;
    view.clearTimeout(timer);
    timer = view.setTimeout(() => {
      // A width equal to the current target is the pane's own fit (or no change), not a choice.
      if (view.document.visibilityState === 'visible' && view.innerWidth >= MIN_RECORDED_WIDTH
        && Math.abs(view.innerWidth - initialPaneWidth()) > FIT_TOLERANCE) savePaneWidth(view.innerWidth);
    }, 600);
  };
  view.addEventListener('resize', onResize);
  return () => {
    view.clearTimeout(settle);
    view.clearTimeout(timer);
    view.removeEventListener('resize', onResize);
  };
}
