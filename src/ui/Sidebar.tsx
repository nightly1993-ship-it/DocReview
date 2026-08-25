/**
 * M2 核稿 UI: a low-obstruction launcher plus a plain-language, read-only
 * panel, rendered inside a Shadow DOM root. It only displays the local
 * DocumentSession snapshot and the local AI review outcome; it never sends the
 * document, its fingerprint, session identifiers, or the API key anywhere, and
 * it never triggers OA/WPS actions.
 *
 * The panel is collapsed by default to a small right-middle "核稿" button so it
 * never blocks the OA page. Toggling collapsed/expanded only changes in-memory
 * UI state: it does not re-read, does not create a new DocumentSession, and
 * never loses the current reading/ready/failed snapshot.
 */

import { useState } from 'react';
import type { DocumentSessionSnapshot } from '../document/document-session';
import type { ChatTurn } from '../review/chat';
import { MAX_TEXT_UTF16 } from '../review/gateway-limits';
import {
  describeIdleBlock,
  describeStale,
  IDLE_SIDEBAR_REVIEW,
  groupIssuesByTitle,
  ignoredReviewIssues,
  visibleReviewIssues,
  type SidebarReviewState,
} from '../review/review-ui';
import {
  SIDEBAR_DEFAULT_WIDTH_PX,
  clampSidebarWidth,
  expandedSidebarStyle,
} from './sidebar-layout';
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
  /** Whether the user has saved a DeepSeek API key (local storage). */
  keyPresent?: boolean;
  /** Local AI review outcome to render in the expanded panel. */
  review?: SidebarReviewState;
  onStartReview?: () => void;
  /**
   * Accepts a resolved issue. `trusted` mirrors the native event's isTrusted;
   * the coordinator rejects synthetic clicks before any write.
   */
  onToggleAccept?: (candidateIndex: number, trusted: boolean) => void;
  /** Toggles in-memory ignore for a resolved issue's candidate index. */
  onToggleIgnore?: (candidateIndex: number) => void;
  chat?: readonly ChatTurn[];
  chatBusy?: boolean;
  chatError?: string | null;
  onSendChat?: (text: string) => void;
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
  keyPresent = false,
  review = IDLE_SIDEBAR_REVIEW,
  onStartReview = () => undefined,
  onToggleAccept = () => undefined,
  onToggleIgnore = () => undefined,
  chat = [],
  chatBusy = false,
  chatError = null,
  onSendChat = () => undefined,
}: SidebarProps) {
  const [paneState, setPaneState] = useState<SidebarPaneState>(initialPaneState);
  const [widthPx, setWidthPx] = useState(SIDEBAR_DEFAULT_WIDTH_PX);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isReading = snapshot.status === 'reading';
  const isReady = snapshot.status === 'ready';
  const viewportWidth =
    typeof window === 'undefined' ? SIDEBAR_DEFAULT_WIDTH_PX : window.innerWidth;
  const panelWidth = isFullscreen
    ? clampSidebarWidth(viewportWidth, viewportWidth)
    : clampSidebarWidth(viewportWidth, widthPx);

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
      className={
        isFullscreen ? 'docreview-sidebar docreview-sidebar-full' : 'docreview-sidebar'
      }
      style={expandedSidebarStyle(panelWidth)}
      role="complementary"
      aria-label="DocReview 核稿助手（只读）"
    >
      <button
        type="button"
        className="docreview-resize-handle"
        aria-label="拖动以调整核稿侧栏宽度"
        onPointerDown={(event) => {
          event.preventDefault();
          const handle = event.currentTarget;
          handle.setPointerCapture(event.pointerId);
          const startX = event.clientX;
          const startWidth = panelWidth;
          const onMove = (moveEvent: PointerEvent) => {
            const next = startWidth + (startX - moveEvent.clientX);
            const max =
              typeof window === 'undefined'
                ? next
                : window.innerWidth;
            setIsFullscreen(false);
            setWidthPx(clampSidebarWidth(max, next));
          };
          const onUp = () => {
            handle.releasePointerCapture(event.pointerId);
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
          };
          handle.addEventListener('pointermove', onMove);
          handle.addEventListener('pointerup', onUp);
        }}
      />
      <header className="docreview-header">
        <span className="docreview-title">DocReview 核稿助手</span>
        <div className="docreview-header-actions">
          <button
            type="button"
            className="docreview-collapse"
            aria-label={isFullscreen ? '退出全屏侧栏' : '全屏显示核稿侧栏'}
            onClick={() => setIsFullscreen((current) => !current)}
          >
            {isFullscreen ? '还原' : '全屏'}
          </button>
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
            {review.writeStatus !== undefined &&
              review.writeStatus !== 'idle' &&
              review.writeMessage !== null && (
                <p className="docreview-review-status docreview-review-write">
                  {review.writeMessage}
                </p>
              )}
            <ReviewSection
              snapshot={snapshot}
              keyPresent={keyPresent}
              review={review}
              onStartReview={onStartReview}
              onToggleAccept={onToggleAccept}
              onToggleIgnore={onToggleIgnore}
            />
          </>
        )}
        {snapshot.status === 'failed' && (
          <p className="docreview-status docreview-failed">
            {describeError(snapshot.errorCode)}
          </p>
        )}
      </div>
      <ChatPanel
        keyPresent={keyPresent}
        chat={chat}
        chatBusy={chatBusy}
        chatError={chatError}
        onSendChat={onSendChat}
      />
      <footer className="docreview-footer">
        <button type="button" onClick={onRetry}>
          重新读取
        </button>
        <p className="docreview-note">接受会改正文中的这一处文字，不会保存或提交公文。对话只讨论、不会改公文。</p>
      </footer>
    </aside>
  );
}

