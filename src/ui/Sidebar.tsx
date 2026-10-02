import { FINISH_LABELS } from '../review/provider/usage';
import type { OneShotLayoutApplyPerformance } from '../wps/one-shot-layout-apply';
/**
 * M2 核稿 UI: a low-obstruction launcher plus a plain-language, read-only
 * panel, rendered inside a Shadow DOM root. It only displays the local
 * DocumentSession snapshot and the local AI review outcome; it never sends the
 * document, its fingerprint, session identifiers, or the API key anywhere.
 * The M8 style button is an explicit user action and only sends a type-only
 * Background request.
 *
 * The panel is collapsed by default to a small right-middle "核稿" button so it
 * never blocks the OA page. Toggling collapsed/expanded only changes in-memory
 * UI state: it does not re-read, does not create a new DocumentSession, and
 * never loses the current reading/ready/failed snapshot.
 */

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { describeReadCapacity } from '../wps/read-capacity-message';
import type { DocumentSessionSnapshot } from '../document/document-session';
import type { ChatTurn } from '../review/core/chat';
import { MAX_TEXT_UTF16 } from '../review/gateway/gateway-limits';
import { REVIEW_THINKING_PREVIEW_CHARS } from '../review/messages';
import {
  describeIdleBlock,
  describeStale,
  manualReviewReason,
  revealReviewReason,
  IDLE_SIDEBAR_REVIEW,
  ignoredReviewIssues,
  visibleReviewIssues,
  type SidebarReviewState,
  batchAcceptCandidates,
} from '../review/core/review-ui';
import { ReviewComparison } from './ReviewComparison';
import { copyDiagnosticText, formatDiagnostics, type NumericRevealDiagnostic } from './diagnostics';
import type { LayoutReport } from '../layout/report';
import {
  SIDEBAR_DEFAULT_WIDTH_PX,
  clampSidebarHeight,
  clampSidebarWidth,
  expandedSidebarStyle,
  resolveExpandedSidebarLayout,
  resolveSidebarResizeGeometry,
} from './sidebar-layout';
import {
  SIDEBAR_COLLAPSE_ARIA_LABEL,
  SIDEBAR_COLLAPSE_LABEL,
  SIDEBAR_FLOAT_ARIA_LABEL,
  SIDEBAR_FLOAT_LABEL,
  toggleSidebarPane,
  type SidebarPaneState,
} from './sidebar-state';

const LAYOUT_APPLY_ALIGNMENT_WARNING =
  '若检查显示对齐不符，请手动设置并保存复核。保存后刷新页面再检查，结果更可靠。';

export type SidebarTab = 'review' | 'layout';

/**
 * Live tail of the model's in-flight thinking. Renders only the last
 * REVIEW_THINKING_PREVIEW_CHARS and stays pinned to the bottom unless the
 * reader scrolls away, so long chains never trigger a full-text re-layout.
 */
function ReviewThinkingPreview({ text }: { text: string }) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const stickToBottomRef = useRef(true);
  useEffect(() => {
    const element = preRef.current;
    if (element !== null && stickToBottomRef.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [text]);
  return (
    <pre
      ref={preRef}
      className="docreview-review-thinking"
      onScroll={() => {
        const element = preRef.current;
        if (element === null) return;
        stickToBottomRef.current =
          element.scrollHeight - element.scrollTop - element.clientHeight < 48;
      }}
    >
      {text.slice(-REVIEW_THINKING_PREVIEW_CHARS)}
    </pre>
  );
}

const REVIEW_TAB_ID = 'docreview-tab-review';
const REVIEW_PANEL_ID = 'docreview-panel-review';
const LAYOUT_TAB_ID = 'docreview-tab-layout';
const LAYOUT_PANEL_ID = 'docreview-panel-layout';

function beginPointerDrag(
  event: ReactPointerEvent<HTMLButtonElement>,
  onMove: (event: PointerEvent) => void,
): void {
  event.preventDefault();
  const handle = event.currentTarget;
  const pointerId = event.pointerId;

  try {
    handle.setPointerCapture(pointerId);
  } catch {
    // Pointer capture may be unavailable if the pointer ended during dispatch.
  }

  const removeListeners = (): void => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('pointercancel', finish);
    handle.removeEventListener('lostpointercapture', removeListeners);
  };
  const finish = (): void => {
    removeListeners();
    try {
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
    } catch {
      // A cancelled pointer may already have released capture.
    }
  };

  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('lostpointercapture', removeListeners);
}

function tabForNavigationKey(key: string): SidebarTab | null {
  switch (key) {
    case 'ArrowLeft':
    case 'Home':
      return 'layout';
    case 'ArrowRight':
    case 'End':
      return 'review';
    default:
      return null;
  }
}

