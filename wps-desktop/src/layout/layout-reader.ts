/**
 * Read-only layout reader for the WPS desktop object model.
 *
 * Walks every paragraph and section through public properties (Word-
 * compatible names), converts them into the native units the shared rules use
 * (1/20 pt, 1/100 character, alignment 1–4), and builds the same report the
 * extension shows: the PageSetup cards from `src/layout/report.ts` plus the
 * live findings from `live-rules.ts`. Every property read is guarded; a value
 * WPS does not expose stays undefined and becomes 无法确认. The whole text is
 * compared before and after the walk. Nothing is written.
 */

import { buildLayoutReport, type LayoutReport } from '../../../src/layout/report';
import type { LayoutValues } from '../../../src/layout/values';
import { activeDocument, documentIdentity, visibleParagraphIndices } from '../host/document-host';
import type { WpsRuntime } from '../host/wps-runtime';
import {
  evaluateLiveLayout,
  unavailableItems,
  type LayoutParagraphInput,
  type LayoutRunInput,
  type LayoutSectionInput,
  type NativeParagraphProps,
  type NativeRunProps,
  type NumberFontValues,
} from './live-rules';

/** Safety cap for the paragraph walk (each paragraph costs several bridge calls). */
export const MAX_LAYOUT_PARAGRAPHS = 5000;
const WD_UNDEFINED = 9999999;
const WD_LINE_SPACE_EXACTLY = 4;
const WD_STATISTIC_PAGES = 2;
const MM_PER_PT = 25.4 / 72;

type Obj = Record<string, unknown>;

function get(target: unknown, key: string): unknown {
  try {
    return target !== null && typeof target === 'object' ? (target as Obj)[key] : undefined;
  } catch {
    return undefined;
  }
}

function call(target: unknown, key: string, ...args: unknown[]): unknown {
  try {
    const fn = get(target, key);
    return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown).apply(target, args) : undefined;
  } catch {
    return undefined;
  }
}

/** Finite number other than Word's “mixed” sentinel. */
function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value !== WD_UNDEFINED && Math.abs(value) < 1_000_000 ? value : undefined;
}

function scaled(value: unknown, factor: number): number | undefined {
  const n = number(value);
  return n === undefined ? undefined : Math.round(n * factor);
}

/** Word booleans arrive as true/false or -1/0. */
function flag(value: unknown): boolean | undefined {
  if (value === true || value === -1) return true;
  if (value === false || value === 0) return false;
  return undefined;
}

function fontName(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : undefined;
}

/** WdParagraphAlignment (0 left, 1 centre, 2 right, 3 justify, 4+ distribute) → native 1–4 (5 = other). */
function alignment(value: unknown): number | undefined {
  const n = number(value);
  if (n === undefined) return undefined;
  return n >= 0 && n <= 3 ? n + 1 : 5;
}

function countOf(collection: unknown): number | undefined {
  const n = number(get(collection, 'Count'));
  return n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/** Per-character fallback cap; longer mixed paragraphs stay unconfirmed. */
const MAX_RUN_CHARACTERS = 2000;

/**
 * Dedicated Font.Color reader (do NOT route through `number()`, which rejects |v| >= 1_000_000).
 * Word BGR integers 0..0xffffff → "#rrggbb"; wdColorAutomatic (-16777216 / 0xff000000) → null;
 * wdUndefined (9999999) or unreadable values → undefined.
 */
function fontColor(value: unknown): string | null | undefined {
  if (value === -16777216 || value === 0xff000000) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    const r = value & 0xff;
    const g = (value >> 8) & 0xff;
    const b = (value >> 16) & 0xff;
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }
  return undefined;
}

function runProps(font: unknown): NativeRunProps {
  const bold = flag(get(font, 'Bold'));
  const color = fontColor(get(font, 'Color'));
  return {
    font_size_normal: scaled(get(font, 'Size'), 20),
    spacing: scaled(get(font, 'Spacing'), 20),
    character_scale: number(get(font, 'Scaling')),
    ...(color === undefined ? {} : { font_color: color }),
    ...(bold === undefined ? {} : { bold }),
  };
}

