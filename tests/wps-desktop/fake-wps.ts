/**
 * Minimal in-memory WPS desktop object model for desktop add-in tests.
 *
 * Positions follow the WPS Mac 12.1 behaviour observed in the corpus run:
 * a table cell/row mark reads as `\r\u0007` in `Content.Text` but occupies
 * one story position, and field code characters occupy positions without
 * appearing in the text. Option spans (tables, fields, fonts) are given in
 * `Content.Text` offsets. With `trackRevisions`, a write keeps what it replaces
 * as deleted revision text: positions that read as '' (a deleted paragraph mark
 * still ends a paragraph, whose Range then reads ''), as WPS 12.1 does.
 */

import type { WpsDocument, WpsFont, WpsRange, WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

export interface FakeDocumentOptions {
  text: string;
  fullName?: string;
  trackRevisions?: boolean;
  revisions?: number;
  /** [start, end) text spans treated as inside a table / field / content control. */
  tables?: [number, number][];
  fields?: [number, number][];
  contentControls?: [number, number][];
  /** Hidden field-code characters: `count` positions before text offset `at`. */
  hiddenCodes?: { at: number; count: number }[];
  /** Deleted revision paragraph marks (hidden, still paragraph ends) right before these text offsets. */
  deletedMarks?: number[];
  /** [start, end) text spans with a different font name. */
  otherFont?: [number, number][];
  /** paragraph index (0-based) → automatic number label */
  listLabels?: Record<number, string>;
  /** paragraph index (0-based) → list id: numbered 一、二、… in order within each list, like a live list. */
  autoLists?: Record<number, string>;
  /** `RemoveNumbers` does nothing (simulates a host that ignores it). */
  removeIgnored?: boolean;
  /** Optional per-paragraph trailing character for list levels (1 = space). */
  trailingCharacter?: number;
  /** Optional font color value returned by Range.Font.Color. */
  fontColor?: number;
  /** Make `Range.Text =` throw (optionally after changing the text). */
  writeThrows?: 'before-change' | 'after-change';
  /** Text produced instead of the requested one (simulates an unverifiable write). */
  corruptWrite?: string;
}

const overlaps = (spans: [number, number][] | undefined, start: number, end: number) =>
  (spans ?? []).some(([a, b]) => (start === end ? start >= a && start < b : start < b && a < end)) ? 1 : 0;

/** Story positions holding a deleted paragraph mark: hidden, but still the end of a paragraph. */
const DELETED_MARK = '\u0000mark';
const visible = (chunk: string) => (chunk === DELETED_MARK ? '' : chunk);

/** One entry per story position: a character, a `\r\u0007` cell mark, or '' for a hidden code character. */
function buildChunks(text: string, hidden: readonly { at: number; count: number }[] = [], marks: readonly number[] = []): string[] {
  const chunks: string[] = [];
  let offset = 0;
  const pushHidden = () => {
    for (const code of hidden) if (code.at === offset) for (let i = 0; i < code.count; i += 1) chunks.push('');
    for (const at of marks) if (at === offset) chunks.push(DELETED_MARK);
  };
  while (offset < text.length) {
    pushHidden();
    if (text[offset] === '\r' && text[offset + 1] === '\u0007') {
      chunks.push('\r\u0007');
      offset += 2;
    } else {
      chunks.push(text[offset]!);
      offset += 1;
    }
  }
  pushHidden();
  return chunks;
}

export class FakeDocument {
  chunks: string[];
  writes = 0;
  /** Story positions of the last `Range.Select()`. */
  selection: [number, number] | null = null;
  /** Paragraphs (0-based) whose automatic number was removed. */
  removed = new Set<number>();
  /** Per-paragraph indent state for Format reads/writes in numbering conversion tests. */
  formats = new Map<number, Record<string, number>>();

  constructor(public options: FakeDocumentOptions) {
    this.chunks = buildChunks(options.text, options.hiddenCodes, options.deletedMarks);
  }

  get text(): string {
    return this.chunks.map(visible).join('');
  }

  /** `Text` of story positions [start, end). */
  textBetween(start: number, end: number): string {
    return this.chunks.slice(start, end).map(visible).join('');
  }

  /** Replaces the whole text (hidden code positions are dropped). */
  set text(value: string) {
    this.chunks = buildChunks(value);
  }

  textOffsetOf(position: number): number {
    return this.textBetween(0, position).length;
  }

  paragraphAt(position: number): number {
    return this.text.slice(0, this.textOffsetOf(position)).split('\r').length - 1;
  }

  range(start: number, end: number): WpsRange {
    return rangeOf(this, start, end);
  }

  formatOf(paragraph: number): Record<string, number> {
    let fmt = this.formats.get(paragraph);
    if (fmt === undefined) {
      fmt = {
        LeftIndent: 0,
        FirstLineIndent: 0,
        RightIndent: 0,
        CharacterUnitLeftIndent: 0,
        CharacterUnitFirstLineIndent: 0,
        CharacterUnitRightIndent: 0,
      };
      this.formats.set(paragraph, fmt);
    }
    return fmt;
  }

  /** What `ListFormat` reports for a paragraph (0-based). */
  listFormatOf(paragraph: number) {
    const lists = this.options.autoLists ?? {};
    const list = this.removed.has(paragraph) ? undefined : lists[paragraph];
    if (list !== undefined) {
      const ordinal = Object.keys(lists).map(Number).filter((p) => p <= paragraph && lists[p] === list && !this.removed.has(p)).length;
      const ids = [...new Set(Object.values(lists))];
      const trailing = this.options.trailingCharacter;
      return {
        ListType: 4, ListString: `${'一二三四五六七八九十'[ordinal - 1]}、`, ListLevelNumber: 1,
        List: { Range: { Start: ids.indexOf(list) * 1000, End: ids.indexOf(list) * 1000 + 1 } },
        ...(trailing === undefined ? {} : { ListTemplate: { ListLevels: { Item: () => ({ TrailingCharacter: trailing }) } } }),
        RemoveNumbers: () => { if (!this.options.removeIgnored) this.removed.add(paragraph); },
      };
    }
    const label = this.options.listLabels?.[paragraph];
    return { ListType: label === undefined ? 0 : 4, ListString: label ?? '', ListLevelNumber: label?.startsWith('（') ? 2 : 1 };
  }

  /** Story-position bounds of each paragraph (a paragraph ends at `\r` or a cell mark). */
  paragraphBounds(): [number, number][] {
    const bounds: [number, number][] = [];
    let from = 0;
    this.chunks.forEach((chunk, at) => {
      if (chunk.startsWith('\r') || chunk === DELETED_MARK) { bounds.push([from, at + 1]); from = at + 1; }
    });
    if (from < this.chunks.length) bounds.push([from, this.chunks.length]);
    return bounds;
  }

  asWps(): WpsDocument {
    return documentOf(this);
  }
}

function rangeOf(doc: FakeDocument, start: number, end: number): WpsRange {
  const a = doc.textOffsetOf(start);
  const b = doc.textOffsetOf(end);
  const font: WpsFont = {
    get Name() { return overlaps(doc.options.otherFont, a, b) && !(doc.options.otherFont ?? []).some(([x, y]) => x <= a && b <= y) ? '' : '仿宋_GB2312'; },
    NameFarEast: '仿宋_GB2312',
    Size: 16,
    ...(doc.options.fontColor === undefined ? {} : { Color: doc.options.fontColor }),
    Bold: 0,
    Italic: 0,
    Underline: 0,
  };
  return {
    get Text() { return doc.textBetween(start, end); },
    set Text(value: string) {
      if (doc.options.writeThrows === 'before-change') throw new Error('write blocked');
      const replacement = Array.from(doc.options.corruptWrite ?? value);
      // Track changes: the replaced content stays as hidden deleted revision text after the insertion.
      const kept = doc.options.trackRevisions === true
        ? doc.chunks.slice(start, end).map((chunk) => (chunk.startsWith('\r') || chunk === DELETED_MARK ? DELETED_MARK : '')) : [];
      doc.chunks.splice(start, end - start, ...replacement, ...kept);
      doc.writes += 1;
      if (doc.options.writeThrows === 'after-change') throw new Error('write threw late');
    },
    Start: start,
    End: end,
    Select: () => { doc.selection = [start, end]; },
    get ListFormat() { return doc.listFormatOf(doc.paragraphAt(start)); },
    Font: font,
    Fields: { Count: overlaps(doc.options.fields, a, b) },
    Tables: { Count: overlaps(doc.options.tables, a, b) },
    ContentControls: { Count: overlaps(doc.options.contentControls, a, b) },
    Paragraphs: {
      Count: 1,
      Item: () => ({
        Range: { Text: '', ListFormat: doc.listFormatOf(doc.paragraphAt(start)) },
      }),
    },
  };
}

function documentOf(doc: FakeDocument): WpsDocument {
  return {
    get Content() { return doc.range(0, doc.chunks.length); },
    Paragraphs: {
      get Count() { return doc.paragraphBounds().length; },
      Item: (index: number) => {
        const [a, b] = doc.paragraphBounds()[index - 1]!;
        return { Format: doc.formatOf(doc.paragraphAt(a)), Range: doc.range(a, b) };
      },
    },
    FullName: doc.options.fullName ?? '/tmp/合成测试.docx',
    TrackRevisions: doc.options.trackRevisions ?? false,
    Revisions: { Count: doc.options.revisions ?? 0 },
    Range: (start: number, end: number) => doc.range(start, end),
  };
}

export function fakeRuntime(document: FakeDocument | null, build = '12.1.28496.28496'): WpsRuntime & { setDocument(next: FakeDocument | null): void } {
  let current = document;
  return {
    WpsApplication: () => ({ Build: build, get ActiveDocument() { return current?.asWps() ?? null; } }),
    CreateTaskPane: () => { throw new Error('not used'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
    setDocument(next) { current = next; },
  };
}
