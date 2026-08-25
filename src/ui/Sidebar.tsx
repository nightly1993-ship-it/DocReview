/**
 * M2 核稿 UI: a low-obstruction launcher plus a plain-language, read-only
 * panel, rendered inside a Shadow DOM root. It only displays the local
 * DocumentSession snapshot; it never sends the document, its fingerprint, or
 * session identifiers anywhere, and it never triggers OA/WPS actions.
 *
 * The panel is collapsed by default to a small right-middle "核稿" button so it
 * never blocks the OA page. Toggling collapsed/expanded only changes in-memory
 * UI state: it does not re-read, does not create a new DocumentSession, and
 * never loses the current reading/ready/failed snapshot.
 */

import { useState } from 'react';
import type { DocumentSessionSnapshot } from '../document/document-session';
import { expandedSidebarStyle } from './sidebar-layout';
import {
  SIDEBAR_COLLAPSE_ARIA_LABEL,
  SIDEBAR_COLLAPSE_LABEL,
  SIDEBAR_FLOAT_ARIA_LABEL,
  SIDEBAR_FLOAT_LABEL,
  toggleSidebarPane,
  type SidebarPaneState,
} from './sidebar-state';

export interface SidebarProps {
  snapshot: DocumentSessionSnapshot;
  onRetry: () => void;
  onClose: () => void;
  /**
   * Initial pane state. Production always starts collapsed; this seam exists
   * so tests can server-render the expanded panel.
   */
  initialPaneState?: SidebarPaneState;
}

function describeError(code: string | null): string {
  switch (code) {
    case 'no-wps-api':
      return '没有找到可读取的文档编辑器，请确认已打开公文编辑页面后重试。';
    case 'api-unsupported':
      return '文档编辑器当前没有提供正文内容，请确认文档已打开后重试。';
    case 'not-string':
      return '读取到的正文格式异常，已安全停止。';
    case 'text-too-large':
      return '正文过长，本次读取已停止。';
    case 'ambiguous-source':
      return '同时检测到多个文档编辑器，无法确定读取哪一个，已安全停止。';
    case 'timeout':
      return '读取超时，请重试。';
    case 'document-changed':
      return '文档编辑器状态已变化，请重新读取。';
    case 'capacity-exhausted':
      return '本次页面读取次数已超限，请刷新页面后重试。';
    default:
      return '读取失败，请重试。';
  }
}

export function Sidebar({
  snapshot,
  onRetry,
  onClose,
  initialPaneState = 'collapsed',
}: SidebarProps) {
  const [paneState, setPaneState] = useState<SidebarPaneState>(initialPaneState);
  const isReading = snapshot.status === 'reading';
  const isReady = snapshot.status === 'ready';

  // Collapsed: a slim launcher pinned to the right-middle edge. This branch
  // keeps the component mounted, so the current snapshot is preserved in page
  // memory and re-appears when the user expands again.
  if (paneState === 'collapsed') {
    return (
      <button
        type="button"
        className="docreview-float-button"
        aria-label={SIDEBAR_FLOAT_ARIA_LABEL}
        onClick={() => setPaneState((current) => toggleSidebarPane(current))}
      >
        {SIDEBAR_FLOAT_LABEL}
      </button>
    );
  }

  return (
    <aside
      className="docreview-sidebar"
      style={expandedSidebarStyle()}
      role="complementary"
      aria-label="DocReview 核稿助手（只读）"
    >
      <header className="docreview-header">
        <span className="docreview-title">DocReview 核稿助手</span>
        <div className="docreview-header-actions">
          <button
            type="button"
            className="docreview-collapse"
            aria-label={SIDEBAR_COLLAPSE_ARIA_LABEL}
            onClick={() => setPaneState((current) => toggleSidebarPane(current))}
          >
            {SIDEBAR_COLLAPSE_LABEL}
          </button>
          <button
            type="button"
            className="docreview-close"
            onClick={onClose}
            aria-label="关闭侧栏"
          >
            ×
          </button>
        </div>
      </header>
      <div className="docreview-body">
        {isReading && (
          <p className="docreview-status docreview-reading">
            正在只读读取当前文档正文…
          </p>
        )}
        {isReady && (
          <>
            <p className="docreview-status docreview-ready">
              已只读读取正文（{snapshot.charCount} 个字符）
            </p>
            {snapshot.preview !== null && (
              <div className="docreview-preview">
                <p className="docreview-preview-label">正文预览</p>
                <p className="docreview-preview-text">{snapshot.preview}</p>
              </div>
            )}
          </>
        )}
        {snapshot.status === 'failed' && (
          <p className="docreview-status docreview-failed">
            {describeError(snapshot.errorCode)}
          </p>
        )}
      </div>
      <footer className="docreview-footer">
        <button type="button" onClick={onRetry}>
          重新读取
        </button>
        <p className="docreview-note">当前版本只读取正文，不会修改或保存文档。</p>
      </footer>
    </aside>
  );
}
