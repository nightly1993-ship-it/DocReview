/**
 * Read-only debug surface exposed as `window.DocReviewDesktopDebug` in the
 * task pane, for the WPS JS debugger (「打开JS调试器」 on dev-registered add-ins).
 * Returns the same allowlisted data as the copy-diagnostics button.
 */

import type { LayoutReport } from '../../../src/layout/report';
import { layoutDiagnostics } from '../../../src/ui/layout-view';
import type { DesktopBuildInfo } from '../build-info';
import { getHostStatus } from '../host/document-host';
import { probeWriteSupport, type WriteSupport } from '../host/text-write';
import type { SelfTestDocumentResult } from './self-test';
import type { RunProbeResult } from './run-probe';
import type { WpsRuntime } from '../host/wps-runtime';
import { formatDesktopDiagnostics, type DiagnosticsLog, type TimedDiagnosticEvent } from './diagnostics';

export const DEBUG_GLOBAL_NAME = 'DocReviewDesktopDebug';

export interface DesktopDebugApi {
  buildInfo(): DesktopBuildInfo;
  events(): readonly TimedDiagnosticEvent[];
  diagnostics(): string;
  writeSupport(): WriteSupport;
}

export function createDebugApi(input: {
  build: DesktopBuildInfo;
  runtime: WpsRuntime | null;
  log: DiagnosticsLog;
  userAgent: string;
  /** Latest layout report, if a check ran in this pane. */
  layoutReport?: () => LayoutReport | null;
  /** Latest simulation run over docreview-test-* documents, if any. */
  selfTest?: () => readonly SelfTestDocumentResult[] | null;
  /** Latest per-character probe (test documents only). */
  runProbe?: () => RunProbeResult | null;
}): DesktopDebugApi {
  const diagnostics = () => formatDesktopDiagnostics({
    build: input.build,
    host: getHostStatus(input.runtime),
    userAgent: input.userAgent,
    events: input.log.list(),
    writeSupport: probeWriteSupport(input.runtime),
    layout: layoutDiagnostics(input.layoutReport?.() ?? null),
    selfTest: input.selfTest?.() ?? null,
    runProbe: input.runProbe?.() ?? null,
  });
  return Object.freeze({
    buildInfo: () => ({ ...input.build }),
    events: () => input.log.list(),
    diagnostics,
    writeSupport: () => probeWriteSupport(input.runtime),
  });
}
