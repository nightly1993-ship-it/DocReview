/**
 * Task pane width: a roomier default and the width the user last dragged to.
 *
 * WPS docks the pane on the right and lets the user drag its left border; it does not remember the
 * width when the pane is created again. The pane page records its own width after a resize and the
 * ribbon applies it (via `TaskPane.Width`) when it creates the pane. Kept in the pane origin's
 * localStorage as a per-user convenience only: when storage is unavailable the default is used.
 */

/** WPS's own pane is about 326 px wide (WPS Mac 12.1); a little more room for the cards. */
export const DEFAULT_PANE_WIDTH = 380;
export const MIN_PANE_WIDTH = 280;
export const MAX_PANE_WIDTH = 720;
/** v2: v1 could hold WPS's creation-time width instead of a width the user chose. */
export const PANE_WIDTH_STORAGE_KEY = 'docreview_desktop_pane_width_v2';

type WidthStorage = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): WidthStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function clampPaneWidth(width: number): number {
  return Math.round(Math.min(MAX_PANE_WIDTH, Math.max(MIN_PANE_WIDTH, width)));
}

/** The remembered width, or null when none was saved (or it is unreadable). */
export function savedPaneWidth(store: WidthStorage | null = storage()): number | null {
  try {
    const value = Number(store?.getItem(PANE_WIDTH_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? clampPaneWidth(value) : null;
  } catch {
    return null;
  }
}

export function savePaneWidth(width: number, store: WidthStorage | null = storage()): void {
  try {
    if (Number.isFinite(width) && width > 0) store?.setItem(PANE_WIDTH_STORAGE_KEY, String(clampPaneWidth(width)));
  } catch {
    // Remembering the width is optional.
  }
}

/** Width for a newly created pane. */
export function initialPaneWidth(store?: WidthStorage | null): number {
  return savedPaneWidth(store) ?? DEFAULT_PANE_WIDTH;
}
