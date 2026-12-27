import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { buildInfo } from '../build-info';
import { createDebugApi, DEBUG_GLOBAL_NAME } from '../debug/debug-api';
import { DiagnosticsLog } from '../debug/diagnostics';
import { activeDocument, documentIdentity, readActiveDocument } from '../host/document-host';
import { convertNumberingChange } from '../host/numbering-convert';
import { readLiveNumbering } from '../host/numbering-read';
import { revealParagraph, revealTextSpan, type RevealBinding, type RevealOutcome } from '../host/reveal';
import { writeTextRange } from '../host/text-write';
import { resolveWpsRuntime } from '../host/wps-runtime';
import {
  createDesktopReviewer,
  defaultDesktopModelSettings,
  isDesktopModelSettings,
  type DesktopModelSettings,
} from '../model/desktop-reviewer';
import { readDesktopLayout } from '../layout/layout-reader';
import { applyDesktopLayout } from '../layout/layout-apply';
import { loadModelSettings, LocalCredential, saveModelSettings } from '../model/local-store';
import { createMockReviewer, isMockDocument } from '../model/mock-reviewer';
import { runSelfTest, type SelfTestDocumentResult } from '../debug/self-test';
import { probeRevisions } from '../debug/revision-probe';
import { probeNumberFontWrite, probeNumbering, probeNumberingConvert, probeUnknownRuns, type RunProbeResult } from '../debug/run-probe';
import type { DeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import type { LayoutReport } from '../../../src/layout/report';
import { DesktopReviewController } from '../review/review-controller';
import { checkForUpdate, createThrottle, loadServedBuildInfo, UPDATE_CHECK_INTERVAL_MS } from '../update/update-check';
import { App } from './App';
import { trackPaneWidth } from './pane-size';
import './taskpane.css';

const runtime = resolveWpsRuntime();
trackPaneWidth(runtime);
const log = new DiagnosticsLog();
let lastLayoutReport: LayoutReport | null = null;
let lastSelfTest: readonly SelfTestDocumentResult[] | null = null;
let lastProbe: RunProbeResult | null = null;
const debug = createDebugApi({
  build: buildInfo, runtime, log, userAgent: navigator.userAgent, layoutReport: () => lastLayoutReport,
  selfTest: () => lastSelfTest,
  runProbe: () => lastProbe,
});
Object.assign(window, { [DEBUG_GLOBAL_NAME]: debug });
log.record({ type: 'pane_opened' });

// The key and the model choice are kept on this machine (local-store.ts), one key per vendor.
const credential = new LocalCredential('deepseek');
let modelSettings: DesktopModelSettings = loadModelSettings(defaultDesktopModelSettings(), isDesktopModelSettings);
const settings = {
  get: () => modelSettings,
  set: (next: DesktopModelSettings) => { modelSettings = next; saveModelSettings(next); },
};
const realReviewer = createDesktopReviewer({ credential, settings: settings.get });
const currentIdentity = () => {
  try {
    const document = runtime === null ? null : activeDocument(runtime);
    return document === null ? null : documentIdentity(document);
  } catch {
    return null;
  }
};
// Test-only mock review: answers only for docreview-test-* documents (see mock-reviewer.ts).
let mockActive = false;
const mockReviewer = createMockReviewer(currentIdentity);
const reviewer: DeepSeekReviewer = {
  review: (request, extras) => (mockActive ? mockReviewer : realReviewer).review(request, extras),
  chat: (messages, extras) => realReviewer.chat(messages, extras),
};
const selfTest = async (onProgress: (done: number, total: number) => void) => {
  if (runtime === null) return [];
  lastSelfTest = await runSelfTest({
    runtime, reviewer: mockReviewer, readLayout: () => readDesktopLayout(runtime), applyLayout: () => applyDesktopLayout(runtime), onProgress,
  });
  return lastSelfTest;
};
const mock = {
  active: () => mockActive,
  /** Turns the mock on only while a test document is active; returns the resulting state. */
  set: (on: boolean) => {
    mockActive = on && isMockDocument(currentIdentity());
    log.record({ type: 'mock_review', on: mockActive });
    return mockActive;
  },
};
const controller = new DesktopReviewController({
  host: {
    read: () => readActiveDocument(runtime),
    write: (input) => runtime === null
      ? { ok: false, kind: 'refused', reason: 'unreadable' }
      : writeTextRange(runtime, input),
    reveal: (input) => runtime === null ? { ok: false, reason: 'unsupported' } : revealTextSpan(runtime, input),
    revealParagraph: (input) => runtime === null ? { ok: false, reason: 'unsupported' } : revealParagraph(runtime, input),
    numbering: (snapshot) => {
      const info = readLiveNumbering(runtime, snapshot);
      return info === null ? null : { numbering: info.numbering, ...(info.tableLines === undefined ? {} : { tableLines: info.tableLines }) };
    },
    convertNumbering: (snapshot, change) => convertNumberingChange(runtime, snapshot, change),
  },
  reviewer,
  hasKey: () => mockActive || credential.has(),
  onEvent: (event) => log.record(event),
});

// Layout rows carry paragraph numbers only; a jump is allowed while the document still reads
// exactly as it did during the check (identity and text kept in pane memory only).
let layoutBinding: RevealBinding | null = null;
const checkLayout = async () => {
  layoutBinding = null;
  const before = await readActiveDocument(runtime);
  const report = await readDesktopLayout(runtime);
  const after = await readActiveDocument(runtime);
  if (before.ok && after.ok && before.snapshot.identity !== null && before.snapshot.identity === after.snapshot.identity
    && before.snapshot.rawText === after.snapshot.rawText) {
    layoutBinding = { identity: before.snapshot.identity, rawText: before.snapshot.rawText };
  }
  return report;
};
const locateParagraph = (paragraph: number): RevealOutcome => {
  const outcome: RevealOutcome = runtime === null || layoutBinding === null
    ? { ok: false, reason: 'document-changed' } : revealParagraph(runtime, { ...layoutBinding, paragraph });
  log.record({ type: 'layout_reveal', result: outcome.ok ? 'selected' : 'refused', reason: outcome.ok ? null : outcome.reason });
  return outcome;
};

const buildInfoUrl = new URL('build-info.js', document.location.href).href;
const allowCheck = createThrottle(UPDATE_CHECK_INTERVAL_MS);
const checkUpdate = async () => allowCheck()
  ? checkForUpdate(buildInfo, buildInfoUrl, loadServedBuildInfo)
  : { status: 'unknown' as const };
const reload = () => document.location.reload();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App
      runtime={runtime}
      build={buildInfo}
      log={log}
      debug={debug}
      controller={controller}
      credential={credential}
      settings={settings}
      checkUpdate={checkUpdate}
      reload={reload}
      checkLayout={checkLayout}
      locateParagraph={locateParagraph}
      applyLayout={() => applyDesktopLayout(runtime)}
      onLayoutChecked={(report) => { lastLayoutReport = report; }}
      mock={mock}
      selfTest={selfTest}
      runProbe={() => (lastProbe = probeUnknownRuns(runtime))}
      numberingProbe={() => probeNumbering(runtime)}
      numberFontWriteProbe={() => probeNumberFontWrite(runtime)}
      numberingConvertProbe={() => probeNumberingConvert(runtime)}
      revisionProbe={() => probeRevisions(runtime)}
    />
  </StrictMode>,
);
