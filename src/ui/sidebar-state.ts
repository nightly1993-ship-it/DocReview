/**
 * Pure, testable state seam for the M2 核稿 pane (collapsed <-> expanded).
 *
 * The pane state lives in page memory only: toggling never re-reads the
 * document, never creates a new DocumentSession, and never persists. A page
 * refresh always starts collapsed again (the component's default state).
 */

export type SidebarPaneState = 'collapsed' | 'expanded';

/** Visible label of the low-obstruction launcher shown while collapsed. */
export const SIDEBAR_FLOAT_LABEL = '核稿';
export const SIDEBAR_FLOAT_ARIA_LABEL = '展开 DocReview 核稿助手';

/** Visible label / aria of the header button that collapses the panel. */
export const SIDEBAR_COLLAPSE_LABEL = '收起';
export const SIDEBAR_COLLAPSE_ARIA_LABEL = '收起 DocReview 核稿助手';

/** Toggles the pane state; used as a React state updater. */
export function toggleSidebarPane(state: SidebarPaneState): SidebarPaneState {
  return state === 'collapsed' ? 'expanded' : 'collapsed';
}
