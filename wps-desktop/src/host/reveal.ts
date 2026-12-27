/**
 * Read-only jump: select a span or a paragraph so WPS scrolls to it.
 *
 * Nothing is written. The target is bound to what the caller read: the active
 * document must still be the same document with the same `Content.Text`;
 * otherwise the jump is refused instead of landing on shifted text.
 */

import { activeDocument, documentIdentity, visibleParagraphIndices } from './document-host';
import { rangeForSpan } from './text-write';
import type { WpsRange, WpsRuntime } from './wps-runtime';

export type RevealRefusal = 'document-changed' | 'range-mismatch' | 'unsupported';
export type RevealOutcome = { ok: true } | { ok: false; reason: RevealRefusal };

/** Identity and full raw text of the document the target was computed from. */
export interface RevealBinding {
  identity: string;
  rawText: string;
}

function bound(runtime: WpsRuntime, binding: RevealBinding) {
  const document = activeDocument(runtime);
  if (document === null || documentIdentity(document) !== binding.identity) return null;
  try {
    return String(document.Content.Text ?? '') === binding.rawText ? document : null;
  } catch {
    return null;
  }
}

function select(range: WpsRange | null | undefined): RevealOutcome {
  if (range === null || range === undefined) return { ok: false, reason: 'range-mismatch' };
  if (typeof range.Select !== 'function') return { ok: false, reason: 'unsupported' };
  try {
    range.Select();
    return { ok: true };
  } catch {
    return { ok: false, reason: 'unsupported' };
  }
}

/** Selects `Content.Text` offsets [rawStart, rawEnd) after checking they still read as `expected`. */
export function revealTextSpan(runtime: WpsRuntime, binding: RevealBinding & { rawStart: number; rawEnd: number; expected: string }): RevealOutcome {
  const document = bound(runtime, binding);
  if (document === null) return { ok: false, reason: 'document-changed' };
  if (typeof document.Range !== 'function') return { ok: false, reason: 'unsupported' };
  if (binding.expected.length === 0 || binding.rawText.slice(binding.rawStart, binding.rawEnd) !== binding.expected) {
    return { ok: false, reason: 'range-mismatch' };
  }
  try {
    return select(rangeForSpan(document, binding.rawStart, binding.rawEnd, binding.expected));
  } catch {
    return { ok: false, reason: 'range-mismatch' };
  }
}

/** Selects the visible text of paragraph `paragraph` (1-based, as numbered by the layout check). */
export function revealParagraph(runtime: WpsRuntime, binding: RevealBinding & { paragraph: number }): RevealOutcome {
  const document = bound(runtime, binding);
  if (document === null) return { ok: false, reason: 'document-changed' };
  try {
    const paragraphs = document.Paragraphs;
    // Numbered like the layout check: deleted (tracked) paragraphs do not count.
    const index = visibleParagraphIndices(paragraphs)?.[binding.paragraph - 1];
    if (!Number.isSafeInteger(binding.paragraph) || binding.paragraph < 1 || index === undefined) {
      return { ok: false, reason: 'range-mismatch' };
    }
    const range = paragraphs.Item(index).Range;
    const start = Number(range.Start);
    const end = Number(range.End);
    // Leave the paragraph mark out so the selection does not run into the next line.
    // On a visibly empty paragraph that still carries hidden deleted text, do not select the hidden span.
    const visibleText = String(range.Text ?? '').replace(/\r$/u, '');
    const visible = Number.isSafeInteger(start) && Number.isSafeInteger(end) && typeof document.Range === 'function'
      ? visibleText.length === 0 ? document.Range(start, start) : end - 1 > start ? document.Range(start, end - 1) : range
      : range;
    return select(visible);
  } catch {
    return { ok: false, reason: 'range-mismatch' };
  }
}