function ReviewSection({
  snapshot,
  keyPresent,
  review,
  onStartReview,
  onToggleAccept,
  onToggleIgnore,
}: {
  snapshot: DocumentSessionSnapshot;
  keyPresent: boolean;
  review: SidebarReviewState;
  onStartReview: () => void;
  onToggleAccept: (candidateIndex: number, trusted: boolean) => void;
  onToggleIgnore: (candidateIndex: number) => void;
}) {
  const textLength = snapshot.normalizedText?.length ?? null;

  if (review.status === 'requesting') {
    return <p className="docreview-review-status docreview-review-pending">正在请求 AI 核稿…</p>;
  }
  if (review.status === 'validating') {
    return (
      <p className="docreview-review-status docreview-review-pending">
        正在校验 AI 返回结果…
      </p>
    );
  }
  if (review.status === 'failed') {
    return (
      <p className="docreview-review-status docreview-review-failed">
        {review.message ?? 'DeepSeek 暂时无法完成核稿，请稍后重试。'}
      </p>
    );
  }
  if (review.status === 'stale') {
    return (
      <p className="docreview-review-status docreview-review-failed">
        {review.message ?? describeStale()}
      </p>
    );
  }
  if (review.status === 'ready') {
    return <ReviewResults review={review} onToggleAccept={onToggleAccept} onToggleIgnore={onToggleIgnore} />;
  }

  // idle: show the block reason or the start button.
  const blockMessage = describeIdleBlock(keyPresent, textLength, MAX_TEXT_UTF16);
  if (blockMessage !== null) {
    return <p className="docreview-review-status docreview-review-blocked">{blockMessage}</p>;
  }
  return (
    <div className="docreview-review-actions">
      <button type="button" className="docreview-review-start" onClick={onStartReview}>
        开始核稿
      </button>
    </div>
  );
}

