/**
 * Read-only access to the active WPS desktop document.
 *
 * The skeleton reads the full text once and reports counts. The raw text is
 * normalized and fingerprinted with the shared `src/document` modules so the
 * later review flow binds to the same snapshot shape as the browser
 * extension. Text and fingerprint stay in the task pane's memory only.
 */

import { fingerprintRawText } from '../../../src/document/fingerprint';
import { normalizeLineEndings } from '../../../src/document/normalizer';
import type { WpsRuntime } from './wps-runtime';

export type HostStatus =
  | { kind: 'unavailable' }
  | { kind: 'ready'; build: string };

export type DocumentReadResult =
  | { ok: true; snapshot: DesktopDocumentSnapshot }
  | { ok: false; code: DocumentReadErrorCode };

export type DocumentReadErrorCode = 'host_unavailable' | 'no_active_document' | 'read_failed';

export interface DesktopDocumentSnapshot {
  rawText: string;
  normalizedText: string;
  fingerprint: string;
  paragraphCount: number;
  /** Characters excluding paragraph/line breaks, for display only. */
  characterCount: number;
}

export function getHostStatus(runtime: WpsRuntime | null): HostStatus {
  if (runtime === null) return { kind: 'unavailable' };
  try {
    return { kind: 'ready', build: String(runtime.WpsApplication().Build) };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function readActiveDocument(runtime: WpsRuntime | null): Promise<DocumentReadResult> {
  if (runtime === null) return { ok: false, code: 'host_unavailable' };
  let rawText: string;
  let paragraphCount: number;
  try {
    const document = runtime.WpsApplication().ActiveDocument;
    if (document == null) return { ok: false, code: 'no_active_document' };
    rawText = String(document.Content.Text);
    paragraphCount = Number(document.Paragraphs.Count);
  } catch {
    return { ok: false, code: 'read_failed' };
  }
  const { normalizedText } = normalizeLineEndings(rawText);
  return {
    ok: true,
    snapshot: {
      rawText,
      normalizedText,
      fingerprint: await fingerprintRawText(rawText),
      paragraphCount,
      characterCount: normalizedText.replace(/[\n\v\f]/gu, '').length,
    },
  };
}
