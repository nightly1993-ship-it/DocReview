/**
 * Allowlisted diagnostics for the desktop task pane.
 *
 * Mirrors the extension's “一键复制诊断信息”: only versions, enums and
 * numbers are recorded. Document text, file paths, document names and keys
 * never enter an event, by construction of the event types. Kept in memory
 * only (ring buffer), never persisted.
 */

import type { ThinkingLevel } from '../../../src/review/provider/thinking';
import type { DesktopBuildInfo } from '../build-info';
import type { HostStatus } from '../host/document-host';
import type { RevealRefusal } from '../host/reveal';
import type { WriteSupport } from '../host/text-write';
import type { DesktopReviewEvent } from '../review/review-controller';
import type { SelfTestDocumentResult } from './self-test';
import type { RunProbeResult } from './run-probe';

const MODEL_ID = /^[A-Za-z0-9._:@/+-]{1,128}$/u;
// Mirror src/ui/diagnostics.ts (A-25): reject URLs, key prefixes, UUIDs, IPs, host:port, and long unbroken runs.
const MODEL_ID_SECRET_LIKE = /:\/\/|^(?:sk|ak|pk|rk|key)[-_]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:^|[/@])[a-z0-9._-]+:\d{1,5}(?:\/|$)|(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?(?:\/|$)|(?:[0-9a-f]{4,}-){3,}[0-9a-f]{4,}|[A-Za-z0-9]{24,}/iu;

export function sanitizeModelId(value: unknown): string | null {
  return typeof value === 'string' && MODEL_ID.test(value) && !MODEL_ID_SECRET_LIKE.test(value) ? value : null;
}

export type DiagnosticEvent =
  | DesktopReviewEvent
  | { type: 'pane_opened' }
  | { type: 'key_set'; present: boolean }
  /** Model ids are sanitized at runtime (A-25) even though they normally come from the bundled catalog. */
  | { type: 'settings_changed'; model: string | null; thinking: ThinkingLevel }
  | { type: 'diagnostics_copied'; ok: boolean }
  | { type: 'mock_review'; on: boolean }
  | { type: 'layout_applied'; status: string; reason: string | null; text: string | null; paragraphs: number; blanks: number; sections: number;
      tableSkipped: number; unknownNumberSkipped: number; contentControlsSkipped?: number; headingSpansSkipped?: number;
      numberFontsWritten?: number; numberFontsFailed?: number; widthFixes?: number;
      attachmentBlanksRemoved?: number; attachmentLeadJoined?: number; ms: number }
  | { type: 'self_test'; documents: number; verified: number; locked: boolean }
  | { type: 'layout_checked'; source: 'live' | 'unavailable'; problems: number; uncertain: number; passed: number; elapsedMs: number }
  | { type: 'layout_reveal'; result: 'selected' | 'refused'; reason: RevealRefusal | null }
  | { type: 'update_check'; status: 'current' | 'available' | 'unknown' }
  | { type: 'update_reload' };

export type TimedDiagnosticEvent = DiagnosticEvent & { at: string };

export const MAX_DIAGNOSTIC_EVENTS = 50;

function sanitizeEvent(event: DiagnosticEvent): DiagnosticEvent {
  if (event.type === 'settings_changed') {
    return { ...event, model: sanitizeModelId(event.model) };
  }
  if (event.type === 'review_finished') {
    const requestedModel = event.requestedModel === undefined ? undefined : sanitizeModelId(event.requestedModel);
    const servedModel = event.servedModel === undefined ? undefined : sanitizeModelId(event.servedModel);
    return {
      ...event,
      ...(event.requestedModel === undefined ? {} : { requestedModel }),
      ...(event.servedModel === undefined ? {} : { servedModel }),
    };
  }
  return event;
}

export class DiagnosticsLog {
  private readonly events: TimedDiagnosticEvent[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  record(event: DiagnosticEvent): void {
    this.events.push({ ...sanitizeEvent(event), at: this.now().toISOString() });
    if (this.events.length > MAX_DIAGNOSTIC_EVENTS) this.events.splice(0, this.events.length - MAX_DIAGNOSTIC_EVENTS);
  }

  list(): readonly TimedDiagnosticEvent[] {
    return [...this.events];
  }
}

/** Chromium major version from the CEF user agent, e.g. 104. */
export function chromiumMajor(userAgent: string): number | null {
  const match = /Chrome\/(\d+)\./u.exec(userAgent);
  return match ? Number(match[1]) : null;
}

export function formatDesktopDiagnostics(input: {
  build: DesktopBuildInfo;
  host: HostStatus;
  userAgent: string;
  events: readonly TimedDiagnosticEvent[];
  writeSupport?: WriteSupport;
  /** Allowlisted summary from the shared `layoutDiagnostics` (ids, statuses, counts). */
  layout?: Record<string, unknown> | null;
  /** Test documents only: names, counts, reason codes and timings. */
  selfTest?: readonly SelfTestDocumentResult[] | null;
  /** Test documents only: character codes and raw values of one paragraph. */
  runProbe?: RunProbeResult | null;
}): string {
  return JSON.stringify({
    app: 'DocReview WPS 桌面版',
    desktopVersion: input.build.desktopVersion,
    extensionBaseline: input.build.extensionBaseline,
    baselineMarkedAt: input.build.baselineMarkedAt,
    buildMode: input.build.mode,
    builtAt: input.build.builtAt,
    gitHead: input.build.gitHead,
    wpsBuild: input.host.kind === 'ready' ? input.host.build : null,
    chromium: chromiumMajor(input.userAgent),
    ...(input.writeSupport === undefined ? {} : { writeSupport: input.writeSupport }),
    ...(input.layout === undefined || input.layout === null ? {} : { layout: input.layout }),
    ...(input.selfTest === undefined || input.selfTest === null ? {} : { selfTest: input.selfTest }),
    ...(input.runProbe === undefined || input.runProbe === null ? {} : { runProbe: input.runProbe }),
    events: input.events,
  }, null, 2);
}
