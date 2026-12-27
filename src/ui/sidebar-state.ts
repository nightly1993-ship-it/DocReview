/**
 * Pure, testable state seam for the M2 核稿 pane (collapsed <-> expanded).
 *
 * Toggling never re-reads the document and never creates a new
 * DocumentSession. 2026-11-11（用户同意）：用户点了展开或收起后，在本标签页的
 * sessionStorage 里记一个标记，刷新公文页后保持上次的状态；新开的标签页仍默认收起，
 * 关闭标签页即清除。只存“展开/收起”，不存正文、建议或任何公文信息，不使用扩展存储。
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

/** sessionStorage key of the remembered pane state (this tab only). */
export const SIDEBAR_PANE_STORAGE_KEY = 'docreview.sidebar-pane';

type PaneStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The state the user left the pane in, in this tab; collapsed when unknown or unreadable. */
export function readRememberedPane(storage: () => PaneStorage | undefined): SidebarPaneState {
  try {
    return storage()?.getItem(SIDEBAR_PANE_STORAGE_KEY) === 'expanded' ? 'expanded' : 'collapsed';
  } catch {
    return 'collapsed';
  }
}

/** Remembers an explicit expand or collapse for this tab; storage failures are ignored. */
export function rememberPane(storage: () => PaneStorage | undefined, state: SidebarPaneState): void {
  try {
    if (state === 'expanded') storage()?.setItem(SIDEBAR_PANE_STORAGE_KEY, 'expanded');
    else storage()?.removeItem(SIDEBAR_PANE_STORAGE_KEY);
  } catch {
    // Storage blocked or full: the pane simply starts collapsed next time.
  }
}
