import { useRef, useState } from 'react';
import type { LayoutReport } from '../../../src/layout/report';
import { buildLayoutView, type LayoutViewItem } from '../../../src/ui/layout-view';
import type { ApplyResult } from '../layout/layout-apply';
import type { RevealOutcome } from '../host/reveal';

export interface LayoutPanelProps {
  /** Reads the active document and builds the report; never writes. */
  check: () => Promise<LayoutReport>;
  /** Read-only jump to a paragraph of the last check. */
  locate: (paragraph: number) => RevealOutcome;
  onChecked: (report: LayoutReport, elapsedMs: number) => void;
  /** Standard-layout apply on the active document (after the user confirms). */
  apply: () => Promise<ApplyResult>;
  onApplied: (result: ApplyResult) => void;
  onBusyChange?: (busy: boolean) => void;
  onWriteLocked?: () => void;
  writeLocked?: boolean;
  disabled: boolean;
}

/** Plain-language list of what the apply changed besides paragraph formats. */
export function applyDetails(result: ApplyResult): string[] {
  const details: string[] = [];
  if ((result.numberFonts?.written ?? 0) > 0) details.push('自动编号的字体字号已改为标准');
  const text = result.text;
  if (text?.status === 'skipped') details.push('部分段落含表格、域或控件，空行和空格没有调整，请手动检查');
  if (text !== undefined && (text.status === 'done' || text.status === 'failed' || text.status === 'uncertain')) {
    const s = text.summary;
    if (s.titleBlanks > 0) details.push(`删除标题上方 ${s.titleBlanks} 个空行`);
    if (s.titleGapInserted > 0) details.push('标题与正文之间空出 1 行');
    if (s.titleGapRemoved > 0) details.push(`删除标题下方多余的 ${s.titleGapRemoved} 个空行`);
    if (s.closingBlanks > 0) details.push(`删除结束语前 ${s.closingBlanks} 个空行`);
    if (s.signatureMarksInserted > 0 || s.signatureBlanksRemoved > 0) details.push('落款与正文之间调整为空 3 行');
    if (s.attachmentBlanksRemoved > 0) details.push(`删除附件说明之间 ${s.attachmentBlanksRemoved} 个空行`);
    if (s.attachmentLeadJoined > 0) details.push('已将首个附件名称接在「附件：」后');
    if (s.widthFixes > 0) details.push(`规范全角/半角标点与数字 ${s.widthFixes} 处`);
    if (s.trimmedLines > 0) details.push(`删除 ${s.trimmedLines} 行落款首尾的空格`);
    if (s.leadingCleared > 0) details.push(`删除 ${s.leadingCleared} 段段首的空格`);
    if (s.signatureBlocks.skipped > 0) details.push(`${s.signatureBlocks.skipped} 处落款结构复杂，空行未调整`);
  }
  if ((result.headingSpansSkipped ?? 0) > 0) details.push(`${result.headingSpansSkipped} 段标题与正文同段未能分段设字体，请手动检查`);
  if (result.skipped.table > 0) details.push(`表格内 ${result.skipped.table} 段保持不变`);
  if ((result.skipped.contentControl ?? 0) > 0) details.push(`控件内 ${result.skipped.contentControl} 段保持不变`);
  if (result.skipped.unknownNumber > 0) details.push(`${result.skipped.unknownNumber} 段编号无法识别，保持不变`);
  if ((result.numberFonts?.failed ?? 0) > 0) details.push(`${result.numberFonts!.failed} 处编号的字体未能修改，请手动检查`);
  return details;
}

export function applySummary(result: ApplyResult): { text: string; ok: boolean } {
  switch (result.status) {
    case 'applied':
      return result.paragraphs + result.blanks === 0
        ? { ok: true, text: '公文中没有可套用标准格式的正文段落。' }
        : { ok: true, text: `格式已规范，共调整 ${result.paragraphs + result.blanks} 段。可在 WPS 中撤销。` };
    case 'refused':
      return { ok: false, text: result.reason === 'too-many' ? '文档段落太多，暂不支持一次规范。'
        : '读取文档失败，没有做任何修改。' };
    case 'failed':
      return { ok: false, text: result.text?.status === 'failed'
        ? '整理空行和空格时出现异常，已停止，格式未调整。请在文档中检查（可撤销）。'
        : result.paragraphs + result.blanks === 0
          ? 'WPS 拒绝了格式修改，已停止。请在文档中检查（可撤销）。'
          : `调整到第 ${result.paragraphs + result.blanks + 1} 段时 WPS 拒绝了修改，已停止，前面 ${result.paragraphs + result.blanks} 段已调整。请在文档中检查（可撤销）。` };
    case 'uncertain':
      return { ok: false, text: result.reason === 'numbering-changed'
        ? '调整编号字体时自动编号发生了变化，已停止，格式未调整。请在文档中检查（可撤销）。'
        : '规范后无法确认文字没有变化，已停止。请在文档中检查（可撤销）。' };
  }
}

