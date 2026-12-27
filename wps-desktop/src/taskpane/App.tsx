import { useEffect, useRef, useState } from 'react';
import { buildLayoutView } from '../../../src/ui/layout-view';
import type { LayoutReport } from '../../../src/layout/report';
import type { DesktopBuildInfo } from '../build-info';
import type { DesktopDebugApi } from '../debug/debug-api';
import type { DiagnosticsLog } from '../debug/diagnostics';
import type { NumberFontWriteProbeResult, NumberingConvertProbeResult, NumberingProbeResult, RunProbeResult } from '../debug/run-probe';
import type { SelfTestDocumentResult } from '../debug/self-test';
import { getHostStatus } from '../host/document-host';
import type { RevealOutcome } from '../host/reveal';
import type { WpsRuntime } from '../host/wps-runtime';
import type { ApplyResult } from '../layout/layout-apply';
import type { DesktopModelSettings, DesktopCredential } from '../model/desktop-reviewer';
import type { DesktopReviewController } from '../review/review-controller';
import type { UpdateCheck } from '../update/update-check';
import { DevPanel } from './DevPanel';
import { LayoutPanel } from './LayoutPanel';
import { ReviewPanel } from './ReviewPanel';

export interface AppProps {
  runtime: WpsRuntime | null;
  build: DesktopBuildInfo;
  log: DiagnosticsLog;
  debug: DesktopDebugApi;
  controller: DesktopReviewController;
  credential: DesktopCredential;
  settings: { get(): DesktopModelSettings; set(next: DesktopModelSettings): void };
  /** Checks for a newer release; called on mount and when the pane regains focus. */
  checkUpdate: () => Promise<UpdateCheck>;
  reload: () => void;
  /** Read-only layout check of the active document. */
  checkLayout: () => Promise<LayoutReport>;
  /** Read-only jump to a paragraph numbered by the last layout check. */
  locateParagraph: (paragraph: number) => RevealOutcome;
  onLayoutChecked: (report: LayoutReport) => void;
  applyLayout: () => Promise<ApplyResult>;
  /** Test-only mock review switch (docreview-test-* documents only). */
  mock: { active(): boolean; set(on: boolean): boolean };
  /** Simulation over open docreview-test-* documents (counts and reason codes only). */
  selfTest: (onProgress: (done: number, total: number) => void) => Promise<readonly SelfTestDocumentResult[]>;
  /** Per-character probe of the first paragraph with an unreadable font size (test documents only). */
  runProbe: () => RunProbeResult;
  numberingProbe: () => NumberingProbeResult;
  numberFontWriteProbe: () => NumberFontWriteProbeResult;
  numberingConvertProbe: () => NumberingConvertProbeResult;
  revisionProbe: () => unknown;
}

/** Taps on the version line that open the developer options (like a phone's build number). */
const DEV_TAPS = 5;