function runNames(font: unknown): Pick<LayoutRunInput, 'eastFont' | 'asciiFont'> {
  const eastFont = fontName(get(font, 'NameFarEast'));
  const asciiFont = fontName(get(font, 'NameAscii')) ?? fontName(get(font, 'Name'));
  return { ...(eastFont === undefined ? {} : { eastFont }), ...(asciiFont === undefined ? {} : { asciiFont }) };
}

function uniform(run: Omit<LayoutRunInput, 'content'>, text: string, rawBold: unknown, rawColor: unknown): boolean {
  const props = Object.values(run.props).every((value) => value !== undefined)
    && rawBold !== WD_UNDEFINED && rawColor !== WD_UNDEFINED;
  const east = run.eastFont !== undefined || !/(?=\S)[\u0250-\u{10FFFF}]/u.test(text);
  const ascii = run.asciiFont !== undefined || !/[\u0021-\u024f]/u.test(text);
  return props && east && ascii;
}

/**
 * Visible character runs of a paragraph: the paragraph mark is excluded (its
 * own formatting must not make the text look mixed); one run when the text
 * reads uniformly, otherwise per-character runs merged by format.
 */
/** The paragraph's Range without its paragraph mark (falls back to the whole Range). */
export function visibleRangeOf(document: unknown, range: unknown, text: string): unknown {
  const markPositions = text.endsWith('\r') || text.endsWith('\r\u0007') ? 1 : 0;
  const start = number(get(range, 'Start'));
  const end = number(get(range, 'End'));
  return start !== undefined && end !== undefined && end - markPositions >= start
    ? call(document, 'Range', start, end - markPositions) ?? range
    : range;
}

/**
 * A `Characters` item can span hidden positions next to its visible text: the
 * first character of a field result also covers the field code before it, the
 * last one the field end mark after it (WPS Mac 12.1, per-character probe).
 * Its Font then reads mixed. Narrow it to the visible character: the
 * one-character range at its end or its start whose text equals the item text.
 */
function visibleCharacter(document: unknown, character: unknown, value: string): unknown {
  const start = number(get(character, 'Start'));
  const end = number(get(character, 'End'));
  if (start === undefined || end === undefined || end - start <= value.length) return character;
  for (const [from, to] of [[end - value.length, end], [start, start + value.length]] as const) {
    const narrowed = call(document, 'Range', from, to);
    if (get(narrowed, 'Text') === value) return narrowed;
  }
  return character;
}

function readRuns(document: unknown, range: unknown, text: string): LayoutRunInput[] {
  const content = text.endsWith('\r\u0007') ? text.slice(0, -2) : text.endsWith('\r') ? text.slice(0, -1) : text;
  if (content.trim() === '') return [];
  const visible = visibleRangeOf(document, range, text);
  const font = get(visible, 'Font');
  const whole = { props: runProps(font), ...runNames(font) };
  if (uniform(whole, content, get(font, 'Bold'), get(font, 'Color'))) return [{ content, ...whole }];

  const characters = get(visible, 'Characters');
  const total = countOf(characters);
  if (total === undefined || total > MAX_RUN_CHARACTERS) return [{ content, ...whole }];
  const runs: LayoutRunInput[] = [];
  let signature = '';
  let cursor = 0;
  for (let index = 1; index <= total; index += 1) {
    const character = call(characters, 'Item', index);
    const value = get(character, 'Text');
    if (typeof value !== 'string') continue;
    const isControl = [...value].some((c) => c.charCodeAt(0) < 0x20);
    const found = !isControl ? content.indexOf(value, cursor) : -1;
    const at = found >= 0 ? found : cursor;
    if (!isControl) cursor = at + value.length;
    // Whitespace and control characters (paragraph/cell marks, field begin/separator/end) are not visible text.
    if (value.trim() === '' || isControl) continue;
    const charFont = get(visibleCharacter(document, character, value), 'Font');
    const run = { props: runProps(charFont), ...runNames(charFont) };
    const key = JSON.stringify(run);
    const last = runs.at(-1);
    if (last !== undefined && key === signature && (last.at ?? 0) + last.content.length === at) last.content += value;
    else runs.push({ content: value, at, ...run });
    signature = key;
  }
  return runs.length > 0 ? runs : [{ content, ...whole }];
}

