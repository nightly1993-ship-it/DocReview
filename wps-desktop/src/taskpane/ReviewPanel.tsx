import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  displayManualReason,
  ignoredReviewIssues,
  isVerificationReminder,
  orderPendingIssues,
  revealReviewReason,
  visibleReviewIssues,
} from '../../../src/review/core/review-ui';
import type { ThinkingLevel } from '../../../src/review/provider/thinking';
import { ReviewComparison, VisibleBreaks } from '../../../src/ui/ReviewComparison';
import type { DiagnosticsLog } from '../debug/diagnostics';
import {
  clampThinkingLevel,
  desktopModelOptions,
  desktopThinkingOptions,
  type DesktopModelSettings,
  type DesktopCredential,
} from '../model/desktop-reviewer';
import {
  batchCandidates,
  desktopManualReason,
  type DesktopIssue,
  type DesktopReviewController,
} from '../review/review-controller';

export interface ReviewPanelProps {
  controller: DesktopReviewController;
  credential: DesktopCredential;
  settings: { get(): DesktopModelSettings; set(next: DesktopModelSettings): void };
  log: DiagnosticsLog;
  /** WPS is reachable from the pane. */
  connected: boolean;
  /** True while the Layout tab is checking or applying. */
  disabled?: boolean;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) return `${safe} 秒`;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes} 分 ${seconds} 秒`;
}

function ModelSettings({ credential, settings, log, collapse, needKey, onKeySaved }: Pick<ReviewPanelProps, 'credential' | 'settings' | 'log'> & { collapse: number; needKey: number; onKeySaved: () => void }) {
  const [hasKey, setHasKey] = useState(credential.has());
  const [draft, setDraft] = useState('');
  const [current, setCurrent] = useState(settings.get());
  const [open, setOpen] = useState(!credential.has());
  // Folds away when a review starts, so the results get the room.
  useEffect(() => { if (collapse > 0) setOpen(false); }, [collapse]);
  // A review refused for a missing key opens the settings at the key field.
  const keyInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (needKey === 0) return;
    setOpen(true);
    window.setTimeout(() => keyInput.current?.focus(), 0);
  }, [needKey]);
  const update = (next: DesktopModelSettings) => {
    settings.set(next);
    setCurrent(next);
    log.record({ type: 'settings_changed', model: next.model, thinking: next.thinking });
  };
  const thinking = desktopThinkingOptions(current.model);
  const modelLabel = desktopModelOptions().find((option) => option.id === current.model)?.label ?? current.model;
  const save = () => {
    credential.set(draft);
    setDraft('');
    setHasKey(credential.has());
    if (credential.has()) {
      setOpen(false);
      onKeySaved();
    }
    log.record({ type: 'key_set', present: credential.has() });
  };
  return (
    <details className="settings" open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
      <summary>
        <span className="settings-title">模型设置</span>
        <span className="settings-summary">
          <span className="settings-model">{modelLabel}</span>
          <span className={hasKey ? 'chip chip-ok' : 'chip chip-warn'}>{hasKey ? '已就绪' : '未填写 Key'}</span>
        </span>
      </summary>
      <div className="settings-body">
        <div className="field">
          <span className="field-label">API Key</span>
          {hasKey ? (
            <div className="key-row">
              <span className="key-saved">已填写</span>
              <button type="button" className="btn btn-text" onClick={() => { credential.clear(); setHasKey(false); log.record({ type: 'key_set', present: false }); }}>
                更换
              </button>
            </div>
          ) : (
            <form className="key-row" onSubmit={(event) => { event.preventDefault(); save(); }}>
              <input
                ref={keyInput}
                className="input"
                type="password"
                autoComplete="off"
                placeholder="粘贴 DeepSeek API Key"
                aria-label="DeepSeek API Key"
                aria-describedby="key-hint"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={draft.trim().length === 0}>保存</button>
            </form>
          )}
          {/* WPS Mac takes ⌘V for the document and the pane never sees it; Async Clipboard
              never settles in the pane. The right-click 「粘贴」 item is the verified path. */}
          <p id="key-hint" className="field-hint">
            {hasKey ? 'Key 已保存在本机，下次打开 WPS 无需重新填写。点「更换」可删除或换新 Key。'
              : '在输入框上点右键，选择「粘贴」。（按 ⌘V 会粘贴到文档里）'}
          </p>
        </div>
        <label className="field">
          <span className="field-label">模型</span>
          <select
            className="select"
            value={current.model}
            onChange={(event) => {
              const model = event.target.value;
              update({ model, thinking: clampThinkingLevel(model, current.thinking) });
            }}
          >
            {desktopModelOptions().map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">思考强度</span>
          <select
            className="select"
            value={thinking.options.some((option) => option.id === current.thinking) ? current.thinking : thinking.options[0]?.id}
            onChange={(event) => update({ ...current, thinking: event.target.value as ThinkingLevel })}
          >
            {thinking.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          {thinking.note && <span className="field-hint">{thinking.note}</span>}
        </label>
      </div>
    </details>
  );
}

function IssueCard({ issue, controller, disabled }: { issue: DesktopIssue; controller: DesktopReviewController; disabled: boolean }) {
  const manualReason = desktopManualReason(issue);
  const manual = manualReason !== undefined;
  const reminder = isVerificationReminder(issue);
  const change = issue.numberingChange;
  const locatable = issue.status === 'open' && (change !== undefined || revealReviewReason(issue) === null);
  const showSeparateNote = issue.status !== 'ignored' && issue.note !== undefined && (!manual || reminder || issue.note !== manualReason);
  return (
    <li className={`card card-${issue.status}`}>
      <div className="card-head">
        <span className="card-type">{issue.title}</span>
        {issue.status === 'accepted' && <span className="chip chip-ok">已修改</span>}
        {issue.status === 'ignored' && <span className="chip">已忽略</span>}
        {issue.status === 'open' && manual && <span className="chip chip-warn">{reminder ? '请核实' : '需手动修改'}</span>}
      </div>
      {issue.status !== 'ignored' && (
        <ReviewComparison original={issue.originalText} suggested={issue.suggestedText} isReminder={reminder} />
      )}
      {issue.status === 'open' && issue.members === undefined && issue.explanation && <p className="card-explain">{issue.explanation}</p>}
      {issue.status === 'open' && issue.members !== undefined && (
        <ol className="card-members">
          {issue.members.map((member) => (
            <li key={member.candidateIndex}>
              <span className="card-member-type">{member.title}</span>：{member.explanation}
              {manual && (
                <ReviewComparison
                  original={member.originalText}
                  suggested={member.suggestedText}
                  isReminder={member.originalText === member.suggestedText}
                />
              )}
            </li>
          ))}
        </ol>
      )}
      {/* A plain reminder is already explained next to its quote. */}
      {issue.status === 'open' && manual && !reminder && <p className="card-note">{displayManualReason(manualReason)}</p>}
      {issue.status === 'open' && !manual && change !== undefined && (
        <p className="card-note">
          「{change.oldLabel}」是自动编号。接受后，本段及后面同组的编号会转为普通文字（显示的序号不变），
          再{change.newLabel === '' ? '删去这个编号' : `改为「${change.newLabel}」`}。这条需要单独接受。
        </p>
      )}
      {issue.status === 'open' && !manual && change === undefined && issue.numberingGuard === true && (
        <p className="card-note">这条修改会在段首写入序号，接受前会先确认该段没有自动编号。</p>
      )}
      {showSeparateNote && <p className="card-note">{displayManualReason(issue.note!)}</p>}
      {issue.status === 'open' && (
        <div className="card-actions">
          {!manual && (
            <button type="button" className="btn btn-primary btn-small" disabled={disabled} onClick={() => { void controller.accept(issue.candidateIndex); }}>
              {issue.members !== undefined ? '接受本段修改' : '接受'}
            </button>
          )}
          {locatable && (
            <button type="button" className="btn btn-small" disabled={disabled} onClick={() => { void controller.reveal(issue.candidateIndex); }}>定位</button>
          )}
          <button type="button" className="btn btn-text btn-small" onClick={() => controller.ignore(issue.candidateIndex)}>忽略</button>
        </div>
      )}
      {issue.status === 'ignored' && (
        <div className="card-actions">
          <button type="button" className="btn btn-text btn-small" onClick={() => controller.restore(issue.candidateIndex)}>撤销忽略</button>
        </div>
      )}
    </li>
  );
}

/** Seconds since `startedAt`, refreshed while `running`. */
function useElapsedSeconds(startedAt: number | null, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 1000));
}

export function ReviewPanel({ controller, credential, settings, log, connected, disabled = false }: ReviewPanelProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const busy = state.phase === 'reading' || state.phase === 'reviewing';
  const batchRunning = state.batch?.status === 'running' || state.batch?.status === 'stopping';
  const cardsDisabled = disabled || state.writing !== null || state.writeLocked || busy || batchRunning;
  const ignoredIds = state.issues.filter((issue) => issue.status === 'ignored').map((issue) => issue.candidateIndex);
  const visible = visibleReviewIssues(state.issues, ignoredIds);
  const ignored = ignoredReviewIssues(state.issues, ignoredIds);
  const ordered = orderPendingIssues(visible);
  const suggestions = ordered.filter((issue) => !isVerificationReminder(issue));
  const reminders = ordered.filter((issue) => isVerificationReminder(issue));
  const openSuggestions = suggestions.filter((issue) => issue.status === 'open');
  const acceptedCount = state.issues.filter((issue) => issue.status === 'accepted').length;
  const openReminders = reminders.filter((issue) => issue.status === 'open');
  const candidates = batchCandidates(state.issues);
  const seconds = useElapsedSeconds(state.startedAt, busy);
  const [collapse, setCollapse] = useState(0);
  useEffect(() => { if (busy) setCollapse((count) => count + 1); }, [busy]);
  const [needKey, setNeedKey] = useState(0);
  useEffect(() => { if (state.failure === 'no-key') setNeedKey((count) => count + 1); }, [state.failure, state.startedAt]);
  // 「重新核稿」 only after a review produced results (or was invalidated by an edit).
  const done = state.phase === 'ready' || state.phase === 'stale';
  const stageText = state.phase === 'reading'
    ? '正在读取文档…'
    : state.reviewStage === 'writing'
      ? `AI 正在写出核稿结果… 已用时 ${formatDuration(seconds)}`
      : `AI 正在阅读和分析公文… 已用时 ${formatDuration(seconds)}`;

  return (
    <section className="panel" aria-label="AI 核稿">
      <ModelSettings credential={credential} settings={settings} log={log} collapse={collapse} needKey={needKey}
        onKeySaved={() => controller.dismissFailure('no-key')} />

      {state.issues.length === 0 && !busy && !state.message && (
        <p className="intro">AI 会检查错别字、语病、标点和编号，你可以逐条确认后再修改文档。</p>
      )}

      <div className="action-bar">
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={disabled || busy || !connected || state.writing !== null || batchRunning}
          onClick={() => { void controller.startReview(); }}
        >
          {busy ? '核稿中…' : done ? '重新核稿' : '开始核稿'}
        </button>
        {busy && <button type="button" className="btn" onClick={() => controller.cancel()}>取消</button>}
      </div>

      <div aria-live="polite">
        {busy && (
          <div className="review-progress">
            <p className="status">
              <span className="spinner" aria-hidden="true" />
              {stageText}
            </p>
            {state.thinkingPreview.length > 0 && (
              <pre className="thinking-preview">{state.thinkingPreview}</pre>
            )}
          </div>
        )}
        {state.message && (
          <p className={state.phase === 'failed' || state.writeLocked ? 'notice notice-error' : 'notice'}>{state.message}</p>
        )}
      </div>

      {state.phase === 'ready' && state.issues.length > 0 && (
        <div className="result-bar">
          <span className="result-count">
            还有 {openSuggestions.length} 条建议待处理
            {acceptedCount > 0 ? `（已修改 ${acceptedCount} 条）` : ''}
            {openReminders.length > 0 ? `，另有 ${openReminders.length} 处需要核实` : ''}
            {state.elapsedMs !== null ? ` · 用时 ${formatDuration(state.elapsedMs / 1000)}` : ''}
          </span>
          {batchRunning ? (
            <span className="batch">
              正在修改 {state.batch!.completed}/{state.batch!.total}
              <button type="button" className="btn btn-text btn-small" onClick={() => controller.stopBatch()} disabled={state.batch!.status === 'stopping'}>
                {state.batch!.status === 'stopping' ? '正在停止…' : '停止'}
              </button>
            </span>
          ) : candidates.length > 0 && (
            <button type="button" className="btn btn-small" disabled={disabled || state.writing !== null || state.writeLocked} onClick={() => { void controller.acceptAll(); }}>
              全部接受（{candidates.length}）
            </button>
          )}
        </div>
      )}
      {state.phase === 'ready' && state.issues.length === 0 && state.elapsedMs !== null && (
        <p className="hint">核稿用时 {formatDuration(state.elapsedMs / 1000)}</p>
      )}
      {state.batch !== null && !batchRunning && (
        <p className={state.batch.status === 'complete' ? 'notice notice-ok' : 'notice'}>
          {state.batch.status === 'complete'
            ? `已修改 ${state.batch.completed} 条${state.batch.skipped > 0 ? `，跳过 ${state.batch.skipped} 条` : ''}${state.batch.manual > 0 ? `（另有 ${state.batch.manual} 条需手动修改）` : ''}。`
            : state.batch.status === 'stopped'
              ? `已停止，修改了 ${state.batch.completed} 条${state.batch.skipped > 0 ? `，跳过 ${state.batch.skipped} 条` : ''}。`
              : `修改了 ${state.batch.completed} 条后停止${state.batch.skipped > 0 ? `（跳过 ${state.batch.skipped} 条）` : ''}，原因见对应建议。`}
        </p>
      )}

      {suggestions.length > 0 && (
        <ul className="cards">
          {suggestions.map((issue) => (
            <IssueCard key={issue.candidateIndex} issue={issue} controller={controller} disabled={cardsDisabled} />
          ))}
        </ul>
      )}

      {reminders.length > 0 && (
        <details className="review-section">
          <summary>需要你核实的地方（{reminders.length} 条）</summary>
          <ul className="cards">
            {reminders.map((issue) => (
              <IssueCard key={issue.candidateIndex} issue={issue} controller={controller} disabled={cardsDisabled} />
            ))}
          </ul>
        </details>
      )}

      {ignored.length > 0 && (
        <details className="review-section">
          <summary>已忽略的建议（{ignored.length} 条）</summary>
          <ul className="cards">
            {ignored.map((issue) => (
              <IssueCard key={issue.candidateIndex} issue={issue} controller={controller} disabled={cardsDisabled} />
            ))}
          </ul>
        </details>
      )}

      {state.phase === 'ready' && state.bodyPreview !== null && state.bodyPreview !== undefined && state.bodyPreview.length > 0 && (
        <details className="review-section">
          <summary>查看读取的正文</summary>
          <pre className="body-preview"><VisibleBreaks text={state.bodyPreview} /></pre>
        </details>
      )}
    </section>
  );
}
