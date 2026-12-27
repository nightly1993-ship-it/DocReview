/**
 * Desktop port of the extension's live layout rules.
 *
 * Source of truth: `src/wps/one-shot-live-layout-read.ts` (a self-contained
 * MAIN function that cannot import shared modules). The role recognition,
 * baselines, per-paragraph checks and the finding texts below follow it line
 * by line so `src/ui/layout-view.ts` renders desktop results exactly like the
 * extension's. Inputs use the same native units as that reader (1/20 pt,
 * 1/100 character, alignment 1 left / 2 centre / 3 right / 4 justify);
 * `layout-reader.ts` converts the WPS desktop object model into them.
 * When `sync-map.json` reports the extension reader as changed, port the
 * difference here.
 *
 * Runs: the reader excludes the paragraph mark and returns one run when the
 * visible text has one format, otherwise per-character runs merged by format
 * (whitespace skipped), like the native reader's visible character runs.
 * Differences by necessity (the desktop object model has no equivalent): no
 * revision-hidden text, no automatic-number sequence data, no font-resource
 * state, no locator excerpts. The number font comes from the list level's Font
 * (an unset level reads as WPS defaults, so the paragraph mark decides then).
 */

import type { LayoutFinding, LayoutParagraphFinding } from '../../../src/layout/report';

export type Kind = 'title' | 'recipient' | 'date' | 'signature' | 'note' | 'caption' | 'attachment' | 'h1' | 'h2' | 'h3' | 'h4' | 'body' | 'unknown';
type Check = 'font' | 'size' | 'spacing' | 'scaling' | 'color' | 'indent' | 'alignment' | 'line' | 'before' | 'after' | 'widow' | 'width';
type State = 'match' | 'mismatch' | 'unchecked';

export interface NativeParagraphProps {
  horizontal_align_mode?: number;
  first_line_indent_chars?: number;
  first_line_indent_abs?: number;
  left_indent_chars?: number;
  left_indent_abs?: number;
  line_spacing?: { rule?: string; value?: number };
  para_margin_before?: number;
  para_margin_after?: number;
  para_margin_before_auto?: boolean;
  para_margin_after_auto?: boolean;
  para_lineunit_margin_before?: number;
  para_lineunit_margin_after?: number;
  widow_control?: boolean;
  keep_next?: boolean;
  keep_lines?: boolean;
  page_break_before?: boolean;
  right_indent_chars?: number;
  right_indent_abs?: number;
}

export interface NativeRunProps {
  font_size_normal?: number;
  spacing?: number;
  character_scale?: number;
  /** "#rrggbb" or null (automatic, treated as black). */
  font_color?: string | null;
  bold?: boolean;
}

export interface LayoutRunInput {
  /** Visible text of the run (no paragraph mark, not whitespace-only). Local only. */
  content: string;
  /** Optional 0-based UTF-16 offset in the paragraph text (used for run-in heading split). */
  at?: number;
  props: NativeRunProps;
  eastFont?: string;
  asciiFont?: string;
}

export interface LayoutParagraphInput {
  /** Paragraph text including its trailing paragraph mark. Local only. */
  text: string;
  inTable: boolean;
  props: NativeParagraphProps;
  runs: readonly LayoutRunInput[];
  /** Automatic number label; undefined when the paragraph has none. */
  listLabel?: string;
  /** True when the host could not confirm whether the paragraph carries automatic numbering. */
  numberingUnknown?: boolean;
  /** Numbered paragraphs only: the list level's font and the paragraph mark's font. */
  numberFont?: { level?: NumberFontValues; mark?: NumberFontValues };
}

/** Font of an automatic number; size in 1/20 pt like `font_size_normal`. */
export interface NumberFontValues {
  east?: string;
  ascii?: string;
  size?: number;
}

export interface LayoutSectionInput {
  /** Millimetres; undefined when PageSetup does not expose the value. */
  pageWidth?: number;
  pageHeight?: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  columns?: number;
}

export interface LiveLayoutInput {
  paragraphs: readonly LayoutParagraphInput[];
  sections: readonly LayoutSectionInput[];
  pages?: number;
  elapsedMs: number;
}

