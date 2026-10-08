import type { OneShotLayoutApplyPerformance } from '../wps/one-shot-layout-apply';
/**
 * M2 核稿 UI: a low-obstruction launcher plus a plain-language panel, rendered
 * inside a Shadow DOM root. It only displays the local DocumentSession
 * snapshot and the local AI review outcome; it never sends the document, its
 * fingerprint, session identifiers, or the API key anywhere. Layout apply is
 * an explicit user action and only sends a type-only Background request.
 *
 * The panel is collapsed by default to a small right-middle "核稿" button so it
 * never blocks the OA page. Toggling collapsed/expanded only changes in-memory
 * UI state: it does not re-read, does not create a new DocumentSession, and
 * never loses the current reading/ready/failed snapshot.
 *
 * Technical details (codes, counts, timings, source evidence) are not shown
 * here; they are available through 一键复制诊断信息.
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
  displayManualReason,
  revealReviewReason,
  IDLE_SIDEBAR_REVIEW,
  ignoredReviewIssues,
  visibleReviewIssues,
  type SidebarReviewState,
  batchAcceptCandidates,
} from '../review/core/review-ui';
import { ReviewComparison } from './ReviewComparison';
import {
  copyDiagnosticText,
  formatDiagnostics,
  type DiagnosticExtras,
  type ModelRequests,
  type NumericRevealDiagnostic,
} from './diagnostics';
import type { LayoutReport } from '../layout/report';
import { buildLayoutView, type LayoutViewItem } from './layout-view';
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
      aria-label="AI 思考过程"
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
  /** Technical details moved out of the visible text; copied only as allowlisted values. */
  diagnosticExtras?: DiagnosticExtras;
  runningVersion?: string;
  snapshot: DocumentSessionSnapshot;
  /** Bounded auto-number status; labels only, never document body. */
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
   * only). Copied into diagnostics; not shown as text.
   */
  /** Models of the latest review and chat requests, for diagnostics only. */
  modelRequests?: ModelRequests | null;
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
      return '没有找到公文编辑器，请打开公文编辑页面后点击「重新读取」。';
    case 'api-unsupported':
      return '暂时读取不到公文内容，请确认公文已打开后点击「重新读取」。';
    case 'not-string':
      return '读取到的内容异常，请点击「重新读取」。';
    case 'text-too-large':
      return '公文过长，暂不支持读取。';
    case 'ambiguous-source':
      return '页面上有多个公文编辑器，无法确定读取哪一个。请只打开一份公文后重试。';
    case 'timeout':
      return '读取超时，请点击「重新读取」。';
    case 'document-changed':
      return '公文状态已变化，请点击「重新读取」。';
    default:
      return '读取失败，请点击「重新读取」。';
  }
}

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