export interface SidebarProps {
  onLayoutVisibilityChange?: (visible: boolean) => void;
  layoutPerformance?: OneShotLayoutApplyPerformance | null;
  diagnosticErrors?: { review: string | null; write: string | null; writeStage?: string | null; reveal?: NumericRevealDiagnostic | null };
  runningVersion?: string;
  snapshot: DocumentSessionSnapshot;
  /** Bounded auto-number probe; labels only, never document body. */
  listLabelsMessage?: string | null;
  onRetry: () => void;
  /**
   * Initial pane state. Production always starts collapsed; this seam exists
   * so tests can server-render the expanded panel.
   */
  initialPaneState?: SidebarPaneState;
  /** SSR-only seam for verifying either tab's initial semantic state. */
  initialTab?: SidebarTab;
  /** Whether the user has saved a credential for the active model (local storage). */
  keyPresent?: boolean;
  /**
   * Locally-requested model from the Background's has-key response: the model
   * id this page actually POSTs to (never the model's self-description).
   */
  currentModel?: { id: string; label: string } | null;
  /** Local AI review outcome to render in the expanded panel. */
  review?: SidebarReviewState;
  onStartReview?: () => void;
  /**
   * Accepts a resolved issue. `trusted` mirrors the native event's isTrusted;
   * the coordinator rejects synthetic clicks before any write.
   */
  onToggleAccept?: (candidateIndex: number, trusted: boolean) => void;
  onAcceptAll?: (trusted: boolean) => void;
  onStopAcceptAll?: (trusted: boolean) => void;
  onRevealIssue?: (candidateIndex: number, trusted: boolean) => void;
  /** Toggles in-memory ignore for a resolved issue's candidate index. */
  onToggleIgnore?: (candidateIndex: number) => void;
  chat?: readonly ChatTurn[];
  chatBusy?: boolean;
  chatError?: string | null;
  /**
   * Optional model id echoed by the last successful chat/review (page memory
   * only). Rendered as `接口返回：<id>` only when present.
   */
  servedModel?: string | null;
  onSendChat?: (text: string) => void;
  /** M7 read-only GB/T 9704 layout report (page memory only). */
  layoutReport?: LayoutReport | null;
  layoutLocateMessage?: string | null;
  onLocateLayout?: (anchor: string, trusted: boolean) => void;
  layoutBusy?: boolean;
  layoutError?: string | null;
  onStartLayout?: () => void;
  /** M8 explicit user-triggered paragraph style apply. */
  layoutApplyBusy?: boolean;
  layoutApplyError?: string | null;
  layoutApplyMessage?: string | null;
  /** Shared page-level WPS mutation slot owned by text Accept or layout Apply. */
  mutationOwner?: 'text' | 'layout' | 'reveal' | null;
  onApplyLayout?: (trusted: boolean) => void;
}

function describeError(code: string | null): string {
  const capacity = describeReadCapacity(code);
  if (capacity !== null) return capacity;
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
    default:
      return '读取失败，请重试。';
  }
}