export function readParagraph(paragraph: unknown, document?: unknown): LayoutParagraphInput {
  const range = get(paragraph, 'Range');
  const format = get(paragraph, 'Format') ?? get(range, 'ParagraphFormat');
  const text = get(range, 'Text');
  const tables = countOf(get(range, 'Tables'));
  const list = get(range, 'ListFormat');
  const listType = number(get(list, 'ListType'));
  const listString = get(list, 'ListString');
  const lineRule = number(get(format, 'LineSpacingRule'));
  const props: NativeParagraphProps = {
    horizontal_align_mode: alignment(get(format, 'Alignment')),
    first_line_indent_chars: scaled(get(format, 'CharacterUnitFirstLineIndent'), 100),
    first_line_indent_abs: scaled(get(format, 'FirstLineIndent'), 20),
    left_indent_chars: scaled(get(format, 'CharacterUnitLeftIndent'), 100),
    left_indent_abs: scaled(get(format, 'LeftIndent'), 20),
    line_spacing: {
      ...(lineRule === undefined ? {} : { rule: lineRule === WD_LINE_SPACE_EXACTLY ? 'exact' : 'other' }),
      ...(scaled(get(format, 'LineSpacing'), 20) === undefined ? {} : { value: scaled(get(format, 'LineSpacing'), 20) }),
    },
    para_margin_before: scaled(get(format, 'SpaceBefore'), 20),
    para_margin_after: scaled(get(format, 'SpaceAfter'), 20),
    para_margin_before_auto: flag(get(format, 'SpaceBeforeAuto')),
    para_margin_after_auto: flag(get(format, 'SpaceAfterAuto')),
    para_lineunit_margin_before: scaled(get(format, 'LineUnitBefore'), 100),
    para_lineunit_margin_after: scaled(get(format, 'LineUnitAfter'), 100),
    widow_control: flag(get(format, 'WidowControl')),
    keep_next: flag(get(format, 'KeepWithNext')),
    keep_lines: flag(get(format, 'KeepTogether')),
    page_break_before: flag(get(format, 'PageBreakBefore')),
    right_indent_chars: scaled(get(format, 'CharacterUnitRightIndent'), 100),
    right_indent_abs: scaled(get(format, 'RightIndent'), 20),
  };
  const paragraphText = typeof text === 'string' ? text : '';
  const inTable = tables === undefined || tables > 0;
  const numbered = listType !== undefined && listType !== 0;
  const numberingUnknown = !inTable && listType === undefined;
  return {
    text: paragraphText,
    inTable,
    props,
    runs: inTable ? [] : readRuns(document, range, paragraphText),
    ...(numbered ? { listLabel: typeof listString === 'string' ? listString : '' } : {}),
    ...(numberingUnknown ? { numberingUnknown: true } : {}),
    ...(numbered && !inTable ? { numberFont: readNumberFont(list, range, document) } : {}),
  };
}

function fontValues(font: unknown): NumberFontValues | undefined {
  if (font === undefined || font === null) return undefined;
  const name = (key: string) => {
    const value = get(font, key);
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  };
  const values: NumberFontValues = {};
  const east = name('NameFarEast'), ascii = name('NameAscii'), size = scaled(get(font, 'Size'), 20);
  if (east !== undefined) values.east = east;
  if (ascii !== undefined) values.ascii = ascii;
  if (size !== undefined) values.size = size;
  return values;
}

/** The list level's font (the number's own formatting) and the paragraph mark's font. */
function readNumberFont(list: unknown, range: unknown, document: unknown): NonNullable<LayoutParagraphInput['numberFont']> {
  const level = call(get(get(list, 'ListTemplate'), 'ListLevels'), 'Item', get(list, 'ListLevelNumber'));
  const end = number(get(range, 'End'));
  const mark = end !== undefined && end > 0 ? call(document, 'Range', end - 1, end) : undefined;
  const result: NonNullable<LayoutParagraphInput['numberFont']> = {};
  const levelFont = fontValues(get(level, 'Font'));
  const markFont = fontValues(get(mark, 'Font'));
  if (levelFont !== undefined) result.level = levelFont;
  if (markFont !== undefined) result.mark = markFont;
  return result;
}