export function Sidebar({
  layoutPerformance,
  diagnosticErrors,
  diagnosticExtras,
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
  modelRequests = null,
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
            正在读取公文…
          </p>
        )}
        {isReady && (
          <p className="docreview-status docreview-ready">
            已读取公文，共 {snapshot.charCount} 字
          </p>
        )}
        {isReady && listLabelsMessage !== null && listLabelsMessage.length > 0 && (
          <p className="docreview-status docreview-status-note">{listLabelsMessage}</p>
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
                {snapshot.preview !== null && (
                  <details className="docreview-preview">
                    <summary className="docreview-preview-label">查看读取的正文</summary>
                    <p className="docreview-preview-text">{snapshot.preview}</p>
                  </details>
                )}
              </>
            )}
          </div>
          <ChatPanel
            keyPresent={keyPresent}
            currentModel={currentModel}
            chat={chat}
            chatBusy={chatBusy}
            chatError={chatError}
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
            layoutPerformance, layoutBusy, layoutApplyBusy, layoutFailed: layoutError !== null || layoutApplyError !== null,
            layoutReport, currentModel, modelRequests, extras: diagnosticExtras });
          void copyDiagnosticText(text, container).then((copied) => setCopyStatus(copied ? 'copied' : 'failed'));
        }}>一键复制诊断信息</button>
        <span className="docreview-copy-status" role="status">
          {copyStatus === 'copied' ? '已复制（不含正文和密钥），可发给技术支持' : copyStatus === 'failed' ? '复制失败，请检查浏览器的剪贴板权限后重试' : copyStatus === 'copying' ? '正在复制…' : ''}
        </span>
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
    return (
      <div className="docreview-review-requesting">
        <p className="docreview-review-status docreview-review-pending">
          {answerStarted ? 'AI 正在整理核稿结果…' : 'AI 正在核稿，请稍候…'}
        </p>
        {!answerStarted && thinking.length > 0 ? (
          <ReviewThinkingPreview text={thinking} />
        ) : null}
      </div>
    );
  }
  if (review.status === 'validating') {
    return (
      <p className="docreview-review-status docreview-review-pending">
        正在整理核稿结果…
      </p>
    );
  }
  if (review.status === 'failed') {
    return (
      <div className="docreview-review-actions">
        <p className="docreview-review-status docreview-review-failed">
          {review.message ?? '核稿未完成，请稍后重试。'}
        </p>
        <button type="button" className="docreview-review-start" onClick={onStartReview}>
          重新核稿
        </button>
      </div>
    );
  }
  if (review.status === 'stale') {
    return (
      <div className="docreview-review-actions">
        <p className="docreview-review-status docreview-review-failed">
          {review.message ?? describeStale()}
        </p>
        <button type="button" className="docreview-review-start" onClick={onStartReview}>
          重新核稿
        </button>
      </div>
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
      <p className="docreview-review-intro">AI 会检查错别字、漏字、语病和标点等问题，并给出修改建议。</p>
      <button type="button" className="docreview-review-start" onClick={onStartReview}>
        开始核稿
      </button>
    </div>
  );
}