interface Row {
  paragraph: number;
  kind: Kind;
  checks: Partial<Record<Check, State>>;
  fonts: string[];
  observed?: Partial<Record<Check, string>>;
  expected?: Partial<Record<Check, string>>;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10_000_000;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function liveItem(id: string, label: string, expected: string, observed: string, status: State = 'unchecked'): LayoutFinding {
  return {
    id: `live-${id}`, label, expected, observed: observed.slice(0, 128), status, source: 'live-editor',
    ...(status === 'unchecked' ? { reason: 'api-unsupported' as const } : {}),
  };
}

/** The extension reader's fixed unavailable texts (see LIVE_UNAVAILABLE in layout-view). */
export function unavailableItems(reason: '正文结构不可读或超过安全上限' | '读取期间文档发生变化，请重新检查' | '当前格式读取失败，请稍后重新检查'): LayoutFinding[] {
  return [liveItem('state', '当前编辑器格式', '读取当前有效格式', reason)];
}

// Same ordinal rules as the apply path and the saved check.
export function heading(label: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined {
  if (/^[零〇一二三四五六七八九十百千]+、/u.test(label)) return 'h1';
  if (/^[（(][零〇一二三四五六七八九十百千]+[）)]/u.test(label)) return 'h2';
  if (/^[0-9０-９]+[.．](?![0-9０-９])/u.test(label)) return 'h3';
  if (/^[（(][0-9０-９]+[）)]/u.test(label)) return 'h4';
  return undefined;
}

const roleLine = (value: string): string | undefined =>
  value.includes('\u0007') ? undefined : value.replace(/[\r\n]+/gu, ' ').trim();

export function isDateLine(value: string): boolean {
  const line = roleLine(value);
  return line !== undefined && line.length <= 24 &&
    /^(?:[0-9０-９]{4}|[〇零一二三四五六七八九]{4})\s*年\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*月\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*日\s*。?$/u.test(line);
}

export function isNoteLine(value: string): boolean {
  const line = roleLine(value);
  return line !== undefined && line.length <= 80 && /^[（(]?\s*(?:联系人|联系电话|联系方式)/u.test(line);
}

export function isSignatureCandidate(value: string): boolean {
  const line = roleLine(value);
  return line !== undefined && line.length >= 2 && line.length <= 30 &&
    !/[。！？；：:，,]/u.test(line) && heading(line) === undefined && !isDateLine(line) && !isNoteLine(line) &&
    !/^(?:特此|此复|此致|专此|谨此|妥否|当否|以上|附件|附：|抄送|印发)/u.test(line);
}

// Closing phrase (特此函复 etc.): follows the body directly (2.1.61, same rule as apply).
export const isClosingLine = (value: string): boolean => {
  const line = roleLine(value);
  return line !== undefined && line.length <= 20 && /^(?:特此|此复|专此|谨此|妥否|当否)/u.test(line);
};
export const isRecipientText = (line: string): boolean => line.length <= 120 && /[:：]$/u.test(line) && !/[。！？；]|(?:如下|下列)[:：]$/u.test(line);
export const endsWithDocumentType = (value: string): boolean =>
  /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|议题|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事|月报|周报|旬报|季报|年报|日报|快报|专报|汇报)$/u
    .test(roleLine(value) ?? '');
export const isTitleContinuation = (previous: string, value: string): boolean => {
  const before = roleLine(previous);
  const line = roleLine(value);
  return before !== undefined && line !== undefined && before.length <= 40 &&
    !/[。！？；：:，,、]$/u.test(before) && !endsWithDocumentType(before) &&
    line.length >= 2 && line.length <= 25 && !/[。！？；：:，,]/u.test(line) && !/^[（(—–-]/u.test(line) &&
    heading(line) === undefined && !isDateLine(line) && !isNoteLine(line) && !isRecipientText(line);
};

/** Table caption (2.1.67): centred, zero indent; matches extension rule. */
export const isTableCaption = (value: string): boolean => {
  const line = value.replace(/\r$/u, '').trim();
  return line.length <= 60 && !/[，。；！？,;!?]/u.test(line)
    && /^(?:续)?表\s*[0-9０-９]+(?:[-－.．][0-9０-９]+)?(?:\s*[：:]\s*|\s+)\S/u.test(line);
};

/** Run-in heading split (2.1.66): heading font applies up to the first `。` when body text follows. */
export const headingSplitAt = (kind: Kind, value: string): number | undefined => {
  if (kind !== 'h1' && kind !== 'h2' && kind !== 'h3') return undefined;
  const at = value.indexOf('。');
  return at < 0 || value.slice(at + 1).trim() === '' ? undefined : at + 1;
};

/** Leading attachment item ordinal (2.1.67 + decimal lookahead fix). */
export const attachmentOrdinal = (value: string): number | undefined => {
  const m = /^([0-9０-９]+)[.．](?![0-9０-９])/u.exec(value);
  return m ? Number(m[1]!.replace(/[０-９]/gu, (c) => String(c.charCodeAt(0) - 0xff10))) : undefined;
};

export const nextAttachment = (value: string): number | undefined => {
  const name = value.replace(/^附件[:：]\s*/u, '');
  if (name === '') return 1;
  const n = attachmentOrdinal(name);
  return n === undefined ? undefined : n + 1;
};

/** Hanging indent for GB/T 9704 attachment lists, in 16 pt characters. */
export const attachmentIndent = (text: string, lead: boolean): { left: number; first: number } | undefined => {
  const line = text.replace(/[\r\n]+/gu, ' ').trim();
  const body = lead ? line.replace(/^附件[:：]\s*/u, '') : line;
  if (body === '') return undefined;
  const ordinal = /^[0-9０-９]+[.．](?![0-9０-９])/u.exec(body)?.[0] ?? '';
  const name = 5 + lineWidth(ordinal);
  return { left: name, first: (lead ? 2 : 5) - name };
};

/**
 * Full-width / half-width fixes (2.1.67 + 2026-12-27 linear O(n) scan, W06/F01/A-09/A-11).
 * Same rule as `one-shot-live-layout-read.ts` and `one-shot-layout-apply.ts`.
 */
export function widthFixes(text: string): { at: number; to: string }[] {
  const n = text.length;
  if (n === 0) return [];
  const fixes = new Map<number, string>();
  const isHanCode = (code: number): boolean =>
    (code >= 0x3400 && code <= 0x4dbf) || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff);
  const han = (c: string | undefined): boolean => c !== undefined && isHanCode(c.charCodeAt(0));
  const isZhPunctCode = (code: number): boolean =>
    code === 0xff0c || code === 0x3002 || code === 0x3001 || code === 0xff1b || code === 0xff1a
    || code === 0xff1f || code === 0xff01 || code === 0x201c || code === 0x201d || code === 0x2018
    || code === 0x2019 || code === 0xff08 || code === 0xff09 || code === 0x300a || code === 0x300b
    || code === 0x3008 || code === 0x3009 || code === 0x3010 || code === 0x3011 || code === 0x3014
    || code === 0x3015 || code === 0x2026 || code === 0x2014 || code === 0xff5e;
  const zh = (c: string | undefined): boolean => {
    if (c === undefined) return false;
    const code = c.charCodeAt(0);
    return isHanCode(code) || isZhPunctCode(code);
  };
  const isDigitCode = (code: number): boolean =>
    (code >= 48 && code <= 57) || (code >= 0xff10 && code <= 0xff19);
  const digit = (c: string | undefined): boolean => c !== undefined && isDigitCode(c.charCodeAt(0));
  const isAsciiAlpha = (code: number): boolean => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  const isAsciiAlnum = (code: number): boolean => isAsciiAlpha(code) || (code >= 48 && code <= 57);
  const latin = (c: string | undefined): boolean => c !== undefined && isAsciiAlpha(c.charCodeAt(0));
  const isSpaceCode = (code: number): boolean =>
    code <= 32 || code === 0x00a0 || code === 0x3000 || (code >= 0x2000 && code <= 0x200a)
    || code === 0x202f || code === 0x205f || code === 0xfeff;
  const isUrlStopCode = (code: number): boolean =>
    isSpaceCode(code) || code === 127 || code === 60 || code === 62 || code === 34
    || code === 96 || code === 123 || code === 125 || code === 124 || code === 94 || code === 92
    || isZhPunctCode(code) || code === 0x300c || code === 0x300d || code === 0x300e || code === 0x300f;
  const isHostLabelAscii = (code: number): boolean => isAsciiAlnum(code) || code === 45;
  const isNonAsciiIdn = (code: number): boolean =>
    code >= 0x80 && !(code >= 0xff01 && code <= 0xff5e) && !isUrlStopCode(code);
  const isMildZhSep = (code: number): boolean =>
    code === 0xff0c || code === 0x3001 || code === 0xff1b || code === 0xff1a;
  const isEmailLocal = (code: number): boolean =>
    isAsciiAlnum(code) || code === 46 || code === 95 || code === 37 || code === 43 || code === 45;
  const isTrailingPunct = (code: number): boolean =>
    code === 34 || code === 39 || code === 44 || code === 46 || code === 59 || code === 58 || code === 63 || code === 33;
  let kept: Uint8Array | null = null;
  const markKept = (from: number, to: number): void => {
    if (to <= from) return;
    if (kept === null) kept = new Uint8Array(n);
    kept.fill(1, from, to);
  };
  const isKept = (at: number): boolean => kept !== null && kept[at] === 1;
  const scanUrlFrom = (urlStart: number, hostStart: number): number => {
    let at = hostStart;
    let hostValid = false;
    if (at < n && text.charCodeAt(at) === 91) {
      let close = at + 1;
      while (close < n && /[0-9a-f:.]/iu.test(text[close]!)) close += 1;
      if (close > at + 1 && text[close] === ']') { at = close + 1; hostValid = true; }
    } else {
      while (at < n) {
        const labelStart = at;
        while (at < n && isHostLabelAscii(text.charCodeAt(at))) at += 1;
        const asciiEnd = at;
        while (at < n && (isNonAsciiIdn(text.charCodeAt(at)) || isHostLabelAscii(text.charCodeAt(at)))) at += 1;
        if (at === labelStart) break;
        hostValid = true;
        if (asciiEnd > labelStart && at > asciiEnd && !'.:/?#'.includes(text[at] ?? ' ')) at = asciiEnd;
        if (text[at] !== '.' || at + 1 >= n) break;
        const next = text.charCodeAt(at + 1);
        if (!isHostLabelAscii(next) && !isNonAsciiIdn(next)) break;
        at += 1;
      }
    }
    if (!hostValid) return urlStart;
    if (at < n && text.charCodeAt(at) === 58) {
      let portEnd = at + 1;
      while (portEnd < n && text.charCodeAt(portEnd) >= 48 && text.charCodeAt(portEnd) <= 57) portEnd += 1;
      if (portEnd > at + 1) at = portEnd;
    }
    const wrappedInSingleQuote = urlStart > 0 && text.charCodeAt(urlStart - 1) === 39;
    if (text[at] === '/' || text[at] === '?' || text[at] === '#') {
      const brackets: string[] = [];
      const opening = '([（【《〔', closing = ')]）】》〕';
      let section: 'path' | 'query' | 'fragment' = text[at] === '/' ? 'path' : text[at] === '?' ? 'query' : 'fragment';
      let lastCommitted = at;
      let tentative = false;
      let tentativeStart = -1;
      while (at < n) {
        const c = text[at]!;
        const code = text.charCodeAt(at);
        if (tentative && at - tentativeStart > 64) break;
        if (tentative && (text.startsWith('://', at) || text.slice(at, at + 4).toLowerCase() === 'www.')) break;
        const open = opening.indexOf(c);
        if (open >= 0) brackets.push(closing[open]!);
        else if (closing.includes(c)) {
          if (brackets.pop() !== c) break;
        } else {
          if (brackets.length === 0 && isMildZhSep(code) && section !== 'fragment') {
            if (!tentative) { tentative = true; tentativeStart = at; }
            at += 1;
            continue;
          }
          if (tentative && brackets.length === 0
            && (c === ':' || (section === 'query' && (c === '?' || c === '/')))) break;
          if ((wrappedInSingleQuote && c === "'")
            || (isUrlStopCode(code) && !(brackets.length > 0 && isZhPunctCode(code)))) break;
          if (brackets.length === 0) {
            if ((section === 'path' && (c === '/' || c === '?' || c === '#'))
              || (section === 'query' && (c === '&' || c === '#'))) tentative = false;
            if (c === '?' && section === 'path') section = 'query';
            else if (c === '#') section = 'fragment';
          }
        }
        at += 1;
        if (!tentative) lastCommitted = at;
      }
      at = lastCommitted;
    }
    let end = at;
    while (end > urlStart && isTrailingPunct(text.charCodeAt(end - 1))) {
      end -= 1;
    }
    return end > hostStart ? end : urlStart;
  };
  for (let colon = text.indexOf('://'); colon !== -1;) {
    let urlStart = -1;
    for (const scheme of ['https', 'http', 'ftp'] as const) {
      const start = colon - scheme.length;
      if (start >= 0 && text.slice(start, colon).toLowerCase() === scheme
        && !(start > 0 && isAsciiAlnum(text.charCodeAt(start - 1)))) {
        urlStart = start;
        break;
      }
    }
    if (urlStart >= 0) {
      const end = scanUrlFrom(urlStart, colon + 3);
      if (end > colon + 3) {
        markKept(urlStart, end);
        colon = text.indexOf('://', end);
        continue;
      }
    }
    colon = text.indexOf('://', colon + 3);
  }
  for (const m of text.matchAll(/www\./giu)) {
    const start = m.index ?? 0;
    if (isKept(start)) continue;
    if (start > 0) {
      const prev = text.charCodeAt(start - 1);
      if (isAsciiAlnum(prev) || prev === 46 || prev === 47 || prev === 64) continue;
    }
    const end = scanUrlFrom(start, start);
    if (end > start + 4) markKept(start, end);
  }
  for (let atIdx = text.indexOf('@'); atIdx !== -1;) {
    if (!isKept(atIdx)) {
      let left = atIdx;
      if (left > 0 && isEmailLocal(text.charCodeAt(left - 1))) {
        while (left > 0 && isEmailLocal(text.charCodeAt(left - 1))) left -= 1;
        while (left < atIdx && text.charCodeAt(left) === 46 && (left === 0 || han(text[left - 1]))) left += 1;
      } else {
        while (left > 0 && (isEmailLocal(text.charCodeAt(left - 1)) || isNonAsciiIdn(text.charCodeAt(left - 1)))) left -= 1;
      }
      let right = atIdx + 1;
      let dots = 0;
      let lastValid = -1;
      while (right < n) {
        const labelStart = right;
        while (right < n && isHostLabelAscii(text.charCodeAt(right))) right += 1;
        const asciiEnd = right;
        while (right < n && (isNonAsciiIdn(text.charCodeAt(right)) || isHostLabelAscii(text.charCodeAt(right)))) right += 1;
        if (right === labelStart) break;
        if (asciiEnd > labelStart && right > asciiEnd && text.charCodeAt(right) !== 46) right = asciiEnd;
        if (dots >= 1) lastValid = right;
        if (right >= n || text.charCodeAt(right) !== 46 || right + 1 >= n) break;
        const next = text.charCodeAt(right + 1);
        if (!isHostLabelAscii(next) && !isNonAsciiIdn(next)) break;
        dots += 1;
        right += 1;
      }
      if (left < atIdx && lastValid > atIdx + 1) {
        markKept(left, lastValid);
        atIdx = text.indexOf('@', lastValid);
        continue;
      }
    }
    atIdx = text.indexOf('@', atIdx + 1);
  }
  for (let boundary = 1; boundary < n; boundary += 1) {
    if (!'/?#'.includes(text[boundary]!) || isKept(boundary)) continue;
    let end = boundary;
    let port = end;
    while (port > 0 && /[0-9]/u.test(text[port - 1]!)) port -= 1;
    if (port < end && text[port - 1] === ':') end = port - 1;
    const labelStart = (stop: number): number => {
      let pos = stop;
      while (pos > 0 && (isHostLabelAscii(text.charCodeAt(pos - 1)) || isNonAsciiIdn(text.charCodeAt(pos - 1)))) pos -= 1;
      return pos;
    };
    let start = labelStart(end);
    const tld = text.slice(start, end);
    const international = tld.length >= 2 && tld.length <= 12
      && /^(?:中国|公司|网络|政务|公益|组织|机构|信息|商城|网店|集团|世界|企业|商标|网址|在线|中文网|手机|移动|香港|台湾|澳门|测试)$/u.test(tld);
    if (text[start - 1] !== '.' || (!international && !/^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,})$/iu.test(tld))) continue;
    let labels = 0;
    while (text[start - 1] === '.') {
      const stop = start - 1;
      const from = labelStart(stop);
      if (from === stop || text[from] === '-' || text[stop - 1] === '-') break;
      if (labels === 0 && international && /^[0-9]+$/u.test(text.slice(from, stop))) break;
      labels += 1;
      start = from;
    }
    if (labels === 0 || (start > 0 && './@'.includes(text[start - 1]!))) continue;
    const after = scanUrlFrom(start, start);
    if (after > boundary) {
      markKept(start, after);
      boundary = after - 1;
    }
  }
  const fix = (at: number, to: string): void => { if (!isKept(at)) fixes.set(at, to); };
  let hanPrefix: Int32Array | null = null;
  const hasHanIn = (from: number, to: number): boolean => {
    if (to <= from) return false;
    if (hanPrefix === null) {
      hanPrefix = new Int32Array(n + 1);
      for (let i = 0; i < n; i += 1) hanPrefix[i + 1] = hanPrefix[i]! + (isHanCode(text.charCodeAt(i)) ? 1 : 0);
    }
    return hanPrefix[to]! > hanPrefix[from]!;
  };
  const opens: number[] = [];
  for (let at = 0; at < n; at += 1) {
    const c = text[at]!;
    if (c === '(' || c === '（') { opens.push(at); continue; }
    if (c !== ')' && c !== '）') continue;
    const open = opens.pop();
    if (open === undefined || (text[open] === '（' && c === '）')) continue;
    if (isKept(open) || isKept(at)) continue;
    if (hasHanIn(open + 1, at) || zh(text[open - 1]) || zh(text[at + 1])) {
      if (text[open] === '(') fix(open, '（');
      if (c === ')') fix(at, '）');
    }
  }
  for (const [mark, open, close] of [['"', '“', '”'], ['\'', '‘', '’']] as const) {
    const marks: number[] = [];
    for (let at = 0; at < n; at += 1) if (text[at] === mark) marks.push(at);
    if (marks.length % 2 !== 0) continue;
    for (let k = 0; k < marks.length; k += 2) {
      const a = marks[k]!, b = marks[k + 1]!;
      if (isKept(a) || isKept(b)) continue;
      if (!hasHanIn(a + 1, b) || (mark === '\'' && (latin(text[a - 1]) || latin(text[b + 1])))) continue;
      fix(a, open);
      fix(b, close);
    }
  }
  let lastNonSpace = n - 1;
  while (lastNonSpace >= 0 && isSpaceCode(text.charCodeAt(lastNonSpace))) lastNonSpace -= 1;
  let leadState: 0 | 1 | 2 = 0;
  const now = (at: number): string | undefined => fixes.get(at) ?? text[at];
  for (let at = 0; at < n; at += 1) {
    const c = text[at]!;
    const code = c.charCodeAt(0);
    const prev = now(at - 1), next = now(at + 1);
    if (code >= 0xff10 && code <= 0xff19) fix(at, String.fromCharCode(code - 0xfee0));
    else if (c === '．' && digit(prev) && (digit(next) || leadState === 1)) fix(at, '.');
    else if (c === ',' && !(digit(prev) && digit(next)) && (zh(prev) || zh(next))) fix(at, '，');
    else if (c === ';' && (zh(prev) || zh(next))) fix(at, '；');
    else if (c === ':' && !(digit(prev) && digit(next)) && (zh(prev) || zh(next))) fix(at, '：');
    else if (c === '?' && zh(prev)) fix(at, '？');
    else if (c === '!' && zh(prev)) fix(at, '！');
    else if (c === '~' && (digit(prev) || han(prev)) && (digit(next) || han(next))) fix(at, '～');
    else if (c === '.' && zh(prev) && next !== '.' && (at >= lastNonSpace || zh(next))) fix(at, '。');
    if (leadState === 0) {
      if (isDigitCode(code)) leadState = 1;
      else if (!isSpaceCode(code)) leadState = 2;
    } else if (leadState === 1 && !isDigitCode(code)) {
      leadState = 2;
    }
  }
  const ordered: { at: number; to: string }[] = [];
  if (fixes.size > 0) {
    for (let at = 0; at < n; at += 1) {
      const to = fixes.get(at);
      if (to !== undefined) ordered.push({ at, to });
    }
  }
  return ordered;
}
export interface StructureLine { kind: 'blank' | 'text' | 'barrier'; text: string; numbered?: boolean }
/**
 * Structural title: the first text line after leading (non-numbered) blank
 * lines unless it reads as another role, extended by up to two continuation
 * lines under the apply path's rule. Format is not consulted, so the result is
 * the same before and after the standard layout is applied.
 */