function UpdateBanner({ checkUpdate, reload, log }: Pick<AppProps, 'checkUpdate' | 'reload' | 'log'>) {
  const [update, setUpdate] = useState<UpdateCheck>({ status: 'unknown' });
  useEffect(() => {
    let active = true;
    const run = () => {
      void checkUpdate().then((next) => {
        if (!active || next.status === 'unknown') return;
        log.record({ type: 'update_check', status: next.status });
        setUpdate(next);
      });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    run();
    // WPS fires visibilitychange when the pane is hidden and shown again; clicks inside the
    // pane do not fire window focus, so also check once a minute while it is visible.
    const timer = window.setInterval(onVisible, 60_000);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkUpdate, log]);
  if (update.status !== 'available') return null;
  return (
    <div className="update" role="status">
      <span>公文助手有新版本</span>
      <button type="button" className="btn btn-primary btn-small" onClick={() => { log.record({ type: 'update_reload' }); reload(); }}>立即更新</button>
    </div>
  );
}

export function App(props: AppProps) {
  const { runtime, build, log, debug, controller } = props;
  const host = getHostStatus(runtime);
  const connected = host.kind === 'ready';
  const [tab, setTab] = useState<'review' | 'layout'>('review');
  const [devOpen, setDevOpen] = useState(build.mode === 'dev');
  const [layoutBusy, setLayoutBusy] = useState(false);
  const taps = useRef<number[]>([]);
  const { writing, writeLocked } = useReviewGuard(controller);

  const onVersionTap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((at) => now - at < 3000), now];
    if (taps.current.length >= DEV_TAPS) {
      taps.current = [];
      setDevOpen(true);
    }
  };
  const onLayoutChecked = (report: LayoutReport, elapsedMs: number) => {
    const view = buildLayoutView(report);
    log.record({ type: 'layout_checked', source: view.source, problems: view.problems.length,
      uncertain: view.uncertain.length, passed: view.passed.length, elapsedMs });
    props.onLayoutChecked(report);
  };

  return (
    <main className="pane">
      <UpdateBanner checkUpdate={props.checkUpdate} reload={props.reload} log={log} />
      <header className="header">
        <h1 className="title">公文助手</h1>
        <div className="tabs" role="tablist" aria-label="功能">
          <button type="button" role="tab" id="tab-review" aria-controls="panel-review" aria-selected={tab === 'review'}
            className={tab === 'review' ? 'tab tab-active' : 'tab'} onClick={() => setTab('review')}>AI 核稿</button>
          <button type="button" role="tab" id="tab-layout" aria-controls="panel-layout" aria-selected={tab === 'layout'}
            className={tab === 'layout' ? 'tab tab-active' : 'tab'} onClick={() => setTab('layout')}>格式规范</button>
        </div>
      </header>

      {!connected && <p className="notice notice-error">未连接到 WPS。请在 WPS 中点击「公文助手」打开本面板。</p>}

      <div id="panel-review" role="tabpanel" aria-labelledby="tab-review" hidden={tab !== 'review'}>
        <ReviewPanel controller={controller} credential={props.credential} settings={props.settings} log={log} connected={connected} disabled={layoutBusy} />
      </div>
      <div id="panel-layout" role="tabpanel" aria-labelledby="tab-layout" hidden={tab !== 'layout'}>
        <LayoutPanel
          check={props.checkLayout}
          locate={props.locateParagraph}
          onChecked={onLayoutChecked}
          apply={props.applyLayout}
          onApplied={(result) => log.record({
            type: 'layout_applied',
            status: result.status,
            reason: result.reason ?? null,
            text: result.text?.status ?? null,
            paragraphs: result.paragraphs,
            blanks: result.blanks,
            sections: result.sections,
            tableSkipped: result.skipped.table,
            unknownNumberSkipped: result.skipped.unknownNumber,
            ...(result.skipped.contentControl === undefined ? {} : { contentControlsSkipped: result.skipped.contentControl }),
            ...(result.headingSpansSkipped === undefined ? {} : { headingSpansSkipped: result.headingSpansSkipped }),
            ...(result.numberFonts === undefined ? {} : { numberFontsWritten: result.numberFonts.written, numberFontsFailed: result.numberFonts.failed }),
            ...(result.text?.summary.widthFixes === undefined ? {} : { widthFixes: result.text.summary.widthFixes }),
            ...(result.text?.summary.attachmentBlanksRemoved === undefined ? {} : { attachmentBlanksRemoved: result.text.summary.attachmentBlanksRemoved }),
            ...(result.text?.summary.attachmentLeadJoined === undefined ? {} : { attachmentLeadJoined: result.text.summary.attachmentLeadJoined }),
            ms: result.ms,
          })}
          onBusyChange={setLayoutBusy}
          onWriteLocked={() => controller.lockWrites('版式规范时出现异常，已暂停自动修改。请在文档中检查（可撤销），然后重新打开公文助手。')}
          writeLocked={writeLocked}
          disabled={!connected || writing}
        />
      </div>

      <footer className="footer">
        {/* Tapping the version five times opens the developer options (not a user feature). */}
        <span className="version" onClick={onVersionTap}>版本 {build.desktopVersion}</span>
      </footer>
      {devOpen && (
        <DevPanel
          build={build}
          host={connected ? `WPS ${host.build}` : '未连接 WPS'}
          log={log}
          debug={debug}
          mock={props.mock}
          selfTest={props.selfTest}
          runProbe={props.runProbe}
          numberingProbe={props.numberingProbe}
          numberFontWriteProbe={props.numberFontWriteProbe}
          numberingConvertProbe={props.numberingConvertProbe}
          revisionProbe={props.revisionProbe}
          onClose={() => setDevOpen(false)}
        />
      )}
    </main>
  );
}

/** Tracks active writes and the sticky pane-lifetime write lock shared between Review and Layout. */
function useReviewGuard(controller: DesktopReviewController): { writing: boolean; writeLocked: boolean } {
  const [guard, setGuard] = useState({ writing: false, writeLocked: false });
  useEffect(() => {
    const update = () => {
      const state = controller.getState();
      setGuard({
        writing: state.writing !== null || state.batch?.status === 'running' || state.batch?.status === 'stopping',
        writeLocked: state.writeLocked,
      });
    };
    update();
    return controller.subscribe(update);
  }, [controller]);
  return guard;
}