function batchStatusText(batch: NonNullable<SidebarReviewState['batch']>): string {
  const left = batch.total - batch.completed;
  const manual = batch.manual > 0 ? `；${batch.manual} 条需手动处理` : '';
  switch (batch.status) {
    case 'running':
    case 'stopping':
      return `正在逐条修改：已完成 ${batch.completed} / ${batch.total} 处`;
    case 'complete':
      return `已完成：成功修改 ${batch.completed} 处${manual}。`;
    case 'failed':
      return `已中止：成功修改 ${batch.completed} 处，${left} 处未修改，请查看上方提示${manual}。`;
    case 'stopped':
      return `已停止：成功修改 ${batch.completed} 处，${left} 处未修改${manual}。`;
  }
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
  const remaining = pending.filter((issue) => !review.accepted.includes(issue.candidateIndex)).length;
  const elapsed = review.timing?.finished === true && review.timing.totalMs !== null
    ? `本次核稿用时 ${formatDuration(review.timing.totalMs)}。` : '';

  if (review.issues.length === 0) {
    return (
      <div className="docreview-review-result">
        <p className="docreview-review-summary">未发现需要修改的问题。</p>
        {elapsed && <p className="docreview-review-note">{elapsed}</p>}
      </div>
    );
  }

  const counts = [
    review.accepted.length > 0 ? `已修改 ${review.accepted.length} 条` : '',
    ignored.length > 0 ? `已忽略 ${ignored.length} 条` : '',
  ].filter(Boolean).join('，');

  return (
    <div className="docreview-review-result">
      <p className="docreview-review-summary">
        {remaining > 0 ? `发现 ${remaining} 条修改建议` : '建议已全部处理'}
        {counts && <span className="docreview-review-summary-sub">（{counts}）</span>}
      </p>
      <p className="docreview-review-note">
        建议按正文顺序排列，点击建议可定位到原文。接受会直接修改公文，但不会自动保存，请核对后在 OA 中保存。{elapsed}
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
                一键接受（{safeCount} 条）
              </button>
              {batchRunning && <button type="button" className="docreview-issue-btn"
                disabled={batch?.status === 'stopping'} onClick={(event) => onStopAcceptAll(event.nativeEvent.isTrusted)}>
                {batch?.status === 'stopping' ? '正在停止…' : '停止'}
              </button>}
            </div>
            {batch !== undefined && batch !== null ? <p role="status" className="docreview-batch-status">
              {batchStatusText(batch)}
            </p> : <p className="docreview-batch-status">会逐条修改公文；需要手动处理的建议会跳过，出错时自动停止。</p>}
            <p className="docreview-diff-legend"><span>红色删除线：删去的文字</span><span>绿色下划线：新增的文字</span><span>“·”表示空格</span></p>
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
                  ? '已修改'
                  : manualReason !== null
                    ? '需手动处理'
                    : review.writeStatus === 'writing'
                      ? '正在修改…'
                      : mutationOwner === 'reveal'
                        ? '定位中…'
                        : issue.members !== undefined
                          ? '接受本段修改'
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
                      {revealReason === null && !isAccepted && (
                        <p className="docreview-issue-locate-hint">点击定位到原文</p>
                      )}
                    </button>
                    {/* A plain reminder is already explained next to its quote. */}
                    {manualReason !== null && !(issue.originalText === issue.suggestedText && issue.manualReason === undefined) && (
                      <p className="docreview-issue-manual">{displayManualReason(manualReason)}</p>
                    )}
                    {manualReason === null && issue.boundaryReview === true && (
                      <p className="docreview-note">这条修改涉及分段，接受前会先检查段落格式。</p>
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

function IssueBody({
  issue,
  hideTitle = false,
  ordinal,
}: {
  issue: SidebarReviewState['issues'][number];
  ordinal?: number;
  hideTitle?: boolean;
}) {
  return (
    <>
      {hideTitle ? (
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
      <div className="docreview-explanation-box">
        <span className="docreview-issue-label">说明</span>
        <p className="docreview-issue-explanation">{issue.explanation}</p>
      </div>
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

const LAYOUT_STATUS_LABELS: Readonly<Record<string, string>> = {
  mismatch: '需调整',
  unchecked: '需确认',
  match: '符合',
};

function LayoutItem({
  item,
  locateDisabled,
  onLocate,
}: {
  item: LayoutViewItem;
  locateDisabled: boolean;
  onLocate: (anchor: string, trusted: boolean) => void;
}) {
  return (
    <li className="docreview-layout-item" data-status={item.status}>
      <p className="docreview-layout-item-name">
        <span>{item.label}</span>
        <span className={`docreview-layout-item-badge docreview-layout-${item.status}`}>
          {LAYOUT_STATUS_LABELS[item.status]}
        </span>
      </p>
      {item.problem !== null && <p className="docreview-layout-item-problem">{item.problem}</p>}
      {item.current !== null && <p className="docreview-layout-item-values">当前：{item.current}</p>}
      {item.expected !== null && <p className="docreview-layout-item-values">应为：{item.expected}</p>}
      {item.rows.length > 0 && (
        <details className="docreview-layout-details">
          <summary>查看段落（{item.rows.length}）</summary>
          <ul>
            {item.rows.map(row => (
              <li key={row.paragraph}>
                <span>第 {row.paragraph} 段：当前 {row.observed}，应为 {row.expected}</span>
                {row.anchor !== undefined && (
                  <button
                    type="button"
                    disabled={locateDisabled}
                    onClick={event => onLocate(row.anchor!, event.nativeEvent.isTrusted)}
                  >
                    定位
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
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
  const view = report === null ? null : buildLayoutView(report);
  const locateDisabled = busy || applyBusy || mutationOwner !== null;
  const tone = view === null ? 'idle' : view.problems.length > 0 ? 'problem' : view.uncertain.length > 0 ? 'uncertain' : 'ok';
  return (
    <section className="docreview-layout" aria-label="格式检查">
      {view === null ? (
        <p className="docreview-layout-intro">按 GB/T 9704-2012《党政机关公文格式》检查纸张、页边距、字体、字号、行距和缩进等格式。</p>
      ) : (
        <div className={`docreview-layout-summary docreview-layout-summary-${tone}`} role="status">
          <p className="docreview-layout-summary-title">{view.summary}</p>
          {view.nextStep !== null && <p className="docreview-layout-next">{view.nextStep}</p>}
        </div>
      )}
      <div className="docreview-layout-actions">
        <button
          type="button"
          className={view === null ? 'docreview-layout-start' : 'docreview-layout-start docreview-layout-secondary'}
          disabled={busy || applyBusy}
          onClick={onStartLayout}
        >
          {busy ? '正在检查…' : view === null ? '开始检查' : '重新检查'}
        </button>
        <button
          type="button"
          className="docreview-layout-start docreview-layout-apply"
          disabled={applyBusy || busy || mutationOwner !== null || writeLocked}
          onClick={(event) => onApplyLayout(event.nativeEvent.isTrusted)}
        >
          {applyBusy ? '正在套用…' : '套用标准格式'}
        </button>
      </div>
      {locateMessage && <p role="status" className="docreview-layout-status">{locateMessage}</p>}
      {error !== null && (
        <p className="docreview-layout-status docreview-layout-error">{error}</p>
      )}
      {applyError !== null && (
        <p className="docreview-layout-status docreview-layout-error">{applyError}</p>
      )}
      {applyMessage !== null && (
        <p role="status" className="docreview-layout-status docreview-layout-apply-message">{applyMessage}</p>
      )}
      <p className="docreview-layout-note">套用会直接修改公文，但不会自动保存，请核对后在 OA 中保存。</p>
      {view !== null && (
        <div className="docreview-layout-report">
          {view.savedComparison !== null && (
            <div className="docreview-layout-compare">
              <p>{view.savedComparison.note}</p>
              {view.savedComparison.items.length > 0 && (
                <details className="docreview-layout-details">
                  <summary>查看已保存版本的问题（{view.savedComparison.items.length}）</summary>
                  <ul className="docreview-layout-list">
                    {view.savedComparison.items.map(item => (
                      <LayoutItem key={item.key} item={item} locateDisabled onLocate={onLocate} />
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {view.problems.length > 0 && (
            <ul className="docreview-layout-list" aria-label="需要调整的项目">
              {view.problems.map(item => (
                <LayoutItem key={item.key} item={item} locateDisabled={locateDisabled} onLocate={onLocate} />
              ))}
            </ul>
          )}
          {view.uncertain.length > 0 && (
            <>
              <p className="docreview-layout-group">需要人工确认</p>
              <ul className="docreview-layout-list" aria-label="需要人工确认的项目">
                {view.uncertain.map(item => (
                  <LayoutItem key={item.key} item={item} locateDisabled={locateDisabled} onLocate={onLocate} />
                ))}
              </ul>
            </>
          )}
          {(view.passed.length > 0 || view.notApplicable.length > 0) && (
            <details className="docreview-layout-passed">
              <summary>已符合的项目（{view.passed.length}）</summary>
              {view.passed.length > 0 && <p>{view.passed.map(item => item.label).join('、')}</p>}
              {view.notApplicable.length > 0 && <p>本文未涉及：{view.notApplicable.join('、')}</p>}
            </details>
          )}
          <p className="docreview-layout-note">{view.sourceNote}</p>
        </div>
      )}
    </section>
  );
}

function ChatPanel({
  keyPresent,
  currentModel,
  chat,
  chatBusy,
  chatError,
  onSendChat,
}: {
  keyPresent: boolean;
  currentModel: { id: string; label: string } | null;
  chat: readonly ChatTurn[];
  chatBusy: boolean;
  chatError: string | null;
  onSendChat: (text: string) => void;
}) {
  const [draft, setDraft] = useState('');
  return (
    <section className="docreview-chat" aria-label="与 AI 讨论建议">
      <p className="docreview-chat-title">
        与 AI 讨论
        {currentModel !== null && <span className="docreview-chat-model">模型：{currentModel.label}</span>}
      </p>
      <div className="docreview-chat-log">
        {chat.length === 0 && (
          <p className="docreview-chat-empty">可以就核稿建议提问，例如这条该不该改、怎么改更合适。对话不会修改公文。</p>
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
        {chatBusy && <p className="docreview-chat-empty">AI 正在回复…</p>}
        {chatError !== null && (
          <p className="docreview-chat-error">{chatError}</p>
        )}
      </div>
      <div className="docreview-chat-compose">
        <textarea
          className="docreview-chat-input"
          rows={2}
          disabled={!keyPresent || chatBusy}
          placeholder={keyPresent ? '输入问题，按回车发送' : '请先在扩展设置中配置模型'}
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