export function titleExtent(lines: readonly StructureLine[]): { first: number; last: number } | undefined {
  let first = 0;
  while (lines[first]?.kind === 'blank' && lines[first]!.numbered !== true) first++;
  const line = lines[first];
  if (line?.kind !== 'text' || line.numbered === true || heading(line.text) !== undefined || isDateLine(line.text)
    || isNoteLine(line.text) || isRecipientText(line.text) || isClosingLine(line.text)) return undefined;
  let last = first;
  for (let continued = 0; continued < 2; continued++) {
    const next = lines[last + 1];
    if (next?.kind !== 'text' || next.numbered === true || !isTitleContinuation(lines[last]!.text, next.text)) break;
    const after = lines[last + 2];
    if (!endsWithDocumentType(next.text) && !(continued === 0 && after?.kind === 'text'
      && isTitleContinuation(next.text, after.text) && endsWithDocumentType(after.text))) break;
    last++;
  }
  return { first, last };
}
const lineWidth = (line: string): number => Array.from(line).reduce((total, char) => {
  const code = char.codePointAt(0) ?? 0;
  return total + (code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 0.5 : 1);
}, 0);
// Right indent target in 1/100 character, as the native model stores it.
export const signatureTarget = (signature: string, date: string): number =>
  Math.round(Math.max(0, 4 + (lineWidth(roleLine(date) ?? '') - lineWidth(roleLine(signature) ?? '')) / 2) * 100);