function ReviewResults({
  review,
  onToggleAccept,
  onToggleIgnore,
}: {
  review: SidebarReviewState;
  onToggleAccept: (candidateIndex: number, trusted: boolean) => void;
  onToggleIgnore: (candidateIndex: number) => void;
}) {
  const [openedIgnored, setOpenedIgnored] = useState<readonly number[]>([]);
  const pending = visibleReviewIssues(review.issues, review.ignored);
  const ignored = ignoredReviewIssues(review.issues, review.ignored);

  if (review.issues.length === 0) {
    return (
      <div className="docreview-review-result">
        <p className="docreview-review-summary">本次核稿未发现可采纳的问题。</p>

      </div>
    );
  }

  return (
    <div className="docreview-review-result">
      <p className="docreview-review-summary">
        发现 {pending.length} 条待处理建议
        {ignored.length > 0 ? `（已忽略 ${ignored.length} 条，可展开）` : ''}
      </p>
      {pending.length > 0 &&
        groupIssuesByTitle(pending).map((group) => (
          <section key={group.title} className="docreview-issue-group">
            <h3 className="docreview-issue-group-title">
              {group.title}
              <span className="docreview-issue-group-count">{group.items.length}</span>
            </h3>
            {group.items[0] !== undefined && (
              <p className="docreview-issue-group-basis">{group.items[0].basis}</p>
            )}
            <ul className="docreview-issue-list">
              {group.items.map((issue, index) => {
                const isAccepted = review.accepted.includes(issue.candidateIndex);
                const acceptDisabled =
                  isAccepted ||
                  review.writeLocked === true ||
                  review.writeStatus === 'writing';
                const acceptLabel = isAccepted
                  ? '已写入公文'
                  : review.writeStatus === 'writing'
                    ? '写入中…'
                    : '接受';
                return (
                  <li key={issue.candidateIndex} className="docreview-issue">
                    <p className="docreview-issue-index">{index + 1}.</p>
                    <IssueBody issue={issue} hideMeta />
                    <div className="docreview-issue-actions">
                      <button
                        type="button"
                        className={isAccepted ? 'docreview-issue-btn active' : 'docreview-issue-btn'}
                        disabled={acceptDisabled}
                        onClick={(event) =>
                          onToggleAccept(
                            issue.candidateIndex,
                            event.nativeEvent.isTrusted,
                          )
                        }
                      >
                        {acceptLabel}
                      </button>
                      <button
                        type="button"
                        className="docreview-issue-btn"
                        disabled={review.writeStatus === 'writing'}
                        onClick={() => onToggleIgnore(issue.candidateIndex)}
                      >
                        忽略
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      {ignored.length > 0 && (
        <ul className="docreview-issue-list docreview-issue-list-ignored">
          {ignored.map((issue) => {
            const isOpen = openedIgnored.includes(issue.candidateIndex);
            return (
              <li
                key={issue.candidateIndex}
                className={
                  isOpen
                    ? 'docreview-issue docreview-issue-ignored'
                    : 'docreview-issue docreview-issue-ignored docreview-issue-collapsed'
                }
              >
                <div className="docreview-issue-collapsed-row">
                  <p className="docreview-issue-title">
                    已忽略 · {issue.title}
                  </p>
                  <button
                    type="button"
                    className="docreview-issue-btn"
                    onClick={() =>
                      setOpenedIgnored((current) =>
                        current.includes(issue.candidateIndex)
                          ? current.filter((id) => id !== issue.candidateIndex)
                          : [...current, issue.candidateIndex],
                      )
                    }
                  >
                    {isOpen ? '收起' : '展开'}
                  </button>
                </div>
                {isOpen && (
                  <>
                    <IssueBody issue={issue} hideTitle />
                    <div className="docreview-issue-actions">
                      <button
                        type="button"
                        className="docreview-issue-btn"
                        onClick={() => onToggleIgnore(issue.candidateIndex)}
                      >
                        取消忽略
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IssueBody({
  issue,
  hideTitle = false,
  hideMeta = false,
}: {
  issue: SidebarReviewState['issues'][number];
  hideTitle?: boolean;
  hideMeta?: boolean;
}) {
  return (
    <>
      {hideMeta ? null : hideTitle ? (
        <p className="docreview-issue-basis">{issue.basis}</p>
      ) : (
        <p className="docreview-issue-title">
          {issue.title}
          <span className="docreview-issue-basis">{issue.basis}</span>
        </p>
      )}
      <p className="docreview-issue-original">
        <span className="docreview-issue-label">原文</span>
        {issue.originalText}
      </p>
      <p className="docreview-issue-suggested">
        <span className="docreview-issue-label">建议</span>
        {issue.suggestedText}
      </p>
      <p className="docreview-issue-explanation">
        <span className="docreview-issue-label">AI 说明</span>
        {issue.explanation}
      </p>
    </>
  );
}

function ChatPanel({
  keyPresent,
  chat,
  chatBusy,
  chatError,
  onSendChat,
}: {
  keyPresent: boolean;
  chat: readonly ChatTurn[];
  chatBusy: boolean;
  chatError: string | null;
  onSendChat: (text: string) => void;
}) {
  const [draft, setDraft] = useState('');
  return (
    <section className="docreview-chat" aria-label="与 AI 讨论建议">
      <p className="docreview-chat-title">与 AI 讨论</p>
      <div className="docreview-chat-log">
        {chat.length === 0 && (
          <p className="docreview-chat-empty">可以问这条建议该不该改、怎么改更妥。对话不会写入公文。</p>
        )}
        {chat.map((turn, index) => (
          <p
            key={`${turn.role}-${index}`}
            className={
              turn.role === 'user'
                ? 'docreview-chat-bubble docreview-chat-user'
                : 'docreview-chat-bubble docreview-chat-assistant'
            }
          >
            {turn.text}
          </p>
        ))}
        {chatBusy && <p className="docreview-chat-empty">正在回复…</p>}
        {chatError !== null && (
          <p className="docreview-chat-error">{chatError}</p>
        )}
      </div>
      <div className="docreview-chat-compose">
        <textarea
          className="docreview-chat-input"
          rows={2}
          disabled={!keyPresent || chatBusy}
          placeholder={keyPresent ? '输入问题，回车发送' : '请先在扩展设置中填写 Key'}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            const text = draft.trim();
            if (text.length === 0 || chatBusy || !keyPresent) return;
            setDraft('');
            onSendChat(text);
          }}
        />
        <button
          type="button"
          className="docreview-issue-btn"
          disabled={!keyPresent || chatBusy || draft.trim().length === 0}
          onClick={() => {
            const text = draft.trim();
            if (text.length === 0) return;
            setDraft('');
            onSendChat(text);
          }}
        >
          发送
        </button>
      </div>
    </section>
  );
}
