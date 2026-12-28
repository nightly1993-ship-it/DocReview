import type { LayoutFinding } from '../layout/report';

export interface LiveLayoutReadResult {
  /** Bounded findings and local-only locator excerpts; native objects stay in MAIN. */
  items: LayoutFinding[];
}

/** Serialized into the approved frame. No closures, setters, fetches or commands. */
export async function executeOneShotLiveLayoutRead(): Promise<LiveLayoutReadResult> {
  // Chrome serializes each one-shot in isolation. Match a whole deployment, never a mix.
  const matchesVerifiedBuild = (resources: ReadonlySet<string | undefined>): boolean => [
    [
      'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
      'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
    ],
    [
      'index-pc.217f3671.chunk.zh-CN.js', 'doc_application_pc.566f24f7.chunk.zh-CN.js',
      'doc_rc_handler_pc.843453cc.chunk.zh-CN.js', 'uilManager_pc.d50b276c.chunk.zh-CN.js',
      'app-ready-common.5036283c.chunk.zh-CN.js', 'app-ready-common-writer_core.53da242c.chunk.zh-CN.js',
      'pc.72d6c1eb.chunk.zh-CN.js', 'openapi.ccc77c06.chunk.zh-CN.js',
    ],
  ].some(build => build.every(name => resources.has(name)));
  type Obj = Record<string, unknown>;
  type Kind = 'title' | 'recipient' | 'date' | 'signature' | 'note' | 'attachment' | 'caption' | 'h1' | 'h2' | 'h3' | 'h4' | 'body' | 'unknown';
  type Check = 'font' | 'size' | 'spacing' | 'scaling' | 'color' | 'indent' | 'alignment' | 'line' | 'before' | 'after' | 'widow' | 'width';
  type State = 'match' | 'mismatch' | 'unchecked';
  interface Row { paragraph: number; kind: Kind; checks: Record<Check, State>; fonts: string[]; observed?: Partial<Record<Check, string>>; expected?: Partial<Record<Check, string>>; anchor?: string }
  // Audit A-12: no result is cached on the page global (page scripts could
  // read or rewrite it); every read judges each paragraph afresh.
  const runtime = globalThis as typeof globalThis & { APP?: unknown };
  const obj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
  const get = (v: unknown, k: string): unknown => { try { return obj(v) ? v[k] : undefined; } catch { return undefined; } };
  const call = (v: unknown, k: string, ...args: unknown[]): unknown => {
    const fn = get(v, k); return typeof fn === 'function' ? fn.apply(v, args) : undefined;
  };
  const val = (v: unknown, k: string): unknown => {
    try { return typeof get(v, 'getPropVal') === 'function' ? call(v, 'getPropVal', k) : get(v, k); }
    catch { return undefined; }
  };
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10_000_000;
  const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64 && ![...v].some(c => c.charCodeAt(0) < 32);
  const item = (id: string, label: string, expected: string, observed: string, status: State = 'unchecked'): LayoutFinding => ({
    id: `live-${id}`, label, expected, observed: observed.slice(0, 128), status, source: 'live-editor',
    ...(status === 'unchecked' ? { reason: 'api-unsupported' as const } : {}),
  });
  const unavailable = (reason: string): LiveLayoutReadResult => ({ items: [item('state', '当前编辑器格式', '读取当前有效格式', reason)] });
  const began = performance.now();
  try {
    const paths = new Set(performance.getEntriesByType('resource').map(e => new URL(e.name).pathname.split('/').pop()));
    if (!matchesVerifiedBuild(paths)) {
      return unavailable('当前编辑器版本尚未核对，暂不支持实时检查');
    }
    const app = runtime.APP, data = get(app, 'data'), doc = get(data, 'doc');
    const logic = call(doc, 'getDataLogic', 'final');
    const length = call(doc, 'getMainTextLength');
    if (!obj(doc) || !obj(logic) || !integer(length) || length < 1 || length > 1_000_000) return unavailable('正文结构不可读或超过安全上限');
    const hidden = get(logic, 'specHidden'), prime = get(hidden, 'prime');
    const raw = call(prime, 'getText', 0, length);
    if (typeof raw !== 'string' || raw.length !== length) return unavailable('原生范围无法核对');
    const paragraphs = call(logic, 'collectPapxs', 0, length);
    const chars = call(logic, 'collectChpxs', 0, length);
    const validRuns = (runs: unknown, cap: number): runs is Obj[] => {
      if (!Array.isArray(runs) || runs.length < 1 || runs.length > cap) return false;
      let pos = 0;
      for (const r of runs) {
        if (!obj(r) || r.good !== true || r.pos !== pos || !integer(r.len) || r.len < 1 || !obj(r.prop)) return false;
        pos += r.len;
        if (pos > length) return false;
      }
      return pos === length;
    };
    if (!validRuns(paragraphs, 10000) || !validRuns(chars, 100000)) return unavailable('段落或字符范围不完整');
    const revisionUtils = get(get(doc, 'viewSettings'), 'utils');
    if (typeof get(revisionUtils, 'isRevisionHiddenChp') !== 'function') return unavailable('修订可见性无法确认');
    const fontVector = get(get(get(doc, 'fonttable'), 'naked_fonts'), 'vector');
    const fontName = (id: unknown): string | undefined => {
      if (!integer(id) || id >= 65536 || !Array.isArray(fontVector) || id >= fontVector.length) return;
      const name = get(get(fontVector[id], 'private'), 'name');
      return text(name) ? name : undefined;
    };
    const rows: Row[] = [];
    const fonts = new Set<string>();
    // `reused` stays in the state line (always 0) so its fixed format still parses.
    const objectParagraphs: number[] = [];
    let skipped = 0, empty = 0, blankSpacing = 0, checked = 0, hiddenChars = 0;
    const reused = 0;
    const blankRows: { paragraph: number; checks: Partial<Record<Check, State>>; observed?: Partial<Record<Check, string>>; expected?: Partial<Record<Check, string>>; anchor?: string }[] = [];
    let numbered = 0, numberingUnknown = 0, numberingRestart = 0, numberingJump = 0, numberingDuplicate = 0;
    let keepNext = 0, keepLines = 0, pageBreaks = 0;
    let sequenceUnknown = 0, numberFontRead = 0, numberFontBad = 0;
    const lists = new Map<string, number>();
    const paraKeys = ['horizontal_align_mode', 'first_line_indent_chars', 'first_line_indent_abs', 'line_spacing',
      'para_margin_before', 'para_margin_after', 'para_margin_before_auto', 'para_margin_after_auto',
      'para_lineunit_margin_before', 'para_lineunit_margin_after', 'widow_control', 'keep_next', 'keep_lines',
      'page_break_before', 'list_id', 'list_level', 'nest_level', 'para_type', 'right_indent_chars', 'right_indent_abs',
      'left_indent_chars', 'left_indent_abs'];
    const charKeys = ['font_name_asia_east', 'font_name_ascii', 'font_name_complex', 'font_size_normal', 'spacing', 'character_scale', 'bold', 'font_color'];
    let chIndex = 0;
    let deadline = performance.now() + 40;
    let yielded = false;
    const readProps = (prop: unknown, keys: readonly string[]): Obj => {
      const out: Obj = {};
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i]!;
        out[k] = val(prop, k);
      }
      return out;
    };
    const samePropValue = (a: unknown, b: unknown): boolean => {
      if (Object.is(a, b)) return true;
      if (obj(a) && obj(b)) return JSON.stringify(a) === JSON.stringify(b);
      return false;
    };
    const evidence: { pos: number; keys: readonly string[]; values: Obj; hidden?: boolean }[] = [];
    const projections: { pos: number; len: number; text: string }[] = [];
    const sameShape = (a: Obj[], b: Obj[]): boolean => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i]!.pos !== b[i]!.pos || a[i]!.len !== b[i]!.len) return false;
      }
      return true;
    };
    const sections = new Set<unknown>();
    const anchors = new Map<number, string>();
    const short = (v: unknown, scale = 1, unit = ''): string => num(v) ? `${Math.round(v / scale * 100) / 100}${unit}` : '未知';
    const bool = (v: unknown): string => v === true ? '开启' : v === false ? '关闭' : '未知';
    // Shown to users: say that a line-based spacing exists, never the raw engine value.
    const lineUnit = (v: unknown): string => v === 0 ? '0行' : num(v) ? '另有按行设置的间距' : '按行间距未知';
    // 字体颜色（2026-12-10）：原生 font_color 为 "#rrggbb"，null 是“自动”（按黑色计）；与套用同一口径。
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
    const paragraphValues = (pp: Obj): Partial<Record<Check, string>> => ({
      before: `${short(pp.para_margin_before,20,'磅')} / ${lineUnit(pp.para_lineunit_margin_before)} / 自动${bool(pp.para_margin_before_auto)}`,
      after: `${short(pp.para_margin_after,20,'磅')} / ${lineUnit(pp.para_lineunit_margin_after)} / 自动${bool(pp.para_margin_after_auto)}`,
      widow: bool(pp.widow_control),
      line: get(pp.line_spacing,'rule') === 'exact' ? `固定 ${short(get(pp.line_spacing,'value'),20,'磅')}` : `非固定或未知 / 原始值 ${short(get(pp.line_spacing,'value'))}`,
      indent: `${short(pp.first_line_indent_chars,100,'字')} / ${short(pp.first_line_indent_abs,20,'磅')}`,
      alignment: ({1:'左对齐',2:'居中',3:'右对齐',4:'两端对齐'} as Record<string,string>)[String(pp.horizontal_align_mode)] ?? '未知',
    });
    // 表题（2.1.67，用户 2026-11-04 决定）：居中、不缩进；与套用同一规则。
    const isTableCaption = (value: string): boolean => {
    const text = value.replace(/\r$/u, '').trim();
    return text.length <= 60 && !/[，。；！？,;!?]/u.test(text)
      && /^(?:续)?表\s*[0-9０-９]+(?:[-－.．][0-9０-９]+)?(?:\s*[：:]\s*|\s+)\S/u.test(text);
  };
    // WPS may put a page break at the start of a typed heading. Ignore it
    // only when parsing the ordinal. All ranges still use the original text.
    const headingLabel = (value: string): string => {
      let start = 0;
      while (start < value.length && '\u000f \t\u3000'.includes(value[start]!)) start++;
      return value.slice(start);
    };
    const heading = (value: string): Kind | undefined => {
      const label = headingLabel(value);
      if (/^[零〇一二三四五六七八九十百千]+、/u.test(label)) return 'h1';
      if (/^[（(][零〇一二三四五六七八九十百千]+[）)]/u.test(label)) return 'h2';
      if (/^[0-9０-９]+[.．](?![0-9０-９])/u.test(label)) return 'h3';
      if (/^[（(][0-9０-９]+[）)]/u.test(label)) return 'h4';
      return undefined;
    };
    // Same split as the apply path (2.1.66): a heading sharing its paragraph
    // with body text takes the heading font only up to the first 。.
    const headingSplitAt = (kind: Kind, value: string): number | undefined => {
      if (kind !== 'h1' && kind !== 'h2' && kind !== 'h3') return undefined;
      const at = value.indexOf('。');
      return at < 0 || value.slice(at + 1).trim() === '' ? undefined : at + 1;
    };
    // 全角/半角（2.1.67，用户 2026-11-03 要求）：GB/T 15834-2011 第5章中文标点
    // 各占一个字位置（全角）；GB/T 15835-2011 5.1.7.1 阿拉伯数字占半个字位置
    // （半角），5.1.1、5.1.2 千分撇与小数点随数字用半角；GB/T 15834 附录 B.3.3
    // 不带括号的阿拉伯数字序次语后用下脚点（外文标点，半角）；4.13.3.2 数值范围
    // 用浪纹线“～”。只改能确定的：半角标点须紧邻汉字或中文标点，数字之间的
    // “,”“:”保持半角，括号与引号须在段内成对，网址和邮箱整体不动。与套用、
    // 实时检查同一规则。返回需改的位置（相对段落可见文字，不含段落标记）。
    const widthFixes = (text: string): { at: number; to: string }[] => {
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
      // Linear O(n) scan of URLs (including non-ASCII domains/paths/queries/fragments & %xx)
      // and emails anchored at "@" (W06 + F01).
      const scanUrlFrom = (urlStart: number, hostStart: number): number => {
        let at = hostStart;
        let hostValid = false;
        if (at < n && text.charCodeAt(at) === 91) {
          // Stop malformed IPv6 literals locally. Repeated unclosed '[' must
          // not search through the remainder of the paragraph each time.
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
            // A following label, port or path establishes a mixed IDN label.
            // Otherwise keep prose following an ASCII TLD outside the URL.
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
            // Bound uncommitted lookahead even inside unclosed brackets or separator runs.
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
                // Balanced brackets inside a pending path are still part of that path.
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
            // The mailbox name can also end in an international character.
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
      // Bare domains may have several mixed-language labels and a port, and
      // may be followed directly by a query or fragment. Each backwards scan
      // stops at the preceding delimiter, so a run of slashes stays linear.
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
          // Do not treat list markers such as “1.公告/通知” as an address.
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
      // 括号：成对且内含汉字或紧邻中文时，半角的一侧改全角（含“(一)”“(1)”序号）。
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
      // 引号：段内半角引号成对出现、引号内有汉字时改为弯引号；单引号两侧不能是
      // 字母（避免英文撇号）。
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
      // 逐字：相邻字按括号、引号改过之后的样子判断（如“(暂定).”的句点）。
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
    };
    // Same role rules as the apply path: dated line, signature lines right
    // above it, contact note and title continuation. Table cells never count.
    // WPS inline drawing mark and the Unicode object replacement character.
    // WPS stores native fractions with hidden U+001A / U+001B markers.
    const hasInlineObject = (value: string): boolean => value.includes('\u0001') || value.includes('\ufffc')
      || value.includes('\u001a') || value.includes('\u001b');
    const roleLine = (value: string): string | undefined =>
      value.includes('\u0007') || hasInlineObject(value) ? undefined : value.replace(/[\r\n]+/gu, ' ').trim();
    const isDateLine = (value: string): boolean => {
      const line = roleLine(value);
      return line !== undefined && line.length <= 24 &&
        /^(?:[0-9０-９]{4}|[〇零一二三四五六七八九]{4})\s*年\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*月\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*日\s*。?$/u.test(line);
    };
    const isNoteLine = (value: string): boolean => {
      const line = roleLine(value);
      return line !== undefined && line.length <= 80 && /^[（(]?\s*(?:联系人|联系电话|联系方式)/u.test(line);
    };
    const isSignatureCandidate = (value: string): boolean => {
      const line = roleLine(value);
      return line !== undefined && line.length >= 2 && line.length <= 30 &&
        !/[。！？；：:，,]/u.test(line) && heading(line) === undefined && !isDateLine(line) && !isNoteLine(line) &&
        !/^(?:特此|此复|此致|专此|谨此|妥否|当否|以上|附件|附：|抄送|印发)/u.test(line);
    };
    // Closing phrase (特此函复 etc.): follows the body directly (2.1.61, same rule as apply).
    const isClosingLine = (value: string): boolean => {
      const line = roleLine(value);
      return line !== undefined && line.length <= 20 && /^(?:特此|此复|专此|谨此|妥否|当否)/u.test(line);
    };
    const isRecipientText = (line: string): boolean => line.length <= 120 && /[:：]$/u.test(line) && !/[。！？；]|(?:如下|下列)[:：]$/u.test(line);
    const endsWithDocumentType = (value: string): boolean =>
      /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|议题|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事|月报|周报|旬报|季报|年报|日报|快报|专报|汇报)$/u
        .test(roleLine(value) ?? '');
    const isTitleContinuation = (previous: string, value: string): boolean => {
      const before = roleLine(previous);
      const line = roleLine(value);
      return before !== undefined && line !== undefined && before.length <= 40 &&
        !/[。！？；：:，,、]$/u.test(before) && !endsWithDocumentType(before) &&
        line.length >= 2 && line.length <= 25 && !/[。！？；：:，,]/u.test(line) && !/^[（(—–-]/u.test(line) &&
        heading(line) === undefined && !isDateLine(line) && !isNoteLine(line) && !isRecipientText(line);
    };
    const lineWidth = (line: string): number => Array.from(line).reduce((total, char) => {
      const code = char.codePointAt(0) ?? 0;
      return total + (code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 0.5 : 1);
    }, 0);
    // Same rule as the apply path (2.1.67): “附件：1.×××” starts two characters in,
    // later numbers align with “1.”, wrapped lines with the first character of the name.
    const attachmentIndent = (text: string, lead: boolean): { left: number; first: number } | undefined => {
      const line = text.replace(/[\r\n]+/gu, ' ').trim();
      const body = lead ? line.replace(/^附件[:：]\s*/u, '') : line;
      if (body === '') return undefined;
      const ordinal = /^[0-9０-９]+[.．]/u.exec(body)?.[0] ?? '';
      const name = 5 + lineWidth(ordinal);
      return { left: name, first: (lead ? 2 : 5) - name };
    };
    // Same measurement as the apply path (2.1.67): where the first line of
    // “附件：1.×××” is actually laid out (the editor may squeeze its colon), in
    // twips from the text left edge. Layout data is only read.
    const firstLineX = (pos: number, len: number): number[] | undefined => {
      const lines = call(get(get(runtime.APP, 'data'), 'typoinfo'), 'collectTextLines', { begin: pos, end: pos + len });
      const groups = Array.isArray(lines) ? get(lines[0], 'glyphGroupInfos') : undefined;
      if (!Array.isArray(groups)) return undefined;
      const xs: number[] = [];
      for (const group of groups) {
        let x = get(group, 'x');
        const widths = get(group, 'widths') as ArrayLike<number> | undefined;
        if (!num(x) || widths === undefined || typeof widths.length !== 'number') return undefined;
        for (let k = 0; k < widths.length; k++) {
          const w = widths[k];
          if (!num(w) || w < 0) return undefined;
          xs.push(Math.round(x * 15));
          x += w;
        }
      }
      return xs;
    };
    let attachmentAnchor: { ordinal: number; perUnit: number } | undefined;
    // Right indent target in 1/100 character, as the native model stores it.
    const signatureTarget = (signature: string, date: string): number =>
      Math.round(Math.max(0, 4 + (lineWidth(roleLine(date) ?? '') - lineWidth(roleLine(signature) ?? '')) / 2) * 100);
    // Visible text of a later paragraph, for the read-only look-ahead only.
    const visibleAt = (index: number, fromChar: number): string | undefined => {
      const p = paragraphs[index];
      if (!p) return undefined;
      const props = p.prop as Obj;
      if ((val(props, 'nest_level') ?? 0) !== 0 || (val(props, 'para_type') ?? 0) !== 0 || get(props, 'table_row') !== undefined) return undefined;
      const start = p.pos as number, stop = start + (p.len as number);
      if (hasInlineObject(raw.slice(start, stop))) return undefined;
      let out = '';
      for (let j = fromChar; j < chars.length && (chars[j]!.pos as number) < stop; j++) {
        const c = chars[j]!;
        if ((c.pos as number) + (c.len as number) <= start || call(revisionUtils, 'isRevisionHiddenChp', c.prop)) continue;
        const begin = Math.max(start, c.pos as number), end = Math.min(stop, (c.pos as number) + (c.len as number));
        const part = get(call(hidden, 'getText', begin, end - begin), 'text');
        if (typeof part !== 'string') return undefined;
        out += part;
      }
      return out;
    };
    // Visible lines in order, for the 落款空行 check (same block rule as the apply path).
    // A missing property and a failed getter are distinct. Only explicit
    // negative evidence permits removing a visually blank paragraph.
    const paragraphNumbering = (prop: Record<string, unknown>): boolean | undefined => {
      try {
        const getter = prop.getPropVal;
        if (getter !== undefined && typeof getter !== 'function') return undefined;
        const list = typeof getter === 'function' ? getter.call(prop, 'list_id') : prop.list_id;
        const method = prop.hasAutoNum;
        if (method !== undefined && typeof method !== 'function') return undefined;
        const automatic = typeof method === 'function' ? method.call(prop) : undefined;
        if (method !== undefined && typeof automatic !== 'boolean') return undefined;
        if (list !== undefined && (typeof list !== 'number' || !Number.isSafeInteger(list) || list < -1)) return undefined;
        if (automatic === true || (list !== undefined && list !== -1)) return true;
        return list === -1 || automatic === false ? false : undefined;
      } catch { return undefined; }
    };
    const lineLog: { kind: 'blank' | 'text' | 'barrier'; text: string; numbered?: boolean; unknownNumbering?: boolean }[] = [];
    // 表格宽度（2026-11-11 用户要求检查与套用结论一致）：顶层表格各行宽度与所在节版心宽度比较，
    // 与套用的“适应页面宽度”同一目标。连续的表格段落算一个表格；只读行标记上的列网格。
    let legacyTables = false;
    try { legacyTables = call(doc, 'isCompatibilityMode') === true; } catch { /* Compare raw widths. */ }
    const tableRuns: { paragraph: number; pos: number; widths: number[]; unknown: boolean }[] = [];
    let tableOpen = false;
    // 序号连续性（2026-11-11 用户要求）：各级标题显示的序号（自动编号按编辑器显示的标签，手打的
    // 按段首文字），按文档顺序逐级核对。
    const sequenceRows: { paragraph: number; level: number; value: number }[] = [];
    // Title continuation state: last title paragraph (0-based) and its text.
    let lastTitle: { index: number; text: string; continued: number } | undefined;
    // 主送窗口（与套用同一规则）：第一个标题之后打开，直到第一行以冒号结尾的称谓行；
    // 中间隔着副标题、文号等其他行也不关。
    let recipientWindow: 'before' | 'open' | 'done' = 'before';
    // Same as the apply path (2.1.67): “1.”“2.” lines right after “附件：” name attachments.
    let attachmentList = false;
    // Across blank lines only the next number continues the list (附件之间夹空行，2026-11-03 实测).
    let attachmentNext: number | undefined;
    const attachmentOrdinal = (value: string): number | undefined => {
      const m = /^([0-9０-９]+)[.．](?![0-9０-９])/u.exec(value);
      return m ? Number(m[1]!.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xff10))) : undefined;
    };
    const nextAttachment = (value: string): number | undefined => {
      const name = value.replace(/^附件[:：]\s*/u, '');
      if (name === '') return 1;
      const n = attachmentOrdinal(name);
      return n === undefined ? undefined : n + 1;
    };
    for (const [paragraphIndex, p] of paragraphs.entries()) {
      if (performance.now() >= deadline) {
        yielded = true;
        const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
        if (typeof scheduler?.yield === 'function') await scheduler.yield();
        else await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 40;
      }
      const pos = p.pos as number, len = p.len as number, end = pos + len;
      const pp = readProps(p.prop, paraKeys);
      evidence.push({ pos, keys: paraKeys, values: pp });
      const section = call(get(doc, 'sections'), 'getSection', pos);
      if (section !== undefined) sections.add(section);
      const runs: { content: string; at: number; props: Obj; names: (string | undefined)[] }[] = [];
      let visible = '';
      while (chIndex < chars.length && (chars[chIndex]!.pos as number) + (chars[chIndex]!.len as number) <= pos) chIndex++;
      for (let j = chIndex; j < chars.length && (chars[j]!.pos as number) < end; j++) {
        const c = chars[j]!;
        const begin = Math.max(pos, c.pos as number), stop = Math.min(end, (c.pos as number) + (c.len as number));
        const isHidden = !!call(revisionUtils, 'isRevisionHiddenChp', c.prop);
        const props = readProps(c.prop, charKeys);
        evidence.push({ pos: c.pos as number, keys: charKeys, values: props, hidden: isHidden });
        if (isHidden) { hiddenChars += stop - begin; continue; }
        // Existing non-revision hidden ranges also matter (fields, hidden view).
        const projected = get(call(hidden, 'getText', begin, stop - begin), 'text');
        if (typeof projected !== 'string' || projected.length > stop - begin) return unavailable('可见范围无法确认');
        projections.push({ pos: begin, len: stop - begin, text: projected });
        visible += projected;
        if (projected.trim().length === 0) continue;
        // Read East Asian and Latin faces separately; unsupported scripts remain unknown.
        const names: (string | undefined)[] = [];
        const hasSurrogateUnit = (value: string): boolean => {
          for (let k = 0; k < value.length; k += 1) {
            const code = value.charCodeAt(k);
            if (code >= 0xd800 && code <= 0xdfff) return true;
          }
          return false;
        };
        if (/(?=\S)[\u0250-\u{10FFFF}]/u.test(projected)) names.push(fontName(props.font_name_asia_east));
        if (/[\u0021-\u024f]/u.test(projected)) names.push(fontName(props.font_name_ascii));
        if (/[\u0590-\u08ff\u{10000}-\u{10FFFF}]/u.test(projected) || hasSurrogateUnit(projected)) names.push(undefined);
        runs.push({ content: projected, at: visible.length - projected.length, props, names });
      }
      anchors.set(paragraphIndex + 1, visible.replace(/\r\n?/gu,'\n').replace(/\n$/u,''));
      if (pp.keep_next === true) keepNext++;
      if (pp.keep_lines === true) keepLines++;
      if (pp.page_break_before === true) pageBreaks++;
      if ((pp.nest_level !== undefined && pp.nest_level !== 0) || (pp.para_type !== undefined && pp.para_type !== 0)
        || get(p.prop, 'table_row') !== undefined || visible.includes('\u0007')) {
        if (!tableOpen) tableRuns.push({ paragraph: paragraphIndex + 1, pos, widths: [], unknown: false });
        tableOpen = true;
        const run = tableRuns[tableRuns.length - 1]!;
        // Row marker of the top-level table: its column grid gives the row width.
        if (pp.nest_level === 1 && pp.para_type === 2) {
          const row = get(p.prop, 'table_row'), grid = get(row, 'rgdxa');
          if (Array.isArray(grid) && grid.length >= 2 && grid.length <= 256
            && grid.every((v, i) => Number.isSafeInteger(v) && (!i || v > grid[i - 1]))) {
            const first = grid[0] as number, last = grid[grid.length - 1] as number;
            let width = last - first;
            // Same two-edge check as fitNativeTable. A negative grid origin
            // alone is not evidence that the table fits.
            if (legacyTables && first < 0) {
              const left = get(row, 'defCellInnerMarginLeft'), right = get(row, 'defCellInnerMarginRight');
              const margin = call(section, 'getPageMargin'), paper = call(section, 'getPageWidth');
              const ml = get(margin, 'left'), mr = get(margin, 'right');
              if (integer(left) && left > 0 && integer(right) && right > 0 && num(paper) && num(ml) && num(mr)) {
                const area = paper - ml - mr;
                if (last > area && Math.abs(first + left) <= 2 && Math.abs(last - right - area) <= 2
                  && Math.abs(width - left - right - area) <= 2) {
                  width = last - right - (first + left);
                }
              }
            }
            run.widths.push(width);
          } else run.unknown = true;
        } else if (pp.nest_level === undefined || (pp.para_type === undefined
          && (pp.nest_level !== 1 || get(p.prop, 'table_row') !== undefined))) run.unknown = true;
        // Entirely deleted table paragraphs have no visible mark. Like the
        // apply path, omit them from spacing checks only, not table metrics.
        skipped++;
        if (visible.length > 0) lineLog.push({ kind: 'barrier', text: '' });
        continue;
      }
      tableOpen = false;
      // A floating drawing keeps its U+0001 anchor in the raw paragraph
      // even though the final projection and Range.Text omit it.
      if (hasInlineObject(visible) || hasInlineObject(raw.slice(pos, end))) {
        objectParagraphs.push(paragraphIndex + 1);
        attachmentList = false;
        attachmentNext = undefined;
        lineLog.push({ kind: 'barrier', text: '' });
        continue;
      }
      // U+000F 独占一段时没有可判断字体的文字。仍检查段落属性，但不能
      // 把控制标记计入标题、附件或落款处可删除的空行（与套用路径一致）。
      const markerOnly = visible.includes('\u000f') && /^[ \t\u3000]*\r$/u.test(visible.replaceAll('\u000f', ''));
      if (visible.trim() === '' || markerOnly) {
        attachmentList = false;
        empty++;
        if (markerOnly) {
          attachmentNext = undefined;
          lineLog.push({ kind: 'barrier', text: '' });
        } else {
          // Fully hidden/deleted paragraphs have no visible paragraph mark.
          if (!/^[ \t\u3000]*\r$/u.test(visible)) continue;
          const numbering = obj(p.prop) ? paragraphNumbering(p.prop) : undefined;
          lineLog.push({ kind: 'blank', text: '', numbered: numbering !== false, unknownNumbering: numbering === undefined });
        }
        const eq = (v: unknown, target: unknown): State => v === undefined || v === null || typeof v !== typeof target
          ? 'unchecked' : v === target ? 'match' : 'mismatch';
        const every = (ss: State[]): State => ss.includes('mismatch') ? 'mismatch' : ss.includes('unchecked') ? 'unchecked' : 'match';
        const side = (name: string): State => every([eq(pp[`para_margin_${name}`], 0),
          eq(pp[`para_lineunit_margin_${name}`], 0), eq(pp[`para_margin_${name}_auto`], false)]);
        const before = side('before'), after = side('after');
        if (before === 'mismatch' || after === 'mismatch') blankSpacing++;
        blankRows.push({ paragraph: paragraphIndex + 1, observed: paragraphValues(pp), checks: { before, after, widow: eq(pp.widow_control, false),
          line: every([eq(get(pp.line_spacing, 'rule'), 'exact'), eq(get(pp.line_spacing, 'value'), 560)]) } });
        continue;
      }
      let kind: Kind | undefined, label = '';
      if (pp.list_id !== undefined && pp.list_id !== -1) {
        numbered++;
        const auto = get(data, 'autonum');
        const node = call(auto, 'getAutoNumNodeByPos', pos);
        if (get(auto, 'doc') === doc && get(auto, 'dataLogic') === logic && get(node, 'pos') === pos
          && get(node, 'end') === end && get(node, 'isVirtual') === false && get(node, 'rawListId') === pp.list_id
          && get(node, 'level') === pp.list_level) {
          const candidate = call(auto, 'formatAutoNumNode', node);
          if (text(candidate)) {
            label = candidate;
            const trimmed = candidate.trim();
            // Same full-label rule as the apply path: matched brackets, no
            // nested label.
            if (candidate.length <= 64 && !/[\r\n]/u.test(candidate)
              && /^(?:[零〇一二三四五六七八九十百千]+、|（[零〇一二三四五六七八九十百千]+）|\([零〇一二三四五六七八九十百千]+\)|[0-9０-９]+[.．]|（[0-9０-９]+）|\([0-9０-９]+\))$/u.test(trimmed)) kind = heading(trimmed);
          }
          const level = get(node, 'level'), index = get(node, 'index');
          if (integer(level) && integer(index) && integer(pp.list_id)) {
            const key = `${pp.list_id}:${level}`, previous = lists.get(key);
            if (previous !== undefined) {
              if (index < previous) numberingRestart++;
              else if (index === previous) numberingDuplicate++;
              else if (index > previous + 1) numberingJump++;
            }
            // A parent item permits restarting descendants; do not flag that as a jump.
            for (const existing of lists.keys()) if (existing.startsWith(`${pp.list_id}:`) && Number(existing.split(':')[1]) > level) lists.delete(existing);
            lists.set(key, index);
          } else sequenceUnknown++;
          const levels = get(get(node, 'format'), 'levels');
          const levelProps = Array.isArray(levels) && integer(level) && level < levels.length && get(node, 'usingOverride') !== true
            ? get(levels[level], 'chpx') : undefined;
          const numberNames = [...new Set([...label].map(c => c.charCodeAt(0) < 128 ? 'font_name_ascii' : 'font_name_asia_east'))].map(k => fontName(val(levelProps, k)));
          const numberSize = val(levelProps, 'font_size_normal');
          if (numberNames.length > 0 && numberNames.every(n => n !== undefined) && num(numberSize) && kind) {
            numberFontRead++;
            const wanted = kind === 'h1' ? '黑体' : kind === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
            if (numberNames.some(n => n !== wanted) || numberSize !== 320) numberFontBad++;
          }
        } else sequenceUnknown++;
        if (!kind) { kind = 'unknown'; numberingUnknown++; }
      }
      // The role can depend on neighbouring paragraphs (title continuation,
      // signature above the date), so it is settled before the cache key.
      const mainFont = runs[0]?.names[0];
      const size = runs[0]?.props.font_size_normal;
      let rightTarget: number | undefined;
      if (kind === undefined) {
        const trimmedVisible = visible.trim();
        const continuation = lastTitle !== undefined && lastTitle.index === paragraphIndex - 1 && lastTitle.continued < 2
          && isTitleContinuation(lastTitle.text, visible) && (endsWithDocumentType(visible) || (lastTitle.continued === 0 && (() => {
            const following = visibleAt(paragraphIndex + 1, chIndex);
            return following !== undefined && isTitleContinuation(visible, following) && endsWithDocumentType(following);
          })()));
        const signatureDate = (): string | undefined => {
          if (rows.length === 0 || !isSignatureCandidate(visible)) return undefined;
          const following = visibleAt(paragraphIndex + 1, chIndex);
          if (following === undefined) return undefined;
          if (isDateLine(following)) return following;
          if (!isSignatureCandidate(following)) return undefined;
          const after = visibleAt(paragraphIndex + 2, chIndex);
          return after !== undefined && isDateLine(after) ? after : undefined;
        };
        let date: string | undefined;
        kind = (!trimmedVisible.startsWith('\u000f') && (attachmentList || (attachmentNext !== undefined && attachmentOrdinal(trimmedVisible) === attachmentNext)) && heading(trimmedVisible) === 'h3' ? 'attachment'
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
      // Expected indents in twips: measured from line 1 of “附件：1.×××” when the
      // layout is readable, else counted in 16 pt characters.
      let hangingTw = hanging && { left: Math.round(hanging.left * 320), first: Math.round(hanging.first * 320) };
      // Counted values allow for a squeezed first line (about 0.4 character) when the layout is not readable yet.
      let hangingTolerance = 120;
      if (role !== 'attachment') attachmentAnchor = undefined;
      else if (attachmentLead) {
        attachmentAnchor = undefined;
        const line = visible.replace(/\r$/u, '');
        const afterColon = line.trimStart().replace(/^附件[:：]\s*/u, '');
        const ordinal = /^[0-9０-９]+[.．]/u.exec(afterColon)?.[0] ?? '';
        const at = line.length - afterColon.length;
        const rawSlice = raw.slice(pos, end);
        // Single native paragraph (no merged deleted `\r`): map visible indices to
        // paragraph-relative raw offsets so 0-width hidden revision slots in `xs` do not shift `at`.
        const rawOffsets = (): readonly number[] | undefined => {
          if (rawSlice === visible) return undefined;
          if (!rawSlice.endsWith('\r') || rawSlice.slice(0, -1).includes('\r')) return [];
          const offsets: number[] = [];
          for (let j = chIndex; j < chars.length && (chars[j]!.pos as number) < end; j++) {
            const c = chars[j]!;
            if (call(revisionUtils, 'isRevisionHiddenChp', c.prop)) continue;
            const begin = Math.max(pos, c.pos as number), stop = Math.min(end, (c.pos as number) + (c.len as number));
            const part = get(call(hidden, 'getText', begin, stop - begin), 'text');
            if (typeof part !== 'string' || part.length !== stop - begin) return [];
            for (let k = 0; k < part.length; k++) offsets.push(begin - pos + k);
          }
          return offsets.length === visible.length ? offsets : [];
        };
        const mapped = hanging !== undefined && ordinal !== '' ? rawOffsets() : [];
        const rawOrdinalAt = mapped === undefined ? at : mapped[at];
        const rawNameAt = mapped === undefined ? at + ordinal.length : mapped[at + ordinal.length];
        const hasSurrogateRaw = (value: string): boolean => {
          for (let k = 0; k < value.length; k += 1) {
            const code = value.charCodeAt(k);
            if (code >= 0xd800 && code <= 0xdfff) return true;
          }
          return false;
        };
        const xs = rawOrdinalAt !== undefined && rawNameAt !== undefined
          && !hasSurrogateRaw(rawSlice.slice(0, rawNameAt)) ? firstLineX(pos, len) : undefined;
        const ordinalX = rawOrdinalAt !== undefined ? xs?.[rawOrdinalAt] : undefined;
        const nameX = rawNameAt !== undefined ? xs?.[rawNameAt] : undefined;
        if (ordinalX !== undefined && nameX !== undefined && ordinalX < nameX && nameX <= 6400) {
          attachmentAnchor = { ordinal: ordinalX, perUnit: (nameX - ordinalX) / lineWidth(ordinal) };
          hangingTw = { left: nameX, first: 640 - nameX };
          hangingTolerance = 20;
        }
      } else if (hanging !== undefined && attachmentAnchor !== undefined) {
        const own = /^[0-9０-９]+[.．]/u.exec(visible.trim())?.[0] ?? '';
        const left = Math.round(attachmentAnchor.ordinal + attachmentAnchor.perUnit * lineWidth(own));
        hangingTw = { left, first: attachmentAnchor.ordinal - left };
        hangingTolerance = 20;
      }
      // “附件：”单独成行而下一行是“1.”：第一个附件名称应接在冒号后面。
      const leadAlone = attachmentLead && hanging === undefined
        && /^\s*[0-9０-９]+[.．](?![0-9０-９])/u.test(visibleAt(paragraphIndex + 1, chIndex) ?? '');
      // Spaces at either end of a date, signature or contact line shift it (a
      // right-aligned trailing space still takes room); apply trims them (2.1.61).
      const padded = ['date', 'signature', 'note'].includes(role) && /^[ \t\u3000\u00a0]|[ \t\u3000\u00a0]$/u.test(visible.replace(/\r$/u, ''));
      let row: Row;
      const widthFound = widthFixes(visible.replace(/\r$/u, ''));
      { // Judged afresh on every read; nothing is reused from an earlier run.
        checked++;
        const wantedFont = role === 'title' ? '方正小标宋简体' : role === 'h1' ? '黑体' : role === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
        const eq = (v: unknown, target: unknown): State => v === undefined || typeof v !== typeof target || (typeof v === 'number' && !num(v)) ? 'unchecked' : v === target ? 'match' : 'mismatch';
        const every = (states: State[]): State => states.includes('mismatch') ? 'mismatch' : states.length === 0 || states.includes('unchecked') ? 'unchecked' : 'match';
        const charCheck = (key: string, target: unknown): State => every(runs.map(r => eq(r.props[key], target)));
        // Heading part (whole paragraph unless split) vs body part; 三级标题 is bold only in its heading part.
        const splitAt = headingSplitAt(role, visible);
        const fontStates = runs.flatMap(r => {
          const parts = splitAt === undefined ? [{ head: true, part: r.content }]
            : [{ head: true, part: r.content.slice(0, Math.max(0, splitAt - r.at)) },
              { head: false, part: r.content.slice(Math.max(0, splitAt - r.at)) }];
          return parts.filter(({ part }) => part.trim() !== '').flatMap(({ head }) => [
            ...r.names.map(n => eq(n, head ? wantedFont : '仿宋_GB2312')),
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
        row = { paragraph: paragraphIndex + 1, kind: role, fonts: [...new Set(runs.flatMap(r => r.names).filter((v): v is string => v !== undefined))], checks: {
          font: every(fontStates),
          size: charCheck('font_size_normal', role === 'title' ? 440 : 320),
          spacing: charCheck('spacing', 0), scaling: charCheck('character_scale', 100),
          color: every(runs.map(r => colorState(r.props.font_color))),
          indent: padded || leadAlone ? 'mismatch' : hangingTw !== undefined
            ? every([eq(pp.left_indent_chars, 0), eq(pp.first_line_indent_chars, 0),
              num(pp.left_indent_abs) ? (Math.abs(pp.left_indent_abs - hangingTw.left) <= hangingTolerance ? 'match' : 'mismatch') : 'unchecked',
              num(pp.first_line_indent_abs) ? (Math.abs(pp.first_line_indent_abs - hangingTw.first) <= hangingTolerance ? 'match' : 'mismatch') : 'unchecked'])
            : right === undefined ? firstLine : every([firstLine, right]),
          alignment: eq(pp.horizontal_align_mode, align),
          line: every([eq(get(line, 'rule'), 'exact'), eq(get(line, 'value'), 560)]),
          before: every([eq(pp.para_margin_before, 0), eq(pp.para_lineunit_margin_before, 0), eq(pp.para_margin_before_auto, false)]),
          after: every([eq(pp.para_margin_after, 0), eq(pp.para_lineunit_margin_after, 0), eq(pp.para_margin_after_auto, false)]),
          widow: eq(pp.widow_control, false),
          width: widthFound.length > 0 ? 'mismatch' : 'match',
        } };
        if (role === 'unknown') for (const k of Object.keys(row.checks) as Check[]) row.checks[k] = 'unchecked';
      }
      const values = paragraphValues(pp);
      const indentShown = leadAlone ? '第一个附件名称另起一行'
        : hanging !== undefined ? `左${short(pp.left_indent_chars,100,'字')} / ${short(pp.left_indent_abs,320,'字')}，首行${values.indent}`
        : rightTarget === undefined ? values.indent : `首行${short(pp.first_line_indent_chars,100,'字')}，右${short(pp.right_indent_chars,100,'字')}`;
      const bolds = new Set(runs.filter(r => r.content.trim() !== '').map(r => r.props.bold));
      const boldShown = !['h1', 'h2', 'h3'].includes(row.kind) ? '' : bolds.size > 1 ? '，部分加粗' : bolds.has(true) ? '，加粗' : bolds.has(false) ? '，未加粗' : '';
      const digitFixes = widthFound.filter(f => /[0-9.]/u.test(f.to)).length;
      const widthShown = widthFound.length === 0 ? '符合' : [widthFound.length - digitFixes ? `半角标点${widthFound.length - digitFixes}处` : '',
        digitFixes ? `全角数字或序号点${digitFixes}处` : ''].filter(Boolean).join('、');
      row.observed = { ...values, width: widthShown, font: (row.fonts.join('、') || '未知').concat(boldShown).slice(0,120),
        indent: padded ? `${indentShown}，行首或行尾有空格` : indentShown,
        size: [...new Set(runs.map(r => short(r.props.font_size_normal,20,'磅')))].join('、').slice(0,120),
        spacing: [...new Set(runs.map(r => short(r.props.spacing,20,'磅')))].join('、').slice(0,120),
        scaling: [...new Set(runs.map(r => short(r.props.character_scale,1,'%')))].join('、').slice(0,120),
        color: [...new Set(runs.map(r => colorShown(r.props.font_color)))].join('、').slice(0,120) };
      const headingFont = row.kind === 'title' ? '方正小标宋简体' : row.kind === 'h1' ? '黑体' : row.kind === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
      const headingPart = row.kind === 'h3' ? `${headingFont}加粗` : row.kind === 'h1' || row.kind === 'h2' ? `${headingFont}不加粗` : headingFont;
      row.expected = { font: headingSplitAt(row.kind, visible) !== undefined ? `标题到第一个句号${headingPart}，其后仿宋_GB2312`
          : headingPart,
        size: row.kind === 'title' ? '22磅' : '16磅',
        indent: leadAlone ? '第一个附件名称紧接“附件：”（如“附件：1.×××”）'
          : hanging !== undefined ? '附件说明首行左空2字，序号与“1.”对齐，回行与附件名称首字对齐'
          : row.kind === 'date' ? '首行0字，右空4字，行首行尾无空格' : row.kind === 'signature' && rightTarget !== undefined
          ? `首行0字，右空${rightTarget / 100}字（以成文日期为准居中），行首行尾无空格` : ['title','recipient','caption'].includes(row.kind) ? '0字'
          : row.kind === 'note' ? '2字，行首行尾无空格' : '2字',
        alignment: row.kind === 'title' || row.kind === 'caption' ? '居中' : row.kind === 'date' || row.kind === 'signature' ? '右对齐' : '两端对齐' };
      rows.push(row);
      {
        // 附件正文、另起的标题之后序号重新开始是正常的。
        const shown = label ? label.trim() : headingLabel(visible.trim());
        if (role === 'title' || /^附件[0-9０-９一二三四五六七八九十]*[:：]?$/u.test(visible.trim())) sequenceRows.push({ paragraph: paragraphIndex + 1, level: 0, value: 0 });
        else if (role === 'h1' || role === 'h2' || role === 'h3' || role === 'h4') {
          const digits = /^[（(]?([零〇一二三四五六七八九十百千0-9０-９]+)/u.exec(shown)?.[1] ?? '';
          let value = 0;
          if (/^[0-9０-９]+$/u.test(digits)) value = Number(digits.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xff10)));
          else {
            // 一 … 九千九百九十九.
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
        ? { kind: 'text', text: visible.trim(), numbered: pp.list_id !== undefined && pp.list_id !== -1 } : { kind: 'barrier', text: '' });
      row.fonts.forEach(f => fonts.add(f));

    }
    if (yielded) {
      const finalParagraphs = call(logic, 'collectPapxs', 0, length), finalChars = call(logic, 'collectChpxs', 0, length);
      if (!validRuns(finalParagraphs, 10000) || !validRuns(finalChars, 100000)
        || !sameShape(finalParagraphs, paragraphs) || !sameShape(finalChars, chars)) return unavailable('读取期间范围发生变化，请重新检查');
      const finalP = new Map(finalParagraphs.map(p => [p.pos, p.prop]));
      const finalC = new Map(finalChars.map(c => [c.pos, c.prop]));
      // WPS returns new wrappers on every collection. Compare effective values,
      // never wrapper identity, which changes even in an untouched document.
      if (evidence.some(e => {
        const prop = (e.keys === paraKeys ? finalP : finalC).get(e.pos);
        if (!obj(prop)) return true;
        if (e.hidden !== undefined && !!call(revisionUtils, 'isRevisionHiddenChp', prop) !== e.hidden) return true;
        for (let i = 0; i < e.keys.length; i++) {
          const k = e.keys[i]!;
          if (!samePropValue(val(prop, k), e.values[k])) return true;
        }
        return false;
      }) || projections.some(p => get(call(hidden, 'getText', p.pos, p.len), 'text') !== p.text)) return unavailable('读取期间格式发生变化，请重新检查');
    }
    if (runtime.APP !== app || get(get(app, 'data'), 'doc') !== doc || call(doc, 'getDataLogic', 'final') !== logic
      || call(doc, 'getMainTextLength') !== length || call(prime, 'getText', 0, length) !== raw) return unavailable('读取期间文档发生变化，请重新检查');
    const labels: Record<Check, string> = { font: '字体', size: '字号', spacing: '字符间距', scaling: '字符缩放', color: '字体颜色',
      indent: '缩进', alignment: '对齐', line: '固定行距', before: '段前', after: '段后', widow: '孤行控制', width: '全角半角' };
    const expected: Record<Check, string> = { font: '按公文标题、各级标题和正文分类', size: '公文标题22磅，其余16磅', spacing: '0磅', scaling: '100%', color: '黑色或自动',
      indent: '标题/主送0字，成文日期右空4字，署名以日期居中，其余首行2字', alignment: '标题和表题居中、日期和署名右对齐、其余两端对齐', line: '固定28磅', before: '0磅、0行、关闭自动', after: '0磅、0行、关闭自动', widow: '关闭',
      width: '中文标点全角，数字半角' };
    const emittedAnchors = new Set<number>();
    // A paragraph whose text also occurs elsewhere (the signature inside the
    // title, a repeated table cell) is located with its neighbours, like a
    // blank paragraph; the sidebar then selects only the paragraph itself.
    const corpus = [...anchors.values()].join('\n');
    const repeated = (own: string): boolean => {
      const first = corpus.indexOf(own);
      return first >= 0 && corpus.indexOf(own, first + 1) >= 0;
    };
    // A blank paragraph is located through the nearest non-blank paragraphs on
    // both sides, up to 5 paragraphs away, with the blanks in between
    // (2026-11-04 用户同意：文末连续空行原本没有定位按钮).
    const blankAnchor = (paragraph: number): string => {
      let from = paragraph, to = paragraph;
      while (from > 1 && paragraph - from < 5 && !(anchors.get(from - 1) ?? '').trim()) from--;
      while (anchors.has(to + 1) && to - paragraph < 5 && !(anchors.get(to + 1) ?? '').trim()) to++;
      const parts: string[] = [];
      for (let at = from; at <= to; at++) parts.push(anchors.get(at) ?? '');
      return [(anchors.get(from - 1) ?? '').slice(-100), ...parts, (anchors.get(to + 1) ?? '').slice(0, 100)].join('\n');
    };
    const items = (Object.keys(labels) as Check[]).map(k => {
      const targets = [...rows, ...blankRows.filter(r => r.checks[k] !== undefined)].sort((a, b) => a.paragraph - b.paragraph);
      const good = targets.filter(r => r.checks[k] === 'match').length, bad = targets.filter(r => r.checks[k] === 'mismatch').length;
      const unknown = targets.length - good - bad;
      const positions = targets.filter(r => r.checks[k] === 'mismatch').slice(0, 6).map(r => r.paragraph).join('、');
      const finding = item(k, `实时${labels[k]}`, expected[k], `符合${good}段；不符${bad}段；无法确认${unknown}段；表格跳过${skipped}段${positions ? '；不符段号' + positions : ''}`,
        bad ? 'mismatch' : unknown || !targets.length ? 'unchecked' : 'match');
      finding.details = targets.filter(r => r.checks[k] !== 'match').concat(targets.filter(r => r.checks[k] === 'match')).slice(0,30).map(r => {
        let anchor: string | undefined;
        if (!emittedAnchors.has(r.paragraph)) {
          const own = anchors.get(r.paragraph) ?? '';
          const candidate = own.trim() && !repeated(own) ? own.slice(0,2048) : own.trim() ? `${(anchors.get(r.paragraph - 1) ?? '').slice(-100)}\n${own}\n${(anchors.get(r.paragraph + 1) ?? '').slice(0,100)}` : blankAnchor(r.paragraph);
          if (candidate.trim() && candidate.length <= 2048) {
            emittedAnchors.add(r.paragraph);
            anchor = candidate;
          }
        }
        return { paragraph: r.paragraph, status: r.checks[k] ?? 'unchecked', observed: r.observed?.[k] || '未知', expected: r.expected?.[k] ?? expected[k],
          ...(anchor !== undefined ? { anchor } : {}) };
      });
      return finding;
    });
    let resourceReady = 0, resourceFailed = 0, resourceUnknown = Math.max(0, fonts.size - 128), fallback = 0;
    const table = get(get(app, 'fontService'), '_fontTable');
    for (const name of [...fonts].slice(0, 128)) {
      const family = call(table, 'getFamilyByName', name);
      const draw = get(family, 'drawName'), match = get(family, 'matchFamily'), rawFaces = get(family, 'faces');
      const faces = rawFaces instanceof Map && rawFaces.size <= 256 ? [...rawFaces.values()] : rawFaces;
      const registeredFamily = get(family, 'family');
      if ((text(draw) && draw !== name && draw !== registeredFamily) || (text(match) && match !== name && match !== registeredFamily)) fallback++;
      if (!Array.isArray(faces) || !faces.length || faces.length > 256) { resourceUnknown++; continue; }
      const states = faces.map(f => get(f, '_dataStatus'));
      if (states.some(s => { const e = get(s, 'error'); return e !== undefined && e !== 0 && e !== false; })) resourceFailed++;
      else if (states.every(s => !!get(s, 'data') && !get(s, 'promise') && get(s, 'error') === 0)) resourceReady++;
      else resourceUnknown++;
    }
    if (objectParagraphs.length) {
      items.push(item('inline-objects', '图文段落', '手动核对图片、公式、嵌入对象和同行文字',
        `跳过${objectParagraphs.length}段；段号${objectParagraphs.slice(0, 6).join('、')}`));
    }
    items.push(item('font-names', '当前文字使用的字体', '中文与西文分别读取，包含混合字体', [...fonts].slice(0, 6).join('、') + (fonts.size > 6 ? '等' : '') || '无法确认'));
    items.push(item('font-resources', '字体资源与替代', '字体资源可用，字形替代需另行确认',
      `字体${fonts.size}种：就绪${resourceReady}，错误${resourceFailed}，未知${resourceUnknown}，疑似替代${fallback}`, resourceFailed ? 'mismatch' : 'unchecked'));
    items.push(item('numbering', '自动编号一致性', '按列表实例及层级检查，重启需结合语义',
      `编号${numbered}段；层级未知${numberingUnknown}；重启${numberingRestart}；疑似重复${numberingDuplicate}；疑似跳号${numberingJump}；计数未知${sequenceUnknown}`));
    items.push(item('number-font', '自动序号字体', '按标题层级核对序号的独立字体和字号',
      `序号${numbered}段；独立字体可读${numberFontRead}段；不符${numberFontBad}段；无法确认${numbered - numberFontRead}段；正文匹配不代替序号检查`, numberFontBad ? 'mismatch' : numbered > 0 && numberFontRead === numbered ? 'match' : 'unchecked'));
    const typo = get(data, 'typoinfo');
    const pages = get(typo, 'pageCount'), stable = get(typo, 'stablePageCount');
    const firstSection = [...sections][0];
    const grid = call(firstSection, 'getGridHeight'), columns = call(firstSection, 'getColumnsCount');
    items.push(item('pagination', '网格与分页', '检查空段段距、分页设置和排版稳定性',
      `节${sections.size}；页${integer(pages) ? pages : '未知'}/稳定${integer(stable) ? stable : '未知'}；栏${integer(columns) ? columns : '未知'}；首节网格${num(grid) ? grid / 20 + '磅' : '未知'}；空段非零段距${blankSpacing}`));
    let sectionBad = 0, sectionUnknown = 0, sectionIndex = 0;
    // Values of one section for display: the first non-conforming one, else the first.
    let shownSection = '', shownBad = false;
    for (const section of sections) {
      sectionIndex++;
      const margin = call(section, 'getPageMargin');
      const checks = [[call(section, 'getPageWidth'), 210], [call(section, 'getPageHeight'), 297],
        [get(margin, 'top'), 37], [get(margin, 'bottom'), 35], [get(margin, 'left'), 28], [get(margin, 'right'), 26]];
      if (checks.some(([v]) => !num(v))) { sectionUnknown++; continue; }
      const mm = checks.map(([v]) => Math.round((v as number) * 25.4 / 1440 * 10) / 10);
      const bad = checks.some(([v, target]) => Math.abs((v as number) * 25.4 / 1440 - (target as number)) > 1);
      if (bad) sectionBad++;
      if (mm.every(value => value >= 0 && value < 10000) && (!shownSection || (bad && !shownBad))) {
        shownSection = `；第${sectionIndex}节${mm[0]}×${mm[1]}毫米，上${mm[2]}、下${mm[3]}、左${mm[4]}、右${mm[5]}毫米`;
        shownBad = bad;
      }
    }
    items.push(item('sections', '各节纸张与页边距', 'A4；上37、下35、左28、右26毫米，允许1毫米误差',
      `节${sections.size}；不符${sectionBad}节；无法确认${sectionUnknown}节${shownSection}`, sectionBad ? 'mismatch' : !sections.size || sectionUnknown ? 'unchecked' : 'match'));
    // Anchor of one paragraph for the sidebar's 定位, sent once per paragraph.
    const anchorOf = (paragraph: number): { anchor?: string } => {
      if (emittedAnchors.has(paragraph)) return {};
      const own = anchors.get(paragraph) ?? '';
      const anchor = own.trim() && !repeated(own) ? own.slice(0, 2048)
        : own.trim() ? `${(anchors.get(paragraph - 1) ?? '').slice(-100)}\n${own}\n${(anchors.get(paragraph + 1) ?? '').slice(0, 100)}` : blankAnchor(paragraph);
      if (!anchor.trim() || anchor.length > 2048) return {};
      emittedAnchors.add(paragraph);
      return { anchor };
    };
    if (tableRuns.length > 0) {
      let good = 0, bad = 0, unknown = 0;
      const details: NonNullable<LayoutFinding['details']>[number][] = [];
      for (const run of tableRuns) {
        const section = call(get(doc, 'sections'), 'getSection', run.pos);
        const margin = call(section, 'getPageMargin');
        const pageWidth = call(section, 'getPageWidth'), left = get(margin, 'left'), right = get(margin, 'right');
        const textWidth = num(pageWidth) && num(left) && num(right) ? pageWidth - left - right : undefined;
        const columns = call(section, 'getColumnsCount');
        const mm = (twips: number): string => String(Math.round(twips * 25.4 / 1440));
        if (run.unknown || run.widths.length === 0 || textWidth === undefined || textWidth <= 0 || (integer(columns) && columns > 1)) {
          unknown++;
          if (details.length < 30) details.push({ paragraph: run.paragraph, status: 'unchecked', observed: '宽度无法读取', expected: '与版心同宽', ...anchorOf(run.paragraph) });
          continue;
        }
        // 1 毫米（约 57 缇）以内视为同宽，与页边距检查的容差一致。
        const off = run.widths.reduce((worst, width) => Math.abs(width - textWidth) > Math.abs(worst - textWidth) ? width : worst, textWidth);
        if (Math.abs(off - textWidth) <= 57) { good++; continue; }
        bad++;
        if (details.length < 30) details.push({ paragraph: run.paragraph, status: 'mismatch', observed: `宽约${mm(off)}毫米`, expected: `与版心同宽（约${mm(textWidth)}毫米）`, ...anchorOf(run.paragraph) });
      }
      const finding = item('tables', '表格宽度', '表格与版心同宽', `表格${tableRuns.length}个；符合${good}个；不符${bad}个；无法确认${unknown}个`,
        bad ? 'mismatch' : unknown ? 'unchecked' : 'match');
      finding.details = details;
      items.push(finding);
    }
    if (sequenceRows.some(row => row.level > 0)) {
      const cn = (n: number): string => n >= 100 ? String(n) : n < 10 ? '零一二三四五六七八九'[n]!
        : `${n < 20 ? '' : '零一二三四五六七八九'[Math.floor(n / 10)]!}十${n % 10 ? '零一二三四五六七八九'[n % 10]! : ''}`;
      const shownAs = (level: number, value: number): string => level === 1 ? `${cn(value)}、` : level === 2 ? `（${cn(value)}）` : level === 3 ? `${value}.` : `（${value}）`;
      const last = new Map<number, number>();
      let duplicate = 0, jump = 0, restart = 0, start = 0, total = 0;
      const details: NonNullable<LayoutFinding['details']>[number][] = [];
      const note = (paragraph: number, observed: string, expected: string): void => {
        if (details.length < 30) details.push({ paragraph, status: 'unchecked', observed, expected, ...anchorOf(paragraph) });
      };
      for (const row of sequenceRows) {
        if (row.level === 0) { last.clear(); continue; }
        total++;
        const previous = last.get(row.level), label = shownAs(row.level, row.value);
        // “1.”“（1）”这类条目常在不同小节各自重新编号：只看同一串里的重复和跳号。
        const strict = row.level <= 2;
        if (previous === undefined) {
          if (strict && row.value !== 1) { start++; note(row.paragraph, `从“${label}”开始`, `“${shownAs(row.level, 1)}”`); }
        } else if (row.value === previous) {
          duplicate++; note(row.paragraph, `“${label}”与前面重复`, `“${shownAs(row.level, previous + 1)}”`);
        } else if (row.value > previous + 1) {
          jump++; note(row.paragraph, `“${label}”前缺“${shownAs(row.level, previous + 1)}”`, `“${shownAs(row.level, previous + 1)}”`);
        } else if (row.value < previous && strict) {
          restart++; note(row.paragraph, `“${label}”排在“${shownAs(row.level, previous)}”之后`, `“${shownAs(row.level, previous + 1)}”`);
        }
        last.set(row.level, row.value);
        for (const level of [...last.keys()]) if (level > row.level) last.delete(level);
      }
      const finding = item('sequence', '序号连续性', '同一层级的序号从一起连续、不重复',
        `序号${total}处；重复${duplicate}处；跳号${jump}处；倒序或重新起头${restart}处；起始非一${start}处`,
        duplicate + jump + restart + start > 0 ? 'unchecked' : 'match');
      finding.details = details;
      items.push(finding);
    }
    // The document starts at its title; only count leading ordinary blank paragraphs.
    let titleBlanks = 0;
    while (lineLog[titleBlanks]?.kind === 'blank' && !lineLog[titleBlanks]!.numbered) titleBlanks++;
    const firstText = lineLog[titleBlanks];
    if (firstText?.kind === 'text' && !firstText.numbered && heading(firstText.text) === undefined
      && !isDateLine(firstText.text) && !isNoteLine(firstText.text) && !isRecipientText(firstText.text) && !isClosingLine(firstText.text)) {
      items.push(item('title-spacing', '标题上方空行', '标题上方不空行', `标题前空${titleBlanks}行`, titleBlanks ? 'mismatch' : 'match'));
      // Match the apply path's one-to-three title paragraphs, even before
      // their fonts and alignment have been corrected.
      let from = titleBlanks + 1;
      while (from < titleBlanks + 3 && lineLog[from]?.kind === 'text' && !lineLog[from]!.numbered
        && isTitleContinuation(lineLog[from - 1]!.text, lineLog[from]!.text)) from++;
      let end = from;
      while (lineLog[end]?.kind === 'blank' && !lineLog[end]!.numbered) end++;
      const recipient = lineLog[end];
      if ((from === titleBlanks + 1 || endsWithDocumentType(lineLog[from - 1]!.text))
        && recipient?.kind === 'text' && !recipient.numbered && heading(recipient.text) === undefined
        && !/^附件[:：]/u.test(recipient.text) && recipient.text.length >= 2 && isRecipientText(recipient.text)) {
        items.push(item('title-gap', '标题下方空行', '标题与抬头之间空 1 行', `标题后空${end - from}行`,
          end - from === 1 ? 'match' : 'mismatch'));
      }
    }
    // 附件之间的空行（2.1.67，用户 2026-11-04 决定删除）：“附件：”与序号接续的
    // “N.”行之间的空段；最后一个附件之后的空行不算。与套用同一规则。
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
      items.push(item('attachment-spacing', '附件空行', '附件说明各行之间不空行', `附件间空${attachmentGaps}行`, attachmentGaps ? 'mismatch' : 'match'));
    }
    // 落款空行: blank lines between the body and the first signature line
    // (should be 3) and inside the signature block (should be 0). Numbered
    // blanks are never counted as ordinary removable blank lines (W05).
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
      // Blank lines between the body and a closing phrase right above the signature.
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
        .some(line => line.unknownNumbering);
      spacing.push({ gap, inner, closing, numberedBlanks, unknown });
    }
    if (spacing.length) {
      const hasNumbered = spacing.some(s => s.numberedBlanks > 0);
      const ok = (s: { gap: number; inner: number; closing: number; numberedBlanks: number }): boolean =>
        s.numberedBlanks === 0 && s.gap === 3 && s.inner === 0 && s.closing === 0;
      const shown = spacing.find(s => s.unknown) ?? spacing.find(s => s.numberedBlanks > 0) ?? spacing.find(s => !ok(s)) ?? spacing[0]!;
      const observed = shown.unknown ? '落款区域空段编号状态无法确认' : hasNumbered
        ? `正文后空${shown.gap}行；落款内空${shown.inner}行；结束语前空${shown.closing}行；含自动编号空段${shown.numberedBlanks}行`
        : `正文后空${shown.gap}行；落款内空${shown.inner}行；结束语前空${shown.closing}行`;
      items.push(item('signature-spacing', '落款空行', '结束语紧接正文；落款单位与正文之间空3行，落款单位、成文日期、联系人之间不空行',
        observed, hasNumbered ? 'unchecked' : spacing.every(ok) ? 'match' : 'mismatch'));
    }
    items.push(item('keep', '段落分页属性', '结合版面核对标题与下文、段内分页', `与下段同页${keepNext}段；段中不分页${keepLines}段；段前分页${pageBreaks}段；这些设置不自动判错`));
    const nativeApi = get(data, 'api');
    const idle = call(nativeApi, 'isWholeIdle'), queries = call(nativeApi, 'hasQueryCommands'), updating = get(typo, 'isupdating');
    items.push(item('state', '实时检查状态', '当前编辑器读数，不代表已保存',
      `本次复查${checked}段；复用${reused}段；空段${empty}；隐藏修订${hiddenChars}字；读取${Math.round(performance.now() - began)}ms；${idle === true && queries === false && updating === false ? '队列空闲' : '完成状态未确认'}`));
    return { items };
  } catch { return unavailable('当前格式读取失败，请稍后重新检查'); }
}
