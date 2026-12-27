/**
 * Read-only access to the active WPS desktop document.
 *
 * The raw text is normalized and fingerprinted with the shared `src/document`
 * modules so the review flow binds to the same snapshot shape as the browser
 * extension. Text, fingerprint and the document identity stay in the task
 * pane's memory only; the identity (the document's `FullName`) is compared
 * locally and never sent to a model or written to diagnostics.
 */

import { fingerprintRawText } from '../../../src/document/fingerprint';
import { normalizeLineEndings } from '../../../src/document/normalizer';
import type { WpsDocument, WpsRuntime } from './wps-runtime';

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
  /** normalized boundary → raw boundary, from the same `normalizeLineEndings` call. */
  boundaryMap: readonly number[];
  fingerprint: string;
  /** Opaque local identity of the document this text was read from; null when WPS does not expose one. */
  identity: string | null;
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

export function documentIdentity(document: WpsDocument): string | null {
  try {
    const name = document.FullName;
    return typeof name === 'string' && name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

export function activeDocument(runtime: WpsRuntime): WpsDocument | null {
  return runtime.WpsApplication().ActiveDocument ?? null;
}

export async function readActiveDocument(runtime: WpsRuntime | null): Promise<DocumentReadResult> {
  if (runtime === null) return { ok: false, code: 'host_unavailable' };
  let rawText: string;
  let paragraphCount: number;
  let identity: string | null;
  try {
    const document = activeDocument(runtime);
    if (document === null) return { ok: false, code: 'no_active_document' };
    identity = documentIdentity(document);
    const raw = document.Content?.Text;
    if (typeof raw !== 'string' || raw.length > 1_000_000) return { ok: false, code: 'read_failed' };
    rawText = raw;
    paragraphCount = Number(document.Paragraphs.Count);
  } catch {
    return { ok: false, code: 'read_failed' };
  }
  const { normalizedText, normalizedBoundaryToRawBoundary } = normalizeLineEndings(rawText);
  return {
    ok: true,
    snapshot: {
      rawText,
      normalizedText,
      boundaryMap: normalizedBoundaryToRawBoundary,
      fingerprint: await fingerprintRawText(rawText),
      identity,
      paragraphCount,
      characterCount: normalizedText.replaceAll('\u0007', '').replace(/[\n\v\f]/gu, '').length,
    },
  };
}

/**
 * 1-based indices of the paragraphs that show in the document. With track changes on, a deleted
 * paragraph stays in `Paragraphs`, but its Range reads '' (WPS 12.1 test: deleted revision text,
 * paragraph mark included, is left out of every `Text` read while its story positions remain).
 * Every paragraph number shown to the user counts only these. Null when the collection is unreadable.
 */
export function visibleParagraphIndices(paragraphs: unknown): number[] | null {
  try {
    const collection = paragraphs as { Count: number; Item(index: number): { Range: { Text: string } } };
    const total = Number(collection.Count);
    if (!Number.isSafeInteger(total) || total < 0 || total > 50_000) return null;
    const indices: number[] = [];
    for (let index = 1; index <= total; index += 1) {
      if (String(collection.Item(index).Range.Text ?? '') !== '') indices.push(index);
    }
    return indices;
  } catch {
    return null;
  }
}