export function readSection(section: unknown): LayoutSectionInput {
  const setup = get(section, 'PageSetup');
  const mm = (key: string) => {
    const value = number(get(setup, key));
    return value === undefined ? undefined : value * MM_PER_PT;
  };
  return {
    pageWidth: mm('PageWidth'),
    pageHeight: mm('PageHeight'),
    top: mm('TopMargin'),
    bottom: mm('BottomMargin'),
    left: mm('LeftMargin'),
    right: mm('RightMargin'),
    columns: countOf(get(setup, 'TextColumns')),
  };
}

function pageSetupValues(document: unknown): LayoutValues {
  const setup = get(call(get(document, 'Sections'), 'Item', 1), 'PageSetup');
  const values: LayoutValues = {};
  for (const [key, source] of [['pageWidth', 'PageWidth'], ['pageHeight', 'PageHeight'], ['topMargin', 'TopMargin'],
    ['bottomMargin', 'BottomMargin'], ['leftMargin', 'LeftMargin'], ['rightMargin', 'RightMargin']] as const) {
    const value = number(get(setup, source));
    if (value !== undefined) values[key] = value;
  }
  return values;
}

export interface LayoutReadOptions {
  now?: () => number;
  /** Lets the pane repaint during long walks. */
  pause?: () => Promise<void>;
}

const defaultPause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function readDesktopLayout(runtime: WpsRuntime | null, options: LayoutReadOptions = {}): Promise<LayoutReport> {
  const now = options.now ?? (() => performance.now());
  const pause = options.pause ?? defaultPause;
  const began = now();
  const unavailable = (reason: Parameters<typeof unavailableItems>[0]): LayoutReport => {
    const base = buildLayoutReport({});
    return { ...base, items: [...base.items, ...unavailableItems(reason)] };
  };
  try {
    if (runtime === null) return unavailable('当前格式读取失败，请稍后重新检查');
    const document = activeDocument(runtime);
    if (document === null) return unavailable('当前格式读取失败，请稍后重新检查');
    const identity = documentIdentity(document);
    const before = String(document.Content.Text);
    const paragraphsCollection = get(document, 'Paragraphs');
    const total = countOf(paragraphsCollection);
    if (total === undefined || total < 1 || total > MAX_LAYOUT_PARAGRAPHS) return unavailable('正文结构不可读或超过安全上限');

    // Deleted (tracked) paragraphs are left out, so paragraph numbers match what the user sees.
    const shown = visibleParagraphIndices(paragraphsCollection);
    if (shown === null) return unavailable('当前格式读取失败，请稍后重新检查');
    const paragraphs: LayoutParagraphInput[] = [];
    let slice = now();
    for (const index of shown) {
      if (now() - slice > 40) {
        await pause();
        slice = now();
      }
      paragraphs.push(readParagraph(call(paragraphsCollection, 'Item', index), document));
    }
    const sectionsCollection = get(document, 'Sections');
    const sectionCount = countOf(sectionsCollection) ?? 0;
    const sections: LayoutSectionInput[] = [];
    for (let index = 1; index <= Math.min(sectionCount, 200); index += 1) sections.push(readSection(call(sectionsCollection, 'Item', index)));
    const pages = number(call(document, 'ComputeStatistics', WD_STATISTIC_PAGES));

    const after = activeDocument(runtime);
    if (after === null || documentIdentity(after) !== identity || String(after.Content.Text) !== before) {
      return unavailable('读取期间文档发生变化，请重新检查');
    }
    const base = buildLayoutReport(pageSetupValues(document));
    const live = evaluateLiveLayout({ paragraphs, sections, ...(pages === undefined ? {} : { pages }), elapsedMs: now() - began });
    return { ...base, items: [...base.items, ...live] };
  } catch {
    return unavailable('当前格式读取失败，请稍后重新检查');
  }
}