export function Sidebar({
  layoutPerformance,
  diagnosticErrors,
  runningVersion = '未知版本',
  snapshot,
  listLabelsMessage = null,
  onRetry,
  onLayoutVisibilityChange,
  initialPaneState = 'collapsed',
  initialTab = 'layout',
  keyPresent = false,
  currentModel = null,
  review = IDLE_SIDEBAR_REVIEW,
  onStartReview = () => undefined,
  onToggleAccept = () => undefined,
  onAcceptAll = () => undefined,
  onStopAcceptAll = () => undefined,
  onRevealIssue = () => undefined,
  onToggleIgnore = () => undefined,
  chat = [],
  chatBusy = false,
  chatError = null,
  servedModel = null,
  onSendChat = () => undefined,
  layoutReport = null,
  layoutLocateMessage = null,
  onLocateLayout = () => undefined,
  layoutBusy = false,
  layoutError = null,
  onStartLayout = () => undefined,
  layoutApplyBusy = false,
  layoutApplyError = null,
  layoutApplyMessage = null,
  mutationOwner = null,
  onApplyLayout = () => undefined,
}: SidebarProps) {
  const [paneState, setPaneState] = useState<SidebarPaneState>(initialPaneState);
  const [activeTab, setActiveTab] = useState<SidebarTab>(initialTab);
  useEffect(() => {
    onLayoutVisibilityChange?.(paneState !== 'collapsed' && activeTab === 'layout');
    return () => onLayoutVisibilityChange?.(false);
  }, [paneState, activeTab, onLayoutVisibilityChange]);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const [widthPx, setWidthPx] = useState(SIDEBAR_DEFAULT_WIDTH_PX);
  const [heightPx, setHeightPx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isReading = snapshot.status === 'reading';
  const isReady = snapshot.status === 'ready';
  const viewportWidth =
    typeof window === 'undefined' ? SIDEBAR_DEFAULT_WIDTH_PX : window.innerWidth;
  const viewportHeight =
    typeof window === 'undefined' ? 800 : window.innerHeight;
  const availableHeight =
    resolveExpandedSidebarLayout(viewportHeight).availableHeightPx;
  const panelWidth = isFullscreen
    ? clampSidebarWidth(viewportWidth, viewportWidth)
    : clampSidebarWidth(viewportWidth, widthPx);
  const manualHeight =
    heightPx === null ? null : clampSidebarHeight(viewportHeight, heightPx);
  const panelHeight =
    isFullscreen || manualHeight === null ? availableHeight : manualHeight;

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
      style={expandedSidebarStyle(
        panelWidth,
        isFullscreen ? null : manualHeight,
      )}
      role="complementary"
      aria-label="DocReview 核稿助手"
    >
      <button
        type="button"
        className="docreview-resize-handle"
        aria-label="拖动以调整核稿侧栏宽度"
        onPointerDown={(event) => {
          const startX = event.clientX;
          const startWidth = panelWidth;
          beginPointerDrag(event, (moveEvent) => {
            const next = startWidth + (startX - moveEvent.clientX);
            const max =
              typeof window === 'undefined'
                ? next
                : window.innerWidth;
            setIsFullscreen(false);
            setWidthPx(clampSidebarWidth(max, next));
          });
        }}
      />
      <button
        type="button"
        className="docreview-resize-corner"
        aria-label="拖动以同时调整核稿侧栏宽度和高度"
        onPointerDown={(event) => {
          const startClientX = event.clientX;
          const startClientY = event.clientY;
          const startWidthPx = panelWidth;
          const startHeightPx = panelHeight;
          beginPointerDrag(event, (moveEvent) => {
            const geometry = resolveSidebarResizeGeometry({
              viewportWidthPx:
                typeof window === 'undefined'
                  ? startWidthPx
                  : window.innerWidth,
              viewportHeightPx:
                typeof window === 'undefined'
                  ? startHeightPx
                  : window.innerHeight,
              startWidthPx,
              startHeightPx,
              startClientX,
              startClientY,
              clientX: moveEvent.clientX,
              clientY: moveEvent.clientY,
            });
            setIsFullscreen(false);
            setWidthPx(geometry.widthPx);
            setHeightPx(geometry.heightPx);
          });
        }}
      />
      <header className="docreview-header">
        <span className="docreview-title">DocReview 核稿助手 <small className="docreview-version">{runningVersion}</small></span>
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
        </div>
      </header>
      <div className="docreview-common-status" aria-live="polite">
        {isReading && (
          <p className="docreview-status docreview-reading">
            正在只读读取当前文档正文…
          </p>
        )}
        {isReady && (
          <p className="docreview-status docreview-ready">
            已只读读取正文（{snapshot.charCount} 个字符）
          </p>
        )}
        {isReady && listLabelsMessage !== null && listLabelsMessage.length > 0 && (
          <p className="docreview-status docreview-ready">{listLabelsMessage}</p>
        )}
        {snapshot.status === 'failed' && (
          <p className="docreview-status docreview-failed">
            {describeError(snapshot.errorCode)}
          </p>
        )}
      </div>
      <div className="docreview-tabs" role="tablist" aria-label="核稿助手功能">
        <button
          type="button"
          id={LAYOUT_TAB_ID}
          className={
            activeTab === 'layout'
              ? 'docreview-tab docreview-tab-active'
              : 'docreview-tab'
          }
          role="tab"
          aria-selected={activeTab === 'layout'}
          aria-controls={LAYOUT_PANEL_ID}
          tabIndex={activeTab === 'layout' ? 0 : -1}
          onClick={() => setActiveTab('layout')}
          onKeyDown={(event) => {
            const nextTab = tabForNavigationKey(event.key);
            if (nextTab === null) return;
            event.preventDefault();
            setActiveTab(nextTab);
            const nextId = nextTab === 'review' ? REVIEW_TAB_ID : LAYOUT_TAB_ID;
            event.currentTarget.parentElement
              ?.querySelector<HTMLButtonElement>(`#${nextId}`)
              ?.focus();
          }}
        >
          格式检查
        </button>
        <button
          type="button"
          id={REVIEW_TAB_ID}
          className={
            activeTab === 'review'
              ? 'docreview-tab docreview-tab-active'
              : 'docreview-tab'
          }
          role="tab"
          aria-selected={activeTab === 'review'}
          aria-controls={REVIEW_PANEL_ID}
          tabIndex={activeTab === 'review' ? 0 : -1}
          onClick={() => setActiveTab('review')}
          onKeyDown={(event) => {
            const nextTab = tabForNavigationKey(event.key);
            if (nextTab === null) return;
            event.preventDefault();
            setActiveTab(nextTab);
            const nextId = nextTab === 'review' ? REVIEW_TAB_ID : LAYOUT_TAB_ID;
            event.currentTarget.parentElement
              ?.querySelector<HTMLButtonElement>(`#${nextId}`)
              ?.focus();
          }}
        >
          AI 核稿
        </button>
      </div>
      <div className="docreview-panels">
        <section
          id={REVIEW_PANEL_ID}
          className="docreview-tabpanel docreview-ai-panel"
          role="tabpanel"
          aria-labelledby={REVIEW_TAB_ID}
          hidden={activeTab !== 'review'}
        >
          <div className="docreview-body">
            {isReady && (
              <>
                {snapshot.preview !== null && (
                  <details className="docreview-preview">
                    <summary className="docreview-preview-label">正文预览<span>展开查看已读取内容</span></summary>
                    <p className="docreview-preview-text">{snapshot.preview}</p>
                  </details>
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
                  onAcceptAll={onAcceptAll}
                  onStopAcceptAll={onStopAcceptAll}
                  onRevealIssue={onRevealIssue}
                  onToggleIgnore={onToggleIgnore}
                  mutationOwner={mutationOwner}
                />
                {review.timing != null && <ReviewTimingDetails timing={review.timing} />}
              </>
            )}
          </div>
          <ChatPanel
            keyPresent={keyPresent}
            currentModel={currentModel}
            chat={chat}
            chatBusy={chatBusy}
            chatError={chatError}
            servedModel={servedModel}
            onSendChat={onSendChat}
          />
        </section>
        <section
          id={LAYOUT_PANEL_ID}
          className="docreview-tabpanel docreview-layout-panel"
          role="tabpanel"
          aria-labelledby={LAYOUT_TAB_ID}
          hidden={activeTab !== 'layout'}
        >
          <div className="docreview-body">
            {isReady && (
              <LayoutSection
                report={layoutReport}
                locateMessage={layoutLocateMessage}
                onLocate={onLocateLayout}
                busy={layoutBusy}
                error={layoutError}
                onStartLayout={onStartLayout}
                applyBusy={layoutApplyBusy}
                applyError={layoutApplyError}
                applyMessage={layoutApplyMessage}
                mutationOwner={mutationOwner}
                writeLocked={review.writeLocked === true}
                onApplyLayout={onApplyLayout}
              />
            )}
          </div>
        </section>
      </div>
      <footer className="docreview-footer">
        <button type="button" onClick={onRetry} disabled={mutationOwner !== null}>
          重新读取
        </button>
        <button type="button" disabled={copyStatus === 'copying'} onClick={(event) => {
          const container = event.currentTarget.parentElement;
          if (container === null) return;
          setCopyStatus('copying');
          const text = formatDiagnostics({ version: runningVersion, snapshot, review,
            reviewError: diagnosticErrors?.review, writeError: diagnosticErrors?.write,
            writeStage: diagnosticErrors?.writeStage,
            reveal: diagnosticErrors?.reveal,
            layoutPerformance, layoutBusy, layoutApplyBusy, layoutFailed: layoutError !== null || layoutApplyError !== null });
          void copyDiagnosticText(text, container).then((copied) => setCopyStatus(copied ? 'copied' : 'failed'));
        }}>一键复制诊断信息</button>
        <span className="docreview-copy-status" role="status">
          {copyStatus === 'copied' ? '已复制，不含正文或密钥' : copyStatus === 'failed' ? '复制失败，请检查浏览器剪贴板权限后重试' : copyStatus === 'copying' ? '正在复制…' : ''}
        </span>
        <p className="docreview-note">
          {activeTab === 'review'
            ? '点击建议可跳到公文原文（不改字）。接受会改正文中的这一处文字，不会保存或提交。对话只讨论、不会改公文。'
            : '版式检查不调用模型；套用标准格式会改当前编辑内容，但不会保存或提交。'}
        </p>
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
  onAcceptAll,
  onStopAcceptAll,
  onRevealIssue,
  onToggleIgnore,
  mutationOwner,
}: {
  snapshot: DocumentSessionSnapshot;
  keyPresent: boolean;
  review: SidebarReviewState;
  onStartReview: () => void;
  onToggleAccept: (candidateIndex: number, trusted: boolean) => void;
  onAcceptAll: (trusted: boolean) => void;
  onStopAcceptAll: (trusted: boolean) => void;
  onRevealIssue: (candidateIndex: number, trusted: boolean) => void;
  onToggleIgnore: (candidateIndex: number) => void;
  mutationOwner: 'text' | 'layout' | 'reveal' | null;
}) {
  const textLength = snapshot.normalizedText?.length ?? null;

  if (review.status === 'requesting') {
    const thinking = review.thinkingPreview?.trim() ?? '';
    const answerStarted = review.thinkingAnswerStarted === true;
    const phase = answerStarted
      ? '思考完成，正在生成核稿结果…'
      : '正在请求 AI 核稿…';
    return (
      <div className="docreview-review-requesting">
        <p className="docreview-review-status docreview-review-pending">{phase}</p>
        {!answerStarted && thinking.length > 0 ? (
          <ReviewThinkingPreview text={thinking} />
        ) : null}
      </div>
    );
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
        {review.message ?? '当前模型暂时无法完成核稿，请稍后重试。'}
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
    return (
      <ReviewResults
        review={review}
        onToggleAccept={onToggleAccept}
        onAcceptAll={onAcceptAll}
        onStopAcceptAll={onStopAcceptAll}
        onRevealIssue={onRevealIssue}
        onToggleIgnore={onToggleIgnore}
        mutationOwner={mutationOwner}
      />
    );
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
  onAcceptAll,
  onStopAcceptAll,
  onRevealIssue,
  onToggleIgnore,
  mutationOwner,
}: {
  review: SidebarReviewState;
  onToggleAccept: (candidateIndex: number, trusted: boolean) => void;
  onAcceptAll: (trusted: boolean) => void;
  onStopAcceptAll: (trusted: boolean) => void;
  onRevealIssue: (candidateIndex: number, trusted: boolean) => void;
  onToggleIgnore: (candidateIndex: number) => void;
  mutationOwner: 'text' | 'layout' | 'reveal' | null;
}) {
  const [openedIgnored, setOpenedIgnored] = useState<readonly number[]>([]);
  const pending = visibleReviewIssues(review.issues, review.ignored);
  const ignored = ignoredReviewIssues(review.issues, review.ignored);
  const safeCount = batchAcceptCandidates(review).length;
  const batch = review.batch;
  const batchRunning = batch?.status === 'running' || batch?.status === 'stopping';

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
        发现 {pending.filter((issue) => !review.accepted.includes(issue.candidateIndex)).length} 处待处理建议（按正文顺序）
        {ignored.length > 0 ? `（已忽略 ${ignored.length} 条，可展开）` : ''}
      </p>
      {review.revealMessage !== undefined && review.revealMessage !== null && (
        <p className="docreview-review-status docreview-review-write">
          {review.revealMessage}
        </p>
      )}
      {pending.length > 0 && (
          <section className="docreview-issue-group">
            <div className="docreview-batch-actions">
              <button type="button" className="docreview-review-start"
                disabled={safeCount === 0 || batchRunning || mutationOwner !== null || review.writeLocked === true || review.writeStatus === 'writing'}
                onClick={(event) => onAcceptAll(event.nativeEvent.isTrusted)}>
                一键接受修订（{safeCount}）
              </button>
              {batchRunning && <button type="button" className="docreview-issue-btn"
                disabled={batch?.status === 'stopping'} onClick={(event) => onStopAcceptAll(event.nativeEvent.isTrusted)}>
                {batch?.status === 'stopping' ? '正在停止…' : '停止后续写入'}
              </button>}
            </div>
            {batch !== undefined && batch !== null ? <p role="status" className="docreview-batch-status">
              {batch.status === 'complete' ? '批量处理完成' : batchRunning ? '批量处理中' : batch.status === 'failed' ? '批量处理已中止，请查看写入提示' : '批量处理已停止'}：已确认写入 {batch.completed} / {batch.total} 处，{batch.total - batch.completed} 处未完成；{batch.manual} 处需手动核对。
            </p> : <p className="docreview-batch-status">逐条复核后写入，需手动处理的建议自动跳过；写入失败即停止。</p>}
            <h3 className="docreview-issue-group-title">
              按正文顺序
              <span className="docreview-issue-group-count">{pending.length}</span>
              <span className="docreview-review-progress">已写入 {review.accepted.length} 处</span>
            </h3>
            <p className="docreview-diff-legend"><span>红色删除线：原有内容</span><span>绿色下划线：新增内容</span><span>· 表示改动的空格</span></p>
            <ul className="docreview-issue-list">
              {pending.map((issue, index) => {
                const isAccepted = review.accepted.includes(issue.candidateIndex);
                const manualReason = manualReviewReason(issue);
                const revealReason = revealReviewReason(issue);
                const acceptDisabled =
                  isAccepted ||
                  manualReason !== null ||
                  review.writeLocked === true ||
                  review.writeStatus === 'writing' ||
                  mutationOwner !== null;
                const acceptLabel = isAccepted
                  ? '已写入公文'
                  : manualReason !== null
                    ? '需手动处理'
                    : review.writeStatus === 'writing'
                      ? '写入中…'
                      : mutationOwner === 'reveal'
                        ? '定位中…'
                        : issue.members !== undefined
                          ? '接受本段全部修改'
                          : '接受';
                return (
                  <li key={issue.candidateIndex} className="docreview-issue" data-accepted={isAccepted || undefined}>
                    <button
                      type="button"
                      className="docreview-issue-locate"
                      disabled={revealReason !== null || isAccepted || review.writeStatus === 'writing' || mutationOwner !== null}
                      onClick={(event) =>
                        onRevealIssue(
                          issue.candidateIndex,
                          event.nativeEvent.isTrusted,
                        )
                      }
                    >
                      <IssueBody issue={issue} ordinal={index + 1} />
                      {revealReason === null && (
                        <p className="docreview-issue-locate-hint">点击查看公文中的原文</p>
                      )}
                    </button>
                    {manualReason !== null && (
                      <p className="docreview-issue-manual">{manualReason}</p>
                    )}
                    {manualReason === null && issue.boundaryReview === true && (
                      <p className="docreview-note">涉及段落边界：接受前将复核段落结构和格式；通过后自动写入。</p>
                    )}
                    <div className="docreview-issue-actions">
                      <button
                        type="button"
                        className={isAccepted ? 'docreview-issue-btn active' : 'docreview-issue-btn docreview-issue-accept'}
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
                        disabled={review.writeStatus === 'writing' || mutationOwner !== null}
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
        )}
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

function ReviewTimingDetails({ timing }: { timing: NonNullable<SidebarReviewState['timing']> }) {
  const duration = (ms: number | null | undefined): string => ms == null ? '未取得' : `${(ms / 1000).toFixed(2)} 秒`;
  const { provider: p } = timing;
  return <details className="docreview-diagnostics">
    <summary>核稿耗时与用量{timing.finished ? '（本次完成记录）' : '（当前已记录阶段）'}</summary>
    <dl>
      {timing.usage && <>
        <dt>请求输出预算（含思考）</dt><dd>{timing.usage.requestedTokens ?? '由服务管理'}</dd>
        <dt>输入 tokens</dt><dd>{timing.usage.inputTokens ?? '接口未提供'}</dd>
        <dt>输出 tokens（含思考）</dt><dd>{timing.usage.outputTokens ?? '接口未提供'}</dd>
        <dt>其中思考 tokens</dt><dd>{timing.usage.reasoningTokens ?? '接口未提供'}</dd>
        <dt>结束原因</dt><dd>{FINISH_LABELS[timing.usage.finish]}</dd>
      </>}
      <dt>整体{timing.finished ? '耗时' : '已等待'}</dt><dd>{duration(timing.totalMs)}</dd>
      <dt>准备正文与编号</dt><dd>{duration(timing.preparationMs)}</dd>
      <dt>请求到后台回执</dt><dd>{duration(timing.roundTripMs)}</dd>
      <dt>首个网络数据（流式）</dt><dd>{duration(p['first-data'])}</dd>
      <dt>开始生成答案（流式）</dt><dd>{duration(p.answer)}</dd>
      <dt>网络请求完成</dt><dd>{duration(p.response)}</dd>
      <dt>后台解析与校验</dt><dd>{duration(p.parsed == null || p.response == null ? null : Math.max(0, p.parsed - p.response))}</dd>
      <dt>本地定位、分组与来源核对</dt><dd>{duration(timing.localMs)}</dd>
    </dl>
    <p>网络阶段从模型请求发出起计时，包含网络及服务端等待；非流式接口不提供首数据与答案开始时间。界面绘制须用浏览器性能工具单独测量。仅本页内存记录。</p>
  </details>;
}

function IssueBody({
  issue,
  hideTitle = false,
  hideMeta = false,
  ordinal,
}: {
  issue: SidebarReviewState['issues'][number];
  ordinal?: number;
  hideTitle?: boolean;
  hideMeta?: boolean;
}) {
  return (
    <>
      {hideMeta ? null : hideTitle ? (
        <p className="docreview-issue-basis">{issue.basis}</p>
      ) : (
        <p className="docreview-issue-title">
          {ordinal !== undefined && <span className="docreview-issue-index">{ordinal}.</span>}
          <span>
            {issue.title}
            <span className="docreview-issue-basis">{issue.basis}</span>
          </span>
        </p>
      )}
      <ReviewComparison original={issue.originalText} suggested={issue.suggestedText} />
      {(issue.contextRefreshCount ?? 0) > 0 && <p className="docreview-note">引用上下文已同步前面确认的修订，本条拟修改内容不变。</p>}
      <div className="docreview-explanation-box">
        <span className="docreview-issue-label">AI 说明</span>
        <p className="docreview-issue-explanation">{issue.explanation}</p>
      </div>
      {issue.sourceEvidence !== undefined && <details className="docreview-diagnostics">
        <summary>来源核对（本地读取）</summary>
        <p>核稿时匹配 {issue.sourceEvidence.initial.matches} 处
          {issue.sourceEvidence.initial.line === null ? '' : `，第 ${issue.sourceEvidence.initial.line} 行，距读取末尾 ${issue.sourceEvidence.initial.tail} 字`}。</p>
        <p>最近核对：{issue.sourceEvidence.stage === 'review' ? '核稿呈现' : issue.sourceEvidence.stage === 'accept' ? '写入前' : issue.sourceEvidence.stage === 'verified-write' ? '已确认写入后（核对旧原文）' : '定位前'}；匹配 {issue.sourceEvidence.current.matches} 处，读取 {issue.sourceEvidence.current.chars} 字。</p>
        <p>{issue.sourceEvidence.initial.matches === 0 ? '核稿时未找到模型摘录，不能据此认定正文有问题。' : issue.sourceEvidence.current.matches === 0 ? '核稿时曾匹配，本次已找不到；可能是后续修订或读取结果差异。' : '这些是读取文本中的位置，不等同于页面上的可见位置。'}</p>
      </details>}
      {issue.members !== undefined && (
        <div className="docreview-issue-details">
          {issue.members.map((member, index) => (
            <div key={member.candidateIndex}>
              <p className="docreview-issue-explanation">
                {index + 1}. {member.title}：{member.explanation}
              </p>
              <p className="docreview-issue-basis">{member.basis}</p>
              {issue.manualReason !== undefined && (
                <ReviewComparison original={member.originalText} suggested={member.suggestedText} />
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function LayoutSection({
  report,
  locateMessage,
  onLocate,
  busy,
  error,
  onStartLayout,
  applyBusy,
  applyError,
  applyMessage,
  mutationOwner,
  writeLocked,
  onApplyLayout,
}: {
  report: LayoutReport | null;
  locateMessage: string | null;
  onLocate: (anchor: string, trusted: boolean) => void;
  busy: boolean;
  error: string | null;
  onStartLayout: () => void;
  applyBusy: boolean;
  applyError: string | null;
  applyMessage: string | null;
  mutationOwner: 'text' | 'layout' | 'reveal' | null;
  writeLocked: boolean;
  onApplyLayout: (trusted: boolean) => void;
}) {
  const anchors = new Map<number, string>();
  for (const item of report?.items ?? []) if (item.source === 'live-editor')
    for (const detail of item.details ?? []) if (detail.anchor) anchors.set(detail.paragraph, detail.anchor);
  return (
    <section className="docreview-layout" aria-label="公文版式检查">
      <p className="docreview-layout-title">公文版式检查</p>
      {locateMessage && <p role="status" className="docreview-layout-status">{locateMessage}</p>}
      {error !== null && (
        <p className="docreview-layout-status docreview-layout-error">{error}</p>
      )}
      {applyError !== null && (
        <p className="docreview-layout-status docreview-layout-error">{applyError}</p>
      )}
      {applyMessage !== null && (
        <p className="docreview-layout-status docreview-layout-apply-message">
          {applyMessage} {LAYOUT_APPLY_ALIGNMENT_WARNING}
        </p>
      )}
      {report === null ? (
        <div className="docreview-layout-actions">
          <button
            type="button"
            className="docreview-layout-start"
            disabled={busy || applyBusy}
            onClick={onStartLayout}
          >
            {busy ? '正在检查版式…' : '检查版式'}
          </button>
          <button
            type="button"
            className="docreview-layout-start docreview-layout-apply"
            disabled={applyBusy || busy || mutationOwner !== null || writeLocked}
            onClick={(event) => onApplyLayout(event.nativeEvent.isTrusted)}
          >
            {applyBusy ? '正在套用标准格式…' : '套用标准格式'}
          </button>
        </div>
      ) : (
        <div className="docreview-layout-report">
          <p className="docreview-layout-status">
            依据 {report.templateVersion}（单位：{layoutUnitLabel(report.unit)}）
          </p>
          <ul className="docreview-layout-list">
            {report.items.map((item) => (
              <li key={item.id} className="docreview-layout-item">
                <p className="docreview-layout-item-name">
                  {item.label}
                  <span className={`docreview-layout-item-badge docreview-layout-${item.status}`}>
                    {layoutStatusLabel(item.status)}
                  </span>
                  {item.source === 'live-editor' && (<span className="docreview-layout-source">当前编辑器 · 尚未核对保存结果</span>)}
                  {item.source === 'saved-docx' && (
                    <span className="docreview-layout-source">基于已保存正文</span>
                  )}
                </p>
                <p className="docreview-layout-item-values">
                  {item.observed === null
                    ? `标准 ${item.expected}（${layoutStatusLabel(item.status)}）`
                    : `当前 ${item.observed} → 标准 ${item.expected}`}
                </p>
                {item.details && item.details.length > 0 && (<details className="docreview-layout-details">
                  <summary>查看段落明细（最多 30 段，优先显示异常）</summary>
                  <ul>{item.details.map(detail => <li key={detail.paragraph}>
                    <strong>第 {detail.paragraph} 段 · {layoutStatusLabel(detail.status)}</strong>
                    <p>实际：{detail.observed}</p><p>目标：{detail.expected}</p>
                    {item.source === 'live-editor' && anchors.has(detail.paragraph) && <button type="button"
                      disabled={busy || applyBusy || mutationOwner !== null}
                      onClick={event => onLocate(anchors.get(detail.paragraph)!, event.nativeEvent.isTrusted)}>定位段落</button>}
                  </li>)}</ul>
                  <p>空段落定位会选中相邻文字；原文重复或变化时会停止定位。</p>
                </details>)}
                {item.observed === null && item.reason !== undefined && (
                  <p className="docreview-layout-item-reason">
                    {layoutReasonLabel(item.reason)}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="docreview-layout-actions">
            <button
              type="button"
              className="docreview-layout-start"
              disabled={busy || applyBusy}
              onClick={onStartLayout}
            >
              {busy ? '正在检查版式…' : '重新检查'}
            </button>
            <button
              type="button"
              className="docreview-layout-start docreview-layout-apply"
              disabled={applyBusy || busy || mutationOwner !== null || writeLocked}
              onClick={(event) => onApplyLayout(event.nativeEvent.isTrusted)}
            >
              {applyBusy ? '正在套用标准格式…' : '套用标准格式'}
            </button>
          </div>
        </div>
      )}
      <p className="docreview-layout-note">
        版式检查只读，不会改公文，也不会调用模型。套用标准格式会修改当前编辑内容，但不会保存或提交；标有“当前编辑器”的项目会在此面板可见时自动复查，静止时最多间隔 20 秒；标有“基于已保存正文”的项目需保存后刷新页面重新检查。
        {report?.truncated === true ? ' 文档较长，本次仅检查前10000段。' : ''}
      </p>
    </section>
  );
}

function layoutStatusLabel(status: string): string {
  switch (status) {
    case 'match':
      return '符合';
    case 'mismatch':
      return '不符合';
    default:
      return '未检查';
  }
}

function layoutUnitLabel(unit: string): string {
  switch (unit) {
    case 'mm':
      return '毫米';
    case 'pt':
      return '磅';
    case 'twips':
      return '缇';
    case 'px':
      return '像素';
    default:
      return '未知';
  }
}

function layoutReasonLabel(reason: string | undefined): string {
  switch (reason) {
    case 'not-probed':
      return '本切片未探测，显示未检查';
    case 'unit-unknown':
      return '单位无法判定，显示未检查';
    case 'api-unsupported':
      return 'WPS 未提供该属性，显示未检查';
    case 'not-number':
      return '读数异常，显示未检查';
    case 'fileid-not-found':
      return '未找到 OA 文件编号，显示未检查';
    case 'not-docx':
      return 'OA 文件不是可解析的 docx，显示未检查';
    case 'timeout':
      return '读取已超时，显示未检查';
    case 'too-large':
      return '文件超过读取上限，显示未检查';
    case 'network':
      return 'OA 文件读取失败，显示未检查';
    case 'archive-invalid':
      return 'docx 压缩包结构异常，显示未检查';
    case 'unsupported-compression':
      return 'docx 压缩方式不支持，显示未检查';
    case 'decompression-failed':
      return 'docx 解压失败，显示未检查';
    case 'document-missing':
      return 'docx 缺少正文文件，显示未检查';
    case 'xml-too-large':
      return '正文 XML 超过读取上限，显示未检查';
    case 'xml-invalid':
      return '正文 XML 结构异常，显示未检查';
    case 'truncated':
      return '文档较长，结果不完整，显示未检查';
    default:
      return /^http-\d{3}$/u.test(reason ?? '')
        ? 'OA 文件下载返回错误，显示未检查'
        : '未检查';
  }
}

function ChatPanel({
  keyPresent,
  currentModel,
  chat,
  chatBusy,
  chatError,
  servedModel,
  onSendChat,
}: {
  keyPresent: boolean;
  currentModel: { id: string; label: string } | null;
  chat: readonly ChatTurn[];
  chatBusy: boolean;
  chatError: string | null;
  servedModel: string | null;
  onSendChat: (text: string) => void;
}) {
  const [draft, setDraft] = useState('');
  return (
    <section className="docreview-chat" aria-label="与 AI 讨论建议">
      <p className="docreview-chat-title">与 AI 讨论</p>
      {currentModel !== null && (
        <p className="docreview-chat-model">
          当前请求：{currentModel.label}（{currentModel.id}）
        </p>
      )}
      {servedModel !== null && servedModel !== undefined && (
        <p className="docreview-chat-model">接口返回：{servedModel}</p>
      )}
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