const colorOf = (v: unknown): string | undefined => {
  if (v === null) return 'auto';
  if (typeof v !== 'string') return undefined;
  const lower = v.toLowerCase();
  if (lower === '#ffffffffff000000') return 'auto';
  return /^#[0-9a-f]{6}$/u.test(lower) ? lower : undefined;
};
const colorState = (v: unknown): State => {
  const c = colorOf(v);
  return c === undefined ? 'unchecked' : c === 'auto' || c === '#000000' ? 'match' : 'mismatch';
};
const colorShown = (v: unknown): string => {
  const c = colorOf(v);
  return c === undefined ? '未知' : c === 'auto' ? '自动' : c === '#000000' ? '黑色' : c.toUpperCase();
};

const short = (v: unknown, scale = 1, unit = ''): string => num(v) ? `${Math.round(v / scale * 100) / 100}${unit}` : '未知';
const bool = (v: unknown): string => v === true ? '开启' : v === false ? '关闭' : '未知';
const lineUnit = (v: unknown): string => v === 0 ? '0行' : num(v) ? '另有按行设置的间距' : '按行间距未知';
const paragraphValues = (pp: NativeParagraphProps): Partial<Record<Check, string>> => ({
  before: `${short(pp.para_margin_before, 20, '磅')} / ${lineUnit(pp.para_lineunit_margin_before)} / 自动${bool(pp.para_margin_before_auto)}`,
  after: `${short(pp.para_margin_after, 20, '磅')} / ${lineUnit(pp.para_lineunit_margin_after)} / 自动${bool(pp.para_margin_after_auto)}`,
  widow: bool(pp.widow_control),
  line: pp.line_spacing?.rule === 'exact' ? `固定 ${short(pp.line_spacing.value, 20, '磅')}` : `非固定或未知 / 原始值 ${short(pp.line_spacing?.value)}`,
  indent: `${short(pp.first_line_indent_chars, 100, '字')} / ${short(pp.first_line_indent_abs, 20, '磅')}`,
  alignment: ({ 1: '左对齐', 2: '居中', 3: '右对齐', 4: '两端对齐' } as Record<string, string>)[String(pp.horizontal_align_mode)] ?? '未知',
});

export const FULL_LABEL = /^(?:[零〇一二三四五六七八九十百千]+、|（[零〇一二三四五六七八九十百千]+）|\([零〇一二三四五六七八九十百千]+\)|[0-9０-９]+[.．]|（[0-9０-９]+）|\([0-9０-９]+\))$/u;

function hasSurrogateUnit(value: string): boolean {
  for (let k = 0; k < value.length; k += 1) {
    const code = value.charCodeAt(k);
    if (code >= 0xd800 && code <= 0xdfff) return true;
  }
  return false;
}

/** Script-based font names of one paragraph, as the native reader collects per run. */
function runFontNames(visible: string, east: string | undefined, ascii: string | undefined): (string | undefined)[] {
  const names: (string | undefined)[] = [];
  if (/(?=\S)[\u0250-\u{10FFFF}]/u.test(visible)) names.push(east);
  if (/[\u0021-\u024f]/u.test(visible)) names.push(ascii);
  if (/[\u0590-\u08ff\u{10000}-\u{10FFFF}]/u.test(visible) || hasSurrogateUnit(visible)) names.push(undefined);
  return names;
}

const NUMBER_FONT: Partial<Record<Kind, string>> = { h1: '黑体', h2: '楷体_GB2312', h3: '仿宋_GB2312', h4: '仿宋_GB2312' };
const NUMBER_SIZE = 320;

/**
 * The number of a heading-level list paragraph must use that heading's font at 16 pt (same baseline
 * as the extension's level check). ASCII label characters use the Latin font, others the East Asian.
 * The level's own font decides when it fits; when it does not, the number only certainly looks
 * wrong if the paragraph mark (what an unset level falls back to) does not fit either.
 */
function numberFontCheck(label: string, kind: Kind, font: LayoutParagraphInput['numberFont']):
  { status: 'match' | 'mismatch' | 'unchecked'; observed: string; expected: string } {
  const wanted = NUMBER_FONT[kind];
  const expected = wanted === undefined ? '与所在标题的字体相同，16磅' : `${wanted}，16磅`;
  const keys = [...new Set([...label].map((c): 'ascii' | 'east' => (c.codePointAt(0) ?? 0) < 128 ? 'ascii' : 'east'))];
  const known = (f: NumberFontValues | undefined): f is NumberFontValues => f !== undefined && f.size !== undefined && keys.every((k) => f[k] !== undefined);
  const fits = (f: NumberFontValues) => f.size === NUMBER_SIZE && keys.every((k) => f[k] === wanted);
  const show = (f: NumberFontValues) => `${[...new Set(keys.map((k) => f[k]))].join('/')} ${(f.size ?? 0) / 20}磅`;
  if (wanted === undefined || keys.length === 0 || !known(font?.level)) return { status: 'unchecked', observed: '序号字体读不出', expected };
  if (fits(font.level)) return { status: 'match', observed: show(font.level), expected };
  if (known(font.mark) && !fits(font.mark)) return { status: 'mismatch', observed: `编号级别${show(font.level)}，段落标记${show(font.mark)}`, expected };
  return { status: 'unchecked', observed: `编号级别为${show(font.level)}，可能未单独设置，按段落标记显示时无法确认`, expected };
}

