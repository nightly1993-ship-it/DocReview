/**
 * Static notice shown after the extension is reloaded, updated or disabled
 * while an OA page still runs the old (orphaned) sidebar.
 *
 * The old sidebar is removed first: it can no longer reach the Background, so
 * it must not stay clickable (no stale review, accept or write controls). This
 * notice is plain DOM in a closed shadow root — no React, no extension APIs,
 * no listeners other than its own close button — and only asks the user to
 * save and refresh. It never touches the document or WPS.
 */
import { SIDEBAR_MAX_Z_INDEX } from './sidebar-layout';

export const RELOAD_NOTICE_HOST_ID = 'docreview-reload-notice';
export const RELOAD_NOTICE_TEXT =
  'DocReview 已更新或停用。请先保存公文，再刷新页面以继续使用核稿。';

const NOTICE_CSS = `
.notice {
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 232px;
  margin: 0;
  padding: 10px 10px 10px 12px;
  border: 1px solid #d7deeb;
  border-right: none;
  border-radius: 10px 0 0 10px;
  background: #ffffff;
  color: #172033;
  box-shadow: 0 4px 16px rgba(23, 32, 51, 0.12);
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.notice p { margin: 0; flex: 1; }
.close {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #4a5568;
  font: 16px/24px sans-serif;
  cursor: pointer;
}
.close:hover { background: #f0f5ff; }
.close:focus-visible { outline: 3px solid #1769e0; outline-offset: 1px; }
`;

/** Shows the notice once per page; returns false when absent or not possible. */
export function showReloadNotice(doc: Document): boolean {
  try {
    if (doc.getElementById(RELOAD_NOTICE_HOST_ID) !== null) return false;
    const host = doc.createElement('div');
    host.id = RELOAD_NOTICE_HOST_ID;
    host.style.cssText =
      `all: initial; position: fixed; top: 50%; right: 0; transform: translateY(-50%); z-index: ${SIDEBAR_MAX_Z_INDEX};`;
    const root = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = NOTICE_CSS;
    const box = doc.createElement('div');
    box.className = 'notice';
    box.setAttribute('role', 'status');
    const text = doc.createElement('p');
    text.textContent = RELOAD_NOTICE_TEXT;
    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭 DocReview 提示');
    close.addEventListener('click', () => host.remove(), { once: true });
    box.append(text, close);
    root.append(style, box);
    (doc.body ?? doc.documentElement).append(host);
    return true;
  } catch {
    return false;
  }
}