const LOCATE_TEXT: Record<string, string> = {
  'document-changed': '文档在检查后有改动或已切换，请重新检查后再定位。',
  'range-mismatch': '找不到这一段，请重新检查后再定位。',
  unsupported: '当前 WPS 不支持自动定位，请在文档中手动查找。',
};

const STATUS_CHIP: Record<LayoutViewItem['status'], { label: string; className: string }> = {
  mismatch: { label: '需调整', className: 'chip chip-error' },
  unchecked: { label: '需确认', className: 'chip chip-warn' },
  match: { label: '符合', className: 'chip chip-ok' },
};

function Item({ item, onLocate }: { item: LayoutViewItem; onLocate?: (paragraph: number) => void }) {
  const chip = STATUS_CHIP[item.status];
  return (
    <li className={`check check-${item.status}`}>
      <div className="check-head">
        <span className="check-label">{item.label}</span>
        <span className={chip.className}>{chip.label}</span>
      </div>
      {item.problem && <p className="check-problem">{item.problem}</p>}
      {item.current && <p className="check-meta">当前：{item.current}</p>}
      {item.expected && <p className="check-meta">标准：{item.expected}</p>}
      {item.rows.length > 0 && (
        <details className="check-rows">
          <summary>
            {item.rowsTotal !== undefined && item.rowsTotal > item.rows.length
              ? `查看段落（前 ${item.rows.length} 段，共 ${item.rowsTotal} 段）`
              : `查看段落（${item.rows.length}）`}
          </summary>
          <ul>
            {item.rows.map((row) => (
              <li key={`${row.paragraph}-${row.status}`} className="check-row">
                <span>
                  <strong>第 {row.paragraph} 段</strong>
                  {row.observed ? ` ${row.observed}` : row.status === 'unchecked' ? ' 无法确认' : ''}
                  {row.status === 'unchecked' && row.expected ? `（标准：${row.expected}）` : ''}
                </span>
                {onLocate !== undefined && (
                  <button type="button" className="btn btn-text btn-small" onClick={() => onLocate(row.paragraph)}>定位</button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function LayoutPanel({
  check,
  locate,
  onChecked,
  apply,
  onApplied,
  onBusyChange,
  onWriteLocked,
  writeLocked = false,
  disabled,
}: LayoutPanelProps) {
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<LayoutReport | null>(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<ApplyResult | null>(null);
  const [localLocked, setLocalLocked] = useState(false);
  const applyLocked = localLocked || writeLocked;
  const [locateMessage, setLocateMessage] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const view = report === null ? null : buildLayoutView(report);
  const busy = checking || applying;
  const onLocate = busy ? undefined : (paragraph: number) => {
    const outcome = locate(paragraph);
    setLocateMessage(outcome.ok ? `已选中第 ${paragraph} 段。` : LOCATE_TEXT[outcome.reason] ?? '无法定位。');
  };

  const run = async (fromApply = false) => {
    setChecking(true);
    if (!fromApply) onBusyChange?.(true);
    setLocateMessage(null);
    const started = performance.now();
    try {
      const next = await check();
      setReport(next);
      onChecked(next, Math.round(performance.now() - started));
    } finally {
      setChecking(false);
      if (!fromApply) onBusyChange?.(false);
    }
  };

  const runApply = async () => {
    setApplying(true);
    onBusyChange?.(true);
    setLocateMessage(null);
    try {
      const result = await apply();
      setApplied(result);
      onApplied(result);
      if (result.status === 'failed' || result.status === 'uncertain') {
        setLocalLocked(true);
        onWriteLocked?.();
      }
      if (result.status !== 'refused') await run(true);
    } finally {
      setApplying(false);
      onBusyChange?.(false);
    }
  };

  const summary = applied === null ? null : applySummary(applied);
  const details = applied === null ? [] : applyDetails(applied);

  return (
    <section className="panel" aria-label="格式规范">
      {view === null && !busy && (
        <p className="intro">按公文格式国家标准（GB/T 9704）检查字体、字号、行距、页边距和空行等，可一键规范。</p>
      )}

      <div className="action-bar">
        <button type="button" className="btn btn-primary btn-block" disabled={disabled || busy} onClick={() => { setApplied(null); void run(); }}>
          {checking ? '检查中…' : report === null ? '检查格式' : '重新检查'}
        </button>
        <button type="button" className="btn" disabled={disabled || busy || applyLocked} onClick={() => {
          // Esc closes without a submit and keeps the old returnValue; clear it so only 「开始规范」 applies.
          if (dialog.current === null) return;
          dialog.current.returnValue = '';
          dialog.current.showModal();
        }}>
          {applying ? '规范中…' : '一键规范'}
        </button>
      </div>

      <dialog ref={dialog} className="dialog" aria-labelledby="apply-title"
        onClose={() => { if (dialog.current?.returnValue === 'confirm') void runApply(); }}>
        <form method="dialog">
          <h2 id="apply-title" className="dialog-title">一键规范格式</h2>
          <ul className="dialog-list">
            <li>按国家标准调整字体、字号（含编号与标题加粗）、字体颜色（黑色）、缩进（含附件对齐）、对齐、行距和页边距</li>
            <li>整理标题、落款、附件等处多余的空行和空格，并规范中文标点与数字的全角/半角</li>
            <li>不改动正文措辞，表格保持不变</li>
          </ul>
          <p className="dialog-hint">完成后可在 WPS 中撤销（⌘Z）。</p>
          <div className="dialog-actions">
            <button type="submit" value="cancel" className="btn">取消</button>
            <button type="submit" value="confirm" className="btn btn-primary">开始规范</button>
          </div>
        </form>
      </dialog>

      <div aria-live="polite">
        {busy && <p className="status"><span className="spinner" aria-hidden="true" />{applying ? '正在规范格式…' : '正在检查格式…'}</p>}
        {summary !== null && (
          <div className={summary.ok ? 'notice notice-ok' : 'notice notice-error'}>
            <p>{summary.text}</p>
            {details.length > 0 && (
              <details className="notice-details">
                <summary>查看明细</summary>
                <ul>{details.map((line) => <li key={line}>{line}</li>)}</ul>
              </details>
            )}
          </div>
        )}
        {locateMessage !== null && <p className="notice">{locateMessage}</p>}
      </div>

      {view !== null && (
        <>
          <div className="result-bar">
            <span className={view.problems.length > 0 ? 'result-count result-count-error' : 'result-count result-count-ok'}>{view.summary}</span>
          </div>
          {view.problems.length > 0 && <ul className="checks">{view.problems.map((item) => <Item key={item.key} item={item} onLocate={onLocate} />)}</ul>}
          {view.problems.length > 0 && !applyLocked && <p className="hint">点「一键规范」可自动调整。</p>}
          {view.uncertain.length > 0 && (
            <>
              <h2 className="section-title">需要人工确认</h2>
              <ul className="checks">{view.uncertain.map((item) => <Item key={item.key} item={item} onLocate={onLocate} />)}</ul>
            </>
          )}
          {(view.passed.length > 0 || view.notes.length > 0) && (
            <details className="passed">
              <summary>
                已符合 {view.passed.length} 项{view.notes.length > 0 ? ` · 说明 ${view.notes.length} 项` : ''}
              </summary>
              {view.passed.length > 0 && <p>{view.passed.map((item) => item.label).join('、')}</p>}
              {view.notes.length > 0 && (
                <ul className="notes-list">
                  {view.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
            </details>
          )}
          {view.notApplicable.length > 0 && <p className="hint">本文档不涉及：{view.notApplicable.join('、')}</p>}
          <p className="hint">检查的是当前内容（含未保存的修改），表格内的文字不参与检查。</p>
        </>
      )}
    </section>
  );
}