export function evaluateLiveLayout(input: LiveLayoutInput): LayoutFinding[] {
  const { paragraphs } = input;
  const rows: Row[] = [];
  const fonts = new Set<string>();
  let skipped = 0, empty = 0, blankSpacing = 0, checked = 0;
  const blankRows: Row[] = [];
  let numbered = 0, numberingUnknown = 0, sequenceUnknown = 0, numberFontRead = 0, numberFontBad = 0;
  const numberFontRows: LayoutParagraphFinding[] = [];
  let keepNext = 0, keepLines = 0, pageBreaks = 0;
  const lineLog: { kind: 'blank' | 'text' | 'barrier'; text: string; numbered?: boolean; unknownNumbering?: boolean }[] = [];
  const sequenceRows: { paragraph: number; level: number; value: number }[] = [];
  let lastTitle: { index: number; text: string; continued: number } | undefined;
  let recipientWindow: 'before' | 'open' | 'done' = 'before';
  let attachmentList = false;
  let attachmentNext: number | undefined;
  const visibleAt = (index: number): string | undefined => {
    const p = paragraphs[index];
    return p === undefined || p.inTable ? undefined : p.text;
  };

  for (const [paragraphIndex, p] of paragraphs.entries()) {
    const pp = p.props;
    const visible = p.text;
    const hasList = p.listLabel !== undefined;
    if (pp.keep_next === true) keepNext++;
    if (pp.keep_lines === true) keepLines++;
    if (pp.page_break_before === true) pageBreaks++;
    if (p.inTable || visible.includes('\u0007')) { skipped++; lineLog.push({ kind: 'barrier', text: '' }); continue; }
    const markerOnly = visible.includes('\u000f') && /^[ \t\u3000]*\r$/u.test(visible.replaceAll('\u000f', ''));
    if (visible.trim() === '' || markerOnly) {
      attachmentList = false;
      empty++;
      if (markerOnly) {
        attachmentNext = undefined;
        lineLog.push({ kind: 'barrier', text: '' });
      } else {
        if (!/^[ \t\u3000]*\r$/u.test(visible)) continue;
        lineLog.push({ kind: 'blank', text: '', numbered: hasList || p.numberingUnknown === true, unknownNumbering: p.numberingUnknown === true });
      }
      const eq = (v: unknown, target: unknown): State => v === undefined || v === null || typeof v !== typeof target
        ? 'unchecked' : v === target ? 'match' : 'mismatch';
      const every = (ss: State[]): State => ss.includes('mismatch') ? 'mismatch' : ss.includes('unchecked') ? 'unchecked' : 'match';
      const side = (name: 'before' | 'after'): State => every([eq(pp[`para_margin_${name}`], 0),
        eq(pp[`para_lineunit_margin_${name}`], 0), eq(pp[`para_margin_${name}_auto`], false)]);
      const before = side('before'), after = side('after');
      if (before === 'mismatch' || after === 'mismatch') blankSpacing++;
      blankRows.push({ paragraph: paragraphIndex + 1, kind: 'body', fonts: [], observed: paragraphValues(pp), checks: { before, after, widow: eq(pp.widow_control, false),
        line: every([eq(pp.line_spacing?.rule, 'exact'), eq(pp.line_spacing?.value, 560)]) } });
      continue;
    }
    let kind: Kind | undefined;
    let label = '';
    if (hasList) {
      numbered++;
      sequenceUnknown++;
      const candidate = p.listLabel ?? '';
      const trimmed = candidate.trim();
      if (candidate.length > 0 && candidate.length <= 64 && !/[\r\n]/u.test(candidate) && FULL_LABEL.test(trimmed)) {
        label = candidate;
        kind = heading(trimmed);
      }
      if (!kind) { kind = 'unknown'; numberingUnknown++; }
      const check = numberFontCheck(trimmed, kind, p.numberFont);
      if (check.status !== 'unchecked') numberFontRead++;
      if (check.status === 'mismatch') numberFontBad++;
      if (check.status !== 'match') numberFontRows.push({ paragraph: paragraphIndex + 1, ...check });
    }
    let runCursor = 0;
    const runs = p.runs.map((r) => {
      const names = runFontNames(r.content, r.eastFont, r.asciiFont);
      let at = r.at;
      if (at === undefined) {
        const found = visible.indexOf(r.content, runCursor);
        at = found >= 0 ? found : runCursor;
        runCursor = at + r.content.length;
      } else {
        runCursor = at + r.content.length;
      }
      return { content: r.content, at, props: r.props, names };
    });
    const mainFont = runs[0]?.names[0];
    const size = runs[0]?.props.font_size_normal;
    let rightTarget: number | undefined;
    if (kind === undefined) {
      const trimmedVisible = visible.trim();
      const continuation = lastTitle !== undefined && lastTitle.index === paragraphIndex - 1 && lastTitle.continued < 2
        && isTitleContinuation(lastTitle.text, visible) && (endsWithDocumentType(visible) || (lastTitle.continued === 0 && (() => {
          const following = visibleAt(paragraphIndex + 1);
          return following !== undefined && isTitleContinuation(visible, following) && endsWithDocumentType(following);
        })()));
      const signatureDate = (): string | undefined => {
        if (rows.length === 0 || !isSignatureCandidate(visible)) return undefined;
        const following = visibleAt(paragraphIndex + 1);
        if (following === undefined) return undefined;
        if (isDateLine(following)) return following;
        if (!isSignatureCandidate(following)) return undefined;
        const after = visibleAt(paragraphIndex + 2);
        return after !== undefined && isDateLine(after) ? after : undefined;
      };
      let date: string | undefined;
      kind = ((attachmentList || (attachmentNext !== undefined && attachmentOrdinal(trimmedVisible) === attachmentNext)) && heading(trimmedVisible) === 'h3' ? 'attachment'
        : rows.length > 0 && /^附件[:：]/u.test(trimmedVisible) ? 'attachment' : heading(trimmedVisible)) ?? (pp.horizontal_align_mode === 2 && (size === 440 || mainFont?.includes('小标宋')) || continuation ? 'title'
        : recipientWindow === 'open' && trimmedVisible.length >= 2 && isRecipientText(trimmedVisible) ? 'recipient'
        : isDateLine(visible) ? 'date'
        : isNoteLine(visible) ? 'note'
        : rows.length > 0 && isTableCaption(visible) ? 'caption'
        : (date = signatureDate()) !== undefined ? 'signature' : 'body');
      if (kind === 'date') rightTarget = 400;
      if (kind === 'signature' && date !== undefined) rightTarget = signatureTarget(visible, date);
    }
    if (kind === 'title' && recipientWindow === 'before') recipientWindow = 'open';
    if (kind === 'recipient') recipientWindow = 'done';
    if (kind === 'title') {
      lastTitle = { index: paragraphIndex, text: visible,
        continued: lastTitle !== undefined && lastTitle.index === paragraphIndex - 1 ? lastTitle.continued + 1 : 0 };
    }
    const role: Kind = kind;
    attachmentList = role === 'attachment' || /^附件[:：]/u.test(visible.trim());
    attachmentNext = attachmentList ? nextAttachment(visible.trim()) : undefined;
    const attachmentLead = role === 'attachment' && /^附件[:：]/u.test(visible.trim());
    const hanging = role === 'attachment' ? attachmentIndent(visible, attachmentLead) : undefined;
    const hangingTw = hanging && { left: Math.round(hanging.left * 320), first: Math.round(hanging.first * 320) };
    const hangingTolerance = 120;
    const leadAlone = attachmentLead && hanging === undefined
      && /^\s*[0-9０-９]+[.．](?![0-9０-９])/u.test(visibleAt(paragraphIndex + 1) ?? '');
    const padded = ['date', 'signature', 'note'].includes(role) && /^[ \t\u3000\u00a0]|[ \t\u3000\u00a0]$/u.test(visible.replace(/\r$/u, ''));
    const widthFound = widthFixes(visible.replace(/\r$/u, ''));
    checked++;
    const wantedFont = role === 'title' ? '方正小标宋简体' : role === 'h1' ? '黑体' : role === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
    const eq = (v: unknown, target: unknown): State => v === undefined || typeof v !== typeof target || (typeof v === 'number' && !num(v)) ? 'unchecked' : v === target ? 'match' : 'mismatch';
    const every = (states: State[]): State => states.includes('mismatch') ? 'mismatch' : states.length === 0 || states.includes('unchecked') ? 'unchecked' : 'match';
    const charCheck = (key: keyof NativeRunProps, target: unknown): State => every(runs.map((r) => eq(r.props[key], target)));
    const splitAt = headingSplitAt(role, visible);
    const fontStates = runs.flatMap((r) => {
      const parts = splitAt === undefined ? [{ head: true, part: r.content }]
        : [{ head: true, part: r.content.slice(0, Math.max(0, splitAt - r.at)) },
          { head: false, part: r.content.slice(Math.max(0, splitAt - r.at)) }];
      return parts.filter(({ part }) => part.trim() !== '').flatMap(({ head }) => [
        ...r.names.map((n) => eq(n, head ? wantedFont : '仿宋_GB2312')),
        // 三级标题的标题部分加粗、正文部分不加粗；一二级标题的标题部分不加粗。
        ...(role === 'h3' ? [eq(r.props.bold, head)] : (role === 'h1' || role === 'h2') && head ? [eq(r.props.bold, false)] : []),
      ]);
    });
    const align = role === 'title' || role === 'caption' ? 2 : role === 'date' || role === 'signature' ? 3 : 4;
    const indent = ['title', 'recipient', 'date', 'signature', 'caption'].includes(role) ? 0 : 200;
    const line = pp.line_spacing;
    const firstLine: State = indent !== 0 && pp.first_line_indent_chars === 0 && num(pp.first_line_indent_abs) && pp.first_line_indent_abs !== 0
      ? 'unchecked' : every([eq(pp.first_line_indent_chars, indent), ...(indent === 0 ? [eq(pp.first_line_indent_abs, 0)] : [])]);
    // Right indent set only in points cannot be converted reliably; leave it unconfirmed.
    const right: State | undefined = rightTarget === undefined ? undefined
      : !num(pp.right_indent_chars) ? 'unchecked'
      : pp.right_indent_chars === 0 && num(pp.right_indent_abs) && pp.right_indent_abs !== 0 ? 'unchecked'
      : Math.abs(pp.right_indent_chars - rightTarget) <= 25 ? 'match' : 'mismatch';
    const row: Row = { paragraph: paragraphIndex + 1, kind: role, fonts: [...new Set(runs.flatMap((r) => r.names).filter((v): v is string => v !== undefined))], checks: {
      font: every(fontStates),
      size: charCheck('font_size_normal', role === 'title' ? 440 : 320),
      spacing: charCheck('spacing', 0), scaling: charCheck('character_scale', 100),
      color: every(runs.map((r) => colorState(r.props.font_color))),
      indent: padded || leadAlone ? 'mismatch' : hangingTw !== undefined
        ? every([eq(pp.left_indent_chars, 0), eq(pp.first_line_indent_chars, 0),
          num(pp.left_indent_abs) ? (Math.abs(pp.left_indent_abs - hangingTw.left) <= hangingTolerance ? 'match' : 'mismatch') : 'unchecked',
          num(pp.first_line_indent_abs) ? (Math.abs(pp.first_line_indent_abs - hangingTw.first) <= hangingTolerance ? 'match' : 'mismatch') : 'unchecked'])
        : right === undefined ? firstLine : every([firstLine, right]),
      alignment: eq(pp.horizontal_align_mode, align),
      line: every([eq(line?.rule, 'exact'), eq(line?.value, 560)]),
      before: every([eq(pp.para_margin_before, 0), eq(pp.para_lineunit_margin_before, 0), eq(pp.para_margin_before_auto, false)]),
      after: every([eq(pp.para_margin_after, 0), eq(pp.para_lineunit_margin_after, 0), eq(pp.para_margin_after_auto, false)]),
      widow: eq(pp.widow_control, false),
      width: widthFound.length > 0 ? 'mismatch' : 'match',
    } };
    if (role === 'unknown') for (const k of Object.keys(row.checks) as Check[]) row.checks[k] = 'unchecked';
    const values = paragraphValues(pp);
    const indentShown = leadAlone ? '第一个附件名称另起一行'
      : hanging !== undefined ? `左${short(pp.left_indent_chars, 100, '字')} / ${short(pp.left_indent_abs, 320, '字')}，首行${values.indent}`
      : rightTarget === undefined ? values.indent : `首行${short(pp.first_line_indent_chars, 100, '字')}，右${short(pp.right_indent_chars, 100, '字')}`;
    const bolds = new Set(runs.filter((r) => r.content.trim() !== '').map((r) => r.props.bold));
    const boldShown = !['h1', 'h2', 'h3'].includes(row.kind) ? '' : bolds.size > 1 ? '，部分加粗' : bolds.has(true) ? '，加粗' : bolds.has(false) ? '，未加粗' : '';
    const digitFixes = widthFound.filter((f) => /[0-9.]/u.test(f.to)).length;
    const widthShown = widthFound.length === 0 ? '符合' : [widthFound.length - digitFixes ? `半角标点${widthFound.length - digitFixes}处` : '',
      digitFixes ? `全角数字或序号点${digitFixes}处` : ''].filter(Boolean).join('、');
    row.observed = { ...values, width: widthShown, font: (row.fonts.join('、') || '未知').concat(boldShown).slice(0, 120),
      indent: padded ? `${indentShown}，行首或行尾有空格` : indentShown,
      size: [...new Set(runs.map((r) => short(r.props.font_size_normal, 20, '磅')))].join('、').slice(0, 120),
      spacing: [...new Set(runs.map((r) => short(r.props.spacing, 20, '磅')))].join('、').slice(0, 120),
      scaling: [...new Set(runs.map((r) => short(r.props.character_scale, 1, '%')))].join('、').slice(0, 120),
      color: [...new Set(runs.map((r) => colorShown(r.props.font_color)))].join('、').slice(0, 120) };
    const headingFont = row.kind === 'title' ? '方正小标宋简体' : row.kind === 'h1' ? '黑体' : row.kind === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
    const headingPart = row.kind === 'h3' ? `${headingFont}加粗` : row.kind === 'h1' || row.kind === 'h2' ? `${headingFont}不加粗` : headingFont;
    row.expected = { font: splitAt !== undefined ? `标题到第一个句号${headingPart}，其后仿宋_GB2312` : headingPart,
      size: row.kind === 'title' ? '22磅' : '16磅',
      indent: leadAlone ? '第一个附件名称紧接“附件：”（如“附件：1.×××”）'
        : hanging !== undefined ? '附件说明首行左空2字，序号与“1.”对齐，回行与附件名称首字对齐'
        : row.kind === 'date' ? '首行0字，右空4字，行首行尾无空格' : row.kind === 'signature' && rightTarget !== undefined
        ? `首行0字，右空${rightTarget / 100}字（以成文日期为准居中），行首行尾无空格` : ['title', 'recipient', 'caption'].includes(row.kind) ? '0字'
        : row.kind === 'note' ? '2字，行首行尾无空格' : '2字',
      alignment: row.kind === 'title' || row.kind === 'caption' ? '居中' : row.kind === 'date' || row.kind === 'signature' ? '右对齐' : '两端对齐' };
    rows.push(row);
    {
      const shown = (label || visible).trim();
      if (role === 'title' || /^附件[0-9０-９一二三四五六七八九十]*[:：]?$/u.test(visible.trim())) {
        sequenceRows.push({ paragraph: paragraphIndex + 1, level: 0, value: 0 });
      } else if (role === 'h1' || role === 'h2' || role === 'h3' || role === 'h4') {
        const digits = /^[（(]?([零〇一二三四五六七八九十百千0-9０-９]+)/u.exec(shown)?.[1] ?? '';
        let value = 0;
        if (/^[0-9０-９]+$/u.test(digits)) value = Number(digits.replace(/[０-９]/gu, (c) => String(c.charCodeAt(0) - 0xff10)));
        else {
          let section = 0;
          for (const c of digits) {
            const d = '零一二三四五六七八九'.indexOf(c === '〇' ? '零' : c);
            const unit = c === '十' ? 10 : c === '百' ? 100 : c === '千' ? 1000 : 0;
            if (d >= 0) section = d;
            else if (unit > 0) { value += (section === 0 ? 1 : section) * unit; section = 0; }
          }
          value += section;
        }
        if (digits.length > 0 && digits.length <= 6 && value > 0 && value < 10000) {
          sequenceRows.push({ paragraph: paragraphIndex + 1, level: Number(role.slice(1)), value });
        }
      }
    }
    lineLog.push(visible.endsWith('\r') && !visible.slice(0, -1).includes('\r')
      ? { kind: 'text', text: visible.trim(), numbered: hasList || p.numberingUnknown === true, unknownNumbering: p.numberingUnknown === true } : { kind: 'barrier', text: '' });
    row.fonts.forEach((f) => fonts.add(f));
  }

  const labels: Record<Check, string> = { font: '字体', size: '字号', spacing: '字符间距', scaling: '字符缩放', color: '字体颜色',
    indent: '缩进', alignment: '对齐', line: '固定行距', before: '段前', after: '段后', widow: '孤行控制', width: '全角半角' };
  const expected: Record<Check, string> = { font: '按公文标题、各级标题和正文分类', size: '公文标题22磅，其余16磅', spacing: '0磅', scaling: '100%', color: '黑色或自动',
    indent: '标题/主送0字，成文日期右空4字，署名以日期居中，其余首行2字', alignment: '标题和表题居中、日期和署名右对齐、其余两端对齐', line: '固定28磅', before: '0磅、0行、关闭自动', after: '0磅、0行、关闭自动', widow: '关闭',
    width: '中文标点全角，数字半角' };
  const items = (Object.keys(labels) as Check[]).map((k) => {
    const targets = [...rows, ...blankRows.filter((r) => r.checks[k] !== undefined)].sort((a, b) => a.paragraph - b.paragraph);
    const good = targets.filter((r) => r.checks[k] === 'match').length, bad = targets.filter((r) => r.checks[k] === 'mismatch').length;
    const unknown = targets.length - good - bad;
    const positions = targets.filter((r) => r.checks[k] === 'mismatch').slice(0, 6).map((r) => r.paragraph).join('、');
    const finding = liveItem(k, `实时${labels[k]}`, expected[k], `符合${good}段；不符${bad}段；无法确认${unknown}段；表格跳过${skipped}段${positions ? '；不符段号' + positions : ''}`,
      bad ? 'mismatch' : unknown || !targets.length ? 'unchecked' : 'match');
    // No locator excerpts on desktop: details carry paragraph numbers and values only.
    finding.details = targets.filter((r) => r.checks[k] !== 'match').concat(targets.filter((r) => r.checks[k] === 'match')).slice(0, 30).map((r) => ({
      paragraph: r.paragraph, status: r.checks[k] ?? 'unchecked', observed: r.observed?.[k] || '未知', expected: r.expected?.[k] ?? expected[k],
    }));
    return finding;
  });

  items.push(liveItem('font-names', '当前文字使用的字体', '中文与西文分别读取，包含混合字体', [...fonts].slice(0, 6).join('、') + (fonts.size > 6 ? '等' : '') || '无法确认'));
  items.push(liveItem('font-resources', '字体资源与替代', '字体资源可用，字形替代需另行确认',
    `字体${fonts.size}种：就绪0，错误0，未知${fonts.size}，疑似替代0`, 'unchecked'));
  items.push(liveItem('numbering', '自动编号一致性', '按列表实例及层级检查，重启需结合语义',
    `编号${numbered}段；层级未知${numberingUnknown}；重启0；疑似重复0；疑似跳号0；计数未知${sequenceUnknown}`));
  const numberFont = liveItem('number-font', '自动序号字体', '按标题层级核对序号的独立字体和字号',
    `序号${numbered}段；独立字体可读${numberFontRead}段；不符${numberFontBad}段；无法确认${numbered - numberFontRead}段；正文匹配不代替序号检查`,
    numberFontBad ? 'mismatch' : numbered > 0 && numberFontRead === numbered ? 'match' : 'unchecked');
  numberFont.details = numberFontRows.sort((a, b) => (a.status === 'mismatch' ? 0 : 1) - (b.status === 'mismatch' ? 0 : 1)).slice(0, 30);
  items.push(numberFont);
  const firstSection = input.sections[0];
  items.push(liveItem('pagination', '网格与分页', '检查空段段距、分页设置和排版稳定性',
    `节${input.sections.length}；页${integer(input.pages) ? input.pages : '未知'}/稳定未知；栏${integer(firstSection?.columns) ? firstSection.columns : '未知'}；首节网格未知；空段非零段距${blankSpacing}`));
  let sectionBad = 0, sectionUnknown = 0, sectionIndex = 0;
  let shownSection = '', shownBad = false;
  for (const section of input.sections) {
    sectionIndex++;
    const checks: [number | undefined, number][] = [[section.pageWidth, 210], [section.pageHeight, 297],
      [section.top, 37], [section.bottom, 35], [section.left, 28], [section.right, 26]];
    if (checks.some(([v]) => !num(v))) { sectionUnknown++; continue; }
    const mm = checks.map(([v]) => Math.round((v as number) * 10) / 10);
    const bad = checks.some(([v, target]) => Math.abs((v as number) - target) > 1);
    if (bad) sectionBad++;
    if (mm.every((value) => value >= 0 && value < 10000) && (!shownSection || (bad && !shownBad))) {
      shownSection = `；第${sectionIndex}节${mm[0]}×${mm[1]}毫米，上${mm[2]}、下${mm[3]}、左${mm[4]}、右${mm[5]}毫米`;
      shownBad = bad;
    }
  }
  items.push(liveItem('sections', '各节纸张与页边距', 'A4；上37、下35、左28、右26毫米，允许1毫米误差',
    `节${input.sections.length}；不符${sectionBad}节；无法确认${sectionUnknown}节${shownSection}`, sectionBad ? 'mismatch' : !input.sections.length || sectionUnknown ? 'unchecked' : 'match'));

  if (sequenceRows.some((row) => row.level > 0)) {
    const cn = (n: number): string => n >= 100 ? String(n) : n < 10 ? '零一二三四五六七八九'[n]!
      : `${n < 20 ? '' : '零一二三四五六七八九'[Math.floor(n / 10)]!}十${n % 10 ? '零一二三四五六七八九'[n % 10]! : ''}`;
    const shownAs = (level: number, value: number): string => level === 1 ? `${cn(value)}、` : level === 2 ? `（${cn(value)}）` : level === 3 ? `${value}.` : `（${value}）`;
    const last = new Map<number, number>();
    let duplicate = 0, jump = 0, restart = 0, start = 0, total = 0;
    const details: LayoutParagraphFinding[] = [];
    const note = (paragraph: number, observed: string, exp: string): void => {
      if (details.length < 30) details.push({ paragraph, status: 'unchecked', observed, expected: exp });
    };
    for (const row of sequenceRows) {
      if (row.level === 0) { last.clear(); continue; }
      total++;
      const previous = last.get(row.level), shownLabel = shownAs(row.level, row.value);
      const strict = row.level <= 2;
      if (previous === undefined) {
        if (strict && row.value !== 1) { start++; note(row.paragraph, `从“${shownLabel}”开始`, `“${shownAs(row.level, 1)}”`); }
      } else if (row.value === previous) {
        duplicate++; note(row.paragraph, `“${shownLabel}”与前面重复`, `“${shownAs(row.level, previous + 1)}”`);
      } else if (row.value > previous + 1) {
        jump++; note(row.paragraph, `“${shownLabel}”前缺“${shownAs(row.level, previous + 1)}”`, `“${shownAs(row.level, previous + 1)}”`);
      } else if (row.value < previous && strict) {
        restart++; note(row.paragraph, `“${shownLabel}”排在“${shownAs(row.level, previous)}”之后`, `“${shownAs(row.level, previous + 1)}”`);
      }
      last.set(row.level, row.value);
      for (const level of [...last.keys()]) if (level > row.level) last.delete(level);
    }
    const finding = liveItem('sequence', '序号连续性', '同一层级的序号从一起连续、不重复',
      `序号${total}处；重复${duplicate}处；跳号${jump}处；倒序或重新起头${restart}处；起始非一${start}处`,
      duplicate + jump + restart + start > 0 ? 'unchecked' : 'match');
    finding.details = details;
    items.push(finding);
  }

  const title = titleExtent(lineLog);
  if (title !== undefined) {
    items.push(liveItem('title-spacing', '标题上方空行', '标题上方不空行', `标题前空${title.first}行`, title.first ? 'mismatch' : 'match'));
    // GB/T 9704 7.3.2: 主送机关编排于标题下空一行位置 (the body when there is no recipient).
    let gap = 0;
    let gapNumbered = false;
    let gapUnknown = false;
    while (lineLog[title.last + 1 + gap]?.kind === 'blank') {
      const blank = lineLog[title.last + 1 + gap]!;
      if (blank.numbered) gapNumbered = true;
      if (blank.unknownNumbering) gapUnknown = true;
      gap++;
    }
    if (lineLog[title.last + 1 + gap]?.kind === 'text') {
      const observed = gapUnknown ? '标题下方空段编号状态无法确认'
        : gapNumbered ? `标题后空${gap}行；含自动编号空段` : `标题后空${gap}行`;
      items.push(liveItem('title-gap', '标题下方空行', '标题与主送机关（或正文）之间空1行', observed,
        gapNumbered || gapUnknown ? 'unchecked' : gap === 1 ? 'match' : 'mismatch'));
    }
  }
  let attachmentLists = 0, attachmentGaps = 0;
  for (let i = 0; i < lineLog.length; i++) {
    const lead = lineLog[i]!;
    if (lead.kind !== 'text' || !/^附件[:：]/u.test(lead.text)) continue;
    attachmentLists++;
    let next = nextAttachment(lead.text), j = i + 1;
    while (next !== undefined) {
      let k = j;
      while (lineLog[k]?.kind === 'blank') k++;
      const entry = lineLog[k];
      if (entry === undefined || entry.kind !== 'text' || attachmentOrdinal(entry.text) !== next) break;
      attachmentGaps += k - j;
      next++;
      j = k + 1;
    }
  }
  if (attachmentLists > 0) {
    items.push(liveItem('attachment-spacing', '附件空行', '附件说明各行之间不空行', `附件间空${attachmentGaps}行`, attachmentGaps ? 'mismatch' : 'match'));
  }
  const spacing: { unknown: boolean; gap: number; inner: number; closing: number; numberedBlanks: number }[] = [];
  for (let date = 0; date < lineLog.length; date++) {
    if (lineLog[date]!.kind !== 'text' || !isDateLine(lineLog[date]!.text)) continue;
    const scanBlanksAbove = (from: number): { total: number; plain: number; numbered: number } => {
      let total = 0, plain = 0, numberedCount = 0;
      while (from - total >= 0 && lineLog[from - total]!.kind === 'blank' && total < 3) {
        if (lineLog[from - total]!.numbered) numberedCount++; else plain++;
        total++;
      }
      return { total, plain, numbered: numberedCount };
    };
    const scanBlanksBelow = (from: number): { total: number; plain: number; numbered: number } => {
      let total = 0, plain = 0, numberedCount = 0;
      while (from + total < lineLog.length && lineLog[from + total]!.kind === 'blank' && total < 3) {
        if (lineLog[from + total]!.numbered) numberedCount++; else plain++;
        total++;
      }
      return { total, plain, numbered: numberedCount };
    };
    let first = date, found = 0, inner = 0, numberedBlanks = 0;
    while (found < 2) {
      const span = scanBlanksAbove(first - 1), at = first - 1 - span.total;
      if (span.total > 2 || at < 0 || lineLog[at]!.kind !== 'text' || !isSignatureCandidate(lineLog[at]!.text)) break;
      inner += span.plain; numberedBlanks += span.numbered; first = at; found++;
    }
    if (!found) continue;
    let gap = 0, bodyEnd = first - 1;
    while (bodyEnd >= 0 && lineLog[bodyEnd]!.kind === 'blank') {
      if (lineLog[bodyEnd]!.numbered) numberedBlanks++; else gap++;
      bodyEnd--;
    }
    if (bodyEnd < 0 || lineLog[bodyEnd]!.kind !== 'text') continue;
    let closing = 0, closingNumbered = 0;
    if (isClosingLine(lineLog[bodyEnd]!.text)) {
      let above = bodyEnd - 1;
      while (above >= 0 && lineLog[above]!.kind === 'blank') {
        if (lineLog[above]!.numbered) closingNumbered++; else closing++;
        above--;
      }
      if (above < 0 || lineLog[above]!.kind !== 'text') { closing = 0; closingNumbered = 0; }
      numberedBlanks += closingNumbered;
    }
    let last = date;
    for (;;) {
      const below = scanBlanksBelow(last + 1), at = last + 1 + below.total;
      if (below.total > 2 || at >= lineLog.length || lineLog[at]!.kind !== 'text' || !isNoteLine(lineLog[at]!.text)) break;
      inner += below.plain; numberedBlanks += below.numbered; last = at;
    }
    const unknown = numberedBlanks > 0 && lineLog.slice(bodyEnd - closing - closingNumbered, last + 1)
      .some((line) => line.unknownNumbering);
    spacing.push({ gap, inner, closing, numberedBlanks, unknown });
  }
  if (spacing.length) {
    const hasNumbered = spacing.some((s) => s.numberedBlanks > 0);
    const ok = (s: { gap: number; inner: number; closing: number; numberedBlanks: number }): boolean =>
      s.numberedBlanks === 0 && s.gap === 3 && s.inner === 0 && s.closing === 0;
    const shown = spacing.find((s) => s.unknown) ?? spacing.find((s) => s.numberedBlanks > 0) ?? spacing.find((s) => !ok(s)) ?? spacing[0]!;
    const observed = shown.unknown ? '落款区域空段编号状态无法确认' : hasNumbered
      ? `正文后空${shown.gap}行；落款内空${shown.inner}行；结束语前空${shown.closing}行；含自动编号空段${shown.numberedBlanks}行`
      : `正文后空${shown.gap}行；落款内空${shown.inner}行；结束语前空${shown.closing}行`;
    items.push(liveItem('signature-spacing', '落款空行', '结束语紧接正文；落款单位与正文之间空3行，落款单位、成文日期、联系人之间不空行',
      observed, hasNumbered ? 'unchecked' : spacing.every(ok) ? 'match' : 'mismatch'));
  }
  items.push(liveItem('keep', '段落分页属性', '结合版面核对标题与下文、段内分页', `与下段同页${keepNext}段；段中不分页${keepLines}段；段前分页${pageBreaks}段；这些设置不自动判错`));
  // Desktop reads synchronously, so the layout queue is idle when this runs.
  items.push(liveItem('state', '实时检查状态', '当前编辑器读数，不代表已保存',
    `本次复查${checked}段；复用0段；空段${empty}；隐藏修订0字；读取${Math.max(0, Math.round(input.elapsedMs))}ms；队列空闲`));
  return items;
}
