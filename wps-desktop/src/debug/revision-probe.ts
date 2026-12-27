/**
 * Track-changes probe (test documents only, modifies the document).
 *
 * Records how WPS reports revisions and the revision view, whether deleted
 * revision text appears in `Content.Text`, and what a text replacement, a font
 * size change and an empty-paragraph deletion do while track changes is on.
 * Then switches the window to the final view, reads again and restores the
 * view. Output is numbers, booleans and WPS enum values only; the markers it
 * looks for are fixed words of the synthetic corpus (docreview-test-12/13).
 */

import { activeDocument, documentIdentity } from '../host/document-host';
import type { WpsRuntime } from '../host/wps-runtime';
import { isMockDocument } from '../model/mock-reviewer';

type Obj = Record<string, unknown>;
const get = (target: unknown, key: string): unknown => {
  try {
    return target !== null && typeof target === 'object' ? (target as Obj)[key] : undefined;
  } catch (error) {
    return `error:${error instanceof Error ? error.name : 'unknown'}`;
  }
};
const set = (target: unknown, key: string, value: unknown): string => {
  try {
    (target as Obj)[key] = value;
    return 'ok';
  } catch (error) {
    return `error:${error instanceof Error ? error.name : 'unknown'}`;
  }
};
const call = (target: unknown, key: string, ...args: unknown[]): unknown => {
  try {
    const fn = get(target, key);
    return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(target, args) : 'no-method';
  } catch (error) {
    return `error:${error instanceof Error ? error.name : 'unknown'}`;
  }
};
const scalar = (value: unknown): unknown => (value === null || ['number', 'boolean', 'string'].includes(typeof value) ? value : typeof value);

const VIEW_KEYS = ['ShowRevisionsAndComments', 'RevisionsView', 'MarkupMode', 'Type', 'ShowInsertionsAndDeletions', 'ShowFormatChanges'];

function viewOf(runtime: WpsRuntime, document: unknown): unknown {
  const window = get(document, 'ActiveWindow') ?? get(runtime, 'ActiveWindow');
  return get(window, 'View');
}

function readView(view: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { available: view !== undefined && view !== null };
  for (const key of VIEW_KEYS) out[key] = scalar(get(view, key));
  const filter = get(view, 'RevisionsFilter');
  out.filter = filter === undefined ? 'missing' : { Markup: scalar(get(filter, 'Markup')), View: scalar(get(filter, 'View')) };
  return out;
}

function readText(document: unknown) {
  const text = String(get(get(document, 'Content'), 'Text') ?? '');
  const paragraphs = get(document, 'Paragraphs');
  return {
    length: text.length,
    paragraphs: scalar(get(paragraphs, 'Count')),
    deletedMarker: text.includes('被删除的'),
    insertedMarker: text.includes('新增的'),
    oldTypo: text.includes('按排'),
    fixedTypo: text.includes('安排'),
    revisions: scalar(get(get(document, 'Revisions'), 'Count')),
  };
}

function revisionItems(document: unknown, max = 12) {
  const revisions = get(document, 'Revisions');
  const total = Number(get(revisions, 'Count'));
  const items: unknown[] = [];
  for (let index = 1; index <= Math.min(Number.isSafeInteger(total) ? total : 0, max); index += 1) {
    const item = call(revisions, 'Item', index);
    const range = get(item, 'Range');
    items.push({ type: scalar(get(item, 'Type')), start: scalar(get(range, 'Start')), end: scalar(get(range, 'End')), length: String(get(range, 'Text') ?? '').length });
  }
  return items;
}

function paragraphIndexContaining(document: unknown, marker: string): number | null {
  const paragraphs = get(document, 'Paragraphs');
  const total = Number(get(paragraphs, 'Count'));
  for (let index = 1; index <= Math.min(Number.isSafeInteger(total) ? total : 0, 200); index += 1) {
    if (String(get(get(call(paragraphs, 'Item', index), 'Range'), 'Text') ?? '').includes(marker)) return index;
  }
  return null;
}

export function probeRevisions(runtime: WpsRuntime | null): unknown {
  const document = runtime === null ? null : activeDocument(runtime);
  if (runtime === null || document === null || !isMockDocument(documentIdentity(document))) return { ok: false, reason: 'not-test-document' };
  const view = viewOf(runtime, document);
  const before = { track: scalar(get(document, 'TrackRevisions')), view: readView(view), text: readText(document), items: revisionItems(document) };

  // 1. Replace the typo 按排 → 安排 through a Range built from Content.Text positions.
  const text = String(get(get(document, 'Content'), 'Text') ?? '');
  const at = text.indexOf('按排');
  const range = at < 0 ? null : call(document, 'Range', at, at + 2);
  const textWrite = {
    found: at >= 0,
    rangeText: range === null ? null : String(get(range, 'Text') ?? '') === '按排',
    write: range === null ? 'skipped' : set(range, 'Text', '安排'),
    after: readText(document),
    items: revisionItems(document),
  };

  // 2. Font size of the paragraph with 贯切 (written as 14 pt in the corpus) → 16 pt.
  const sizeIndex = paragraphIndexContaining(document, '贯切');
  const sizeRange = sizeIndex === null ? null : get(call(get(document, 'Paragraphs'), 'Item', sizeIndex), 'Range');
  const font = get(sizeRange, 'Font');
  const sizeBefore = scalar(get(font, 'Size'));
  const formatWrite = {
    paragraph: sizeIndex,
    sizeBefore,
    write: font === undefined ? 'skipped' : set(font, 'Size', 16),
    sizeAfter: scalar(get(font, 'Size')),
    after: readText(document),
    items: revisionItems(document),
  };

  // 3. Delete the first empty paragraph under the title (paragraph 2).
  const blank = get(call(get(document, 'Paragraphs'), 'Item', 2), 'Range');
  const blankText = String(get(blank, 'Text') ?? '');
  const blankDelete = {
    isBlank: blankText === '\r',
    result: blankText === '\r' ? scalar(call(blank, 'Delete')) : 'skipped',
    after: readText(document),
    paragraph2Length: String(get(get(call(get(document, 'Paragraphs'), 'Item', 2), 'Range'), 'Text') ?? '').length,
    items: revisionItems(document),
  };

  // 4. Final view: read again, then restore the original view settings.
  const original = { show: get(view, 'ShowRevisionsAndComments'), view: get(view, 'RevisionsView') };
  const filter = get(view, 'RevisionsFilter');
  const originalFilter = { markup: get(filter, 'Markup'), view: get(filter, 'View') };
  const switchResult = {
    show: set(view, 'ShowRevisionsAndComments', false),
    view: set(view, 'RevisionsView', 0),
    filterMarkup: filter === undefined ? 'missing' : set(filter, 'Markup', 0),
    filterView: filter === undefined ? 'missing' : set(filter, 'View', 0),
  };
  const finalView = { view: readView(view), text: readText(document) };
  const restore = {
    show: set(view, 'ShowRevisionsAndComments', original.show),
    view: set(view, 'RevisionsView', original.view),
    filterMarkup: filter === undefined ? 'missing' : set(filter, 'Markup', originalFilter.markup),
    filterView: filter === undefined ? 'missing' : set(filter, 'View', originalFilter.view),
    after: readView(view),
  };
  return { ok: true, before, textWrite, formatWrite, blankDelete, switchResult, finalView, restore };
}
