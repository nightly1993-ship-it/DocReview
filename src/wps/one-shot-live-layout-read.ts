import type { LayoutFinding } from '../layout/report';

export interface LiveLayoutReadResult {
  /** Bounded findings and local-only locator excerpts; native objects stay in MAIN. */
  items: LayoutFinding[];
}

/** Serialized into the approved frame. No closures, setters, fetches or commands. */
export async function executeOneShotLiveLayoutRead(): Promise<LiveLayoutReadResult> {
  type Obj = Record<string, unknown>;
  type Kind = 'title' | 'recipient' | 'date' | 'signature' | 'note' | 'h1' | 'h2' | 'h3' | 'h4' | 'body' | 'unknown';
  type Check = 'font' | 'size' | 'spacing' | 'scaling' | 'indent' | 'alignment' | 'line' | 'before' | 'after' | 'widow';
  type State = 'match' | 'mismatch' | 'unchecked';
  interface Row { paragraph: number; kind: Kind; checks: Record<Check, State>; fonts: string[]; observed?: Partial<Record<Check, string>>; expected?: Partial<Record<Check, string>>; anchor?: string }
  interface Cache { doc: unknown; until: number; entries: Map<number, { signature: string; row: Row }> }
  const runtime = globalThis as typeof globalThis & { APP?: unknown; __docreviewLiveLayoutV2?: Cache };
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
    if (!['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
      'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'].every(p => paths.has(p))) {
      return unavailable('当前编辑器版本尚未核对，请使用已保存文件检查');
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
    const old = runtime.__docreviewLiveLayoutV2;
    const cache: Cache = old?.doc === doc && old.until > Date.now() && old.entries instanceof Map
      ? old : { doc, until: Date.now() + 30_000, entries: new Map() };
    const next = new Map<number, { signature: string; row: Row }>();
    const rows: Row[] = [];
    const fonts = new Set<string>();
    let skipped = 0, empty = 0, blankSpacing = 0, reused = 0, checked = 0, hiddenChars = 0;
    const blankRows: { paragraph: number; checks: Partial<Record<Check, State>>; observed?: Partial<Record<Check, string>>; expected?: Partial<Record<Check, string>>; anchor?: string }[] = [];
    let numbered = 0, numberingUnknown = 0, numberingRestart = 0, numberingJump = 0, numberingDuplicate = 0;
    let keepNext = 0, keepLines = 0, pageBreaks = 0;
    let sequenceUnknown = 0, numberFontRead = 0, numberFontBad = 0;
    const lists = new Map<string, number>();
    const paraKeys = ['horizontal_align_mode', 'first_line_indent_chars', 'first_line_indent_abs', 'line_spacing',
      'para_margin_before', 'para_margin_after', 'para_margin_before_auto', 'para_margin_after_auto',
      'para_lineunit_margin_before', 'para_lineunit_margin_after', 'widow_control', 'keep_next', 'keep_lines',
      'page_break_before', 'list_id', 'list_level', 'nest_level', 'para_type', 'right_indent_chars', 'right_indent_abs'];
    const charKeys = ['font_name_asia_east', 'font_name_ascii', 'font_name_complex', 'font_size_normal', 'spacing', 'character_scale'];
    let chIndex = 0;
    let deadline = performance.now() + 40;
    const evidence: { pos: number; keys: string[]; encoded: string; hidden?: boolean }[] = [];
    const projections: { pos: number; len: number; text: string }[] = [];
    const shape = (runs: Obj[]): string => JSON.stringify(runs.map(r => [r.pos, r.len]));
    const initialShape = shape(paragraphs) + shape(chars);
    const sections = new Set<unknown>();
    const anchors = new Map<number, string>();
    const short = (v: unknown, scale = 1, unit = ''): string => num(v) ? `${Math.round(v / scale * 100) / 100}${unit}` : '未知';
    const bool = (v: unknown): string => v === true ? '开启' : v === false ? '关闭' : '未知';
    const lineUnit = (v: unknown): string => v === 0 ? '0行' : `行单位原始值 ${short(v)}`;
    const paragraphValues = (pp: Obj): Partial<Record<Check, string>> => ({
      before: `${short(pp.para_margin_before,20,'磅')} / ${lineUnit(pp.para_lineunit_margin_before)} / 自动${bool(pp.para_margin_before_auto)}`,
      after: `${short(pp.para_margin_after,20,'磅')} / ${lineUnit(pp.para_lineunit_margin_after)} / 自动${bool(pp.para_margin_after_auto)}`,
      widow: bool(pp.widow_control),
      line: get(pp.line_spacing,'rule') === 'exact' ? `固定 ${short(get(pp.line_spacing,'value'),20,'磅')}` : `非固定或未知 / 原始值 ${short(get(pp.line_spacing,'value'))}`,
      indent: `${short(pp.first_line_indent_chars,100,'字')} / ${short(pp.first_line_indent_abs,20,'磅')}`,
      alignment: ({1:'左对齐',2:'居中',3:'右对齐',4:'两端对齐'} as Record<string,string>)[String(pp.horizontal_align_mode)] ?? '未知',
    });
    // Same ordinal rules as the apply path and the saved check.
    const heading = (label: string): Kind | undefined => {
      if (/^[零〇一二三四五六七八九十百千]+、/u.test(label)) return 'h1';
      if (/^[（(][零〇一二三四五六七八九十百千]+[）)]/u.test(label)) return 'h2';
      if (/^[0-9０-９]+[.．](?![0-9０-９])/u.test(label)) return 'h3';
      if (/^[（(][0-9０-９]+[）)]/u.test(label)) return 'h4';
      return undefined;
    };
    // Same role rules as the apply path: dated line, signature lines right
    // above it, contact note and title continuation. Table cells never count.
    const roleLine = (value: string): string | undefined =>
      value.includes('\u0007') ? undefined : value.replace(/[\r\n]+/gu, ' ').trim();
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
    const isRecipientText = (line: string): boolean => line.length <= 120 && /[:：]$/u.test(line) && !/[。！？；]|(?:如下|下列)[:：]$/u.test(line);
    const endsWithDocumentType = (value: string): boolean =>
      /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事)$/u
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
    const lineLog: { kind: 'blank' | 'text' | 'barrier'; text: string }[] = [];
    // Title continuation state: last title paragraph (0-based) and its text.
    let lastTitle: { index: number; text: string; continued: number } | undefined;
    for (const [paragraphIndex, p] of paragraphs.entries()) {
      if (performance.now() >= deadline) {
        const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
        if (typeof scheduler?.yield === 'function') await scheduler.yield();
        else await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 40;
      }
      const pos = p.pos as number, len = p.len as number, end = pos + len;
      const pp = Object.fromEntries(paraKeys.map(k => [k, val(p.prop, k)]));
      evidence.push({ pos, keys: paraKeys, encoded: JSON.stringify(pp) });
      const section = call(get(doc, 'sections'), 'getSection', pos);
      if (section !== undefined) sections.add(section);
      const runs: { content: string; props: Obj; names: (string | undefined)[] }[] = [];
      let visible = '';
      while (chIndex < chars.length && (chars[chIndex]!.pos as number) + (chars[chIndex]!.len as number) <= pos) chIndex++;
      for (let j = chIndex; j < chars.length && (chars[j]!.pos as number) < end; j++) {
        const c = chars[j]!;
        const begin = Math.max(pos, c.pos as number), stop = Math.min(end, (c.pos as number) + (c.len as number));
        const isHidden = !!call(revisionUtils, 'isRevisionHiddenChp', c.prop);
        const props = Object.fromEntries(charKeys.map(k => [k, val(c.prop, k)]));
        evidence.push({ pos: c.pos as number, keys: charKeys, encoded: JSON.stringify(props), hidden: isHidden });
        if (isHidden) { hiddenChars += stop - begin; continue; }
        // Existing non-revision hidden ranges also matter (fields, hidden view).
        const projected = get(call(hidden, 'getText', begin, stop - begin), 'text');
        if (typeof projected !== 'string' || projected.length > stop - begin) return unavailable('可见范围无法确认');
        projections.push({ pos: begin, len: stop - begin, text: projected });
        visible += projected;
        if (projected.trim().length === 0) continue;
        // Read East Asian and Latin faces separately; unsupported scripts remain unknown.
        const names: (string | undefined)[] = [];
        if ([...projected].some(c => c.charCodeAt(0) > 0x24f && c.trim() !== '')) names.push(fontName(props.font_name_asia_east));
        if (/[\u0021-\u024f]/u.test(projected)) names.push(fontName(props.font_name_ascii));
        if (/[\u0590-\u08ff\ud800-\udfff]/u.test(projected)) names.push(undefined);
        runs.push({ content: projected, props, names });
      }
      anchors.set(paragraphIndex + 1, visible.replace(/\r\n?/gu,'\n').replace(/\n$/u,''));
      if (pp.keep_next === true) keepNext++;
      if (pp.keep_lines === true) keepLines++;
      if (pp.page_break_before === true) pageBreaks++;
      if ((pp.nest_level !== undefined && pp.nest_level !== 0) || (pp.para_type !== undefined && pp.para_type !== 0)
        || get(p.prop, 'table_row') !== undefined || visible.includes('\u0007')) { skipped++; lineLog.push({ kind: 'barrier', text: '' }); continue; }
      if (visible.trim() === '') {
        empty++;
        // Fully hidden/deleted paragraphs have no visible paragraph mark.
        if (!/^[ \t\u3000]*\r$/u.test(visible)) continue;
        lineLog.push({ kind: 'blank', text: '' });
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
            // Same full-label rule as the apply path and the saved check
            // (automatic-heading.ts): matched brackets, no nested label.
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
        kind = heading(trimmedVisible) ?? (pp.horizontal_align_mode === 2 && (size === 440 || mainFont?.includes('小标宋')) || continuation ? 'title'
          : isDateLine(visible) ? 'date'
          : isNoteLine(visible) ? 'note'
          : (date = signatureDate()) !== undefined ? 'signature'
          : rows.at(-1)?.kind === 'title' && isRecipientText(trimmedVisible) ? 'recipient' : 'body');
        if (kind === 'date') rightTarget = 400;
        if (kind === 'signature' && date !== undefined) rightTarget = signatureTarget(visible, date);
      }
      if (kind === 'title') {
        lastTitle = { index: paragraphIndex, text: visible,
          continued: lastTitle !== undefined && lastTitle.index === paragraphIndex - 1 ? lastTitle.continued + 1 : 0 };
      }
      const role: Kind = kind;
      const signature = JSON.stringify([paragraphIndex, visible, pp, runs.map(r => [r.content, r.props, r.names]), label, role, rightTarget, rows.length, rows.at(-1)?.kind]);
      const existing = cache.entries.get(pos);
      let row: Row;
      if (existing?.signature === signature) { row = existing.row; reused++; }
      else {
        checked++;
        const wantedFont = role === 'title' ? '方正小标宋简体' : role === 'h1' ? '黑体' : role === 'h2' ? '楷体_GB2312' : '仿宋_GB2312';
        const eq = (v: unknown, target: unknown): State => v === undefined || typeof v !== typeof target || (typeof v === 'number' && !num(v)) ? 'unchecked' : v === target ? 'match' : 'mismatch';
        const every = (states: State[]): State => states.includes('mismatch') ? 'mismatch' : states.length === 0 || states.includes('unchecked') ? 'unchecked' : 'match';
        const charCheck = (key: string, target: unknown): State => every(runs.map(r => eq(r.props[key], target)));
        const align = role === 'title' ? 2 : role === 'date' || role === 'signature' ? 3 : role === 'body' ? 4 : 1;
        const indent = ['title', 'recipient', 'date', 'signature'].includes(role) ? 0 : 200;
        const line = pp.line_spacing;
        const firstLine: State = indent !== 0 && pp.first_line_indent_chars === 0 && num(pp.first_line_indent_abs) && pp.first_line_indent_abs !== 0
          ? 'unchecked' : every([eq(pp.first_line_indent_chars, indent), ...(indent === 0 ? [eq(pp.first_line_indent_abs, 0)] : [])]);
        // Right indent set only in points cannot be converted reliably; leave it unconfirmed.
        const right: State | undefined = rightTarget === undefined ? undefined
          : !num(pp.right_indent_chars) ? 'unchecked'
          : pp.right_indent_chars === 0 && num(pp.right_indent_abs) && pp.right_indent_abs !== 0 ? 'unchecked'
          : Math.abs(pp.right_indent_chars - rightTarget) <= 25 ? 'match' : 'mismatch';
        row = { paragraph: paragraphIndex + 1, kind: role, fonts: [...new Set(runs.flatMap(r => r.names).filter((v): v is string => v !== undefined))], checks: {
          font: every(runs.flatMap(r => r.names.map(n => eq(n, wantedFont)))),
          size: charCheck('font_size_normal', role === 'title' ? 440 : 320),
          spacing: charCheck('spacing', 0), scaling: charCheck('character_scale', 100),
          indent: right === undefined ? firstLine : every([firstLine, right]),
          alignment: eq(pp.horizontal_align_mode, align),
          line: every([eq(get(line, 'rule'), 'exact'), eq(get(line, 'value'), 560)]),
          before: every([eq(pp.para_margin_before, 0), eq(pp.para_lineunit_margin_before, 0), eq(pp.para_margin_before_auto, false)]),
          after: every([eq(pp.para_margin_after, 0), eq(pp.para_lineunit_margin_after, 0), eq(pp.para_margin_after_auto, false)]),
          widow: eq(pp.widow_control, false),
        } };
        if (role === 'unknown') for (const k of Object.keys(row.checks) as Check[]) row.checks[k] = 'unchecked';
      }
      row.observed = { ...paragraphValues(pp), font: row.fonts.join('、').slice(0,120) || '未知',
        ...(rightTarget === undefined ? {} : { indent: `首行${short(pp.first_line_indent_chars,100,'字')}，右${short(pp.right_indent_chars,100,'字')}` }),
        size: [...new Set(runs.map(r => short(r.props.font_size_normal,20,'磅')))].join('、').slice(0,120),
        spacing: [...new Set(runs.map(r => short(r.props.spacing,20,'磅')))].join('、').slice(0,120),
        scaling: [...new Set(runs.map(r => short(r.props.character_scale,1,'%')))].join('、').slice(0,120) };
      row.expected = { font: row.kind === 'title' ? '方正小标宋简体' : row.kind === 'h1' ? '黑体' : row.kind === 'h2' ? '楷体_GB2312' : '仿宋_GB2312',
        size: row.kind === 'title' ? '22磅' : '16磅',
        indent: row.kind === 'date' ? '首行0字，右空4字' : row.kind === 'signature' && rightTarget !== undefined
          ? `首行0字，右空${rightTarget / 100}字（以成文日期为准居中）` : ['title','recipient'].includes(row.kind) ? '0字' : '2字',
        alignment: row.kind === 'title' ? '居中' : row.kind === 'date' || row.kind === 'signature' ? '右对齐' : row.kind === 'body' ? '两端对齐' : '左对齐' };
      next.set(pos, { signature, row }); rows.push(row);
      lineLog.push(visible.endsWith('\r') ? { kind: 'text', text: visible.trim() } : { kind: 'barrier', text: '' });
      row.fonts.forEach(f => fonts.add(f));

    }
    const finalParagraphs = call(logic, 'collectPapxs', 0, length), finalChars = call(logic, 'collectChpxs', 0, length);
    if (!validRuns(finalParagraphs, 10000) || !validRuns(finalChars, 100000)
      || shape(finalParagraphs) + shape(finalChars) !== initialShape) return unavailable('读取期间范围发生变化，请重新检查');
    const finalP = new Map(finalParagraphs.map(p => [p.pos, p.prop]));
    const finalC = new Map(finalChars.map(c => [c.pos, c.prop]));
    // WPS returns new wrappers on every collection. Compare effective values,
    // never wrapper identity, which changes even in an untouched document.
    if (evidence.some(e => {
      const prop = (e.keys === paraKeys ? finalP : finalC).get(e.pos);
      return !obj(prop) || JSON.stringify(Object.fromEntries(e.keys.map(k => [k, val(prop, k)]))) !== e.encoded
        || (e.hidden !== undefined && !!call(revisionUtils, 'isRevisionHiddenChp', prop) !== e.hidden);
    }) || projections.some(p => get(call(hidden, 'getText', p.pos, p.len), 'text') !== p.text)) return unavailable('读取期间格式发生变化，请重新检查');
    if (runtime.APP !== app || get(get(app, 'data'), 'doc') !== doc || call(doc, 'getDataLogic', 'final') !== logic
      || call(doc, 'getMainTextLength') !== length || call(prime, 'getText', 0, length) !== raw) return unavailable('读取期间文档发生变化，请重新检查');
    runtime.__docreviewLiveLayoutV2 = { doc, until: Date.now() + 30_000, entries: next };
    // Memory-only cache is disposable and self-expiring, even if the panel closes.
    setTimeout(() => {
      const current = runtime.__docreviewLiveLayoutV2;
      if (current && current.until <= Date.now()) delete runtime.__docreviewLiveLayoutV2;
    }, 30_100);
    const labels: Record<Check, string> = { font: '字体', size: '字号', spacing: '字符间距', scaling: '字符缩放',
      indent: '缩进', alignment: '对齐', line: '固定行距', before: '段前', after: '段后', widow: '孤行控制' };
    const expected: Record<Check, string> = { font: '按公文标题、各级标题和正文分类', size: '公文标题22磅，其余16磅', spacing: '0磅', scaling: '100%',
      indent: '标题/主送0字，成文日期右空4字，署名以日期居中，其余首行2字', alignment: '标题居中、日期和署名右对齐、正文两端、其余左对齐', line: '固定28磅', before: '0磅、0行、关闭自动', after: '0磅、0行、关闭自动', widow: '关闭' };
    const emittedAnchors = new Set<number>();
    const items = (Object.keys(labels) as Check[]).map(k => {
      const targets = [...rows, ...blankRows.filter(r => r.checks[k] !== undefined)].sort((a, b) => a.paragraph - b.paragraph);
      const good = targets.filter(r => r.checks[k] === 'match').length, bad = targets.filter(r => r.checks[k] === 'mismatch').length;
      const unknown = targets.length - good - bad;
      const positions = targets.filter(r => r.checks[k] === 'mismatch').slice(0, 6).map(r => r.paragraph).join('、');
      const finding = item(k, `实时${labels[k]}`, expected[k], `符合${good}段；不符${bad}段；无法确认${unknown}段；表格跳过${skipped}段${positions ? '；不符段号' + positions : ''}`,
        bad ? 'mismatch' : unknown || !targets.length ? 'unchecked' : 'match');
      finding.details = targets.filter(r => r.checks[k] !== 'match').concat(targets.filter(r => r.checks[k] === 'match')).slice(0,30).map(r => {
        const own = anchors.get(r.paragraph) ?? '';
        const anchor = own.trim() ? own.slice(0,2048) : `${(anchors.get(r.paragraph - 1) ?? '').slice(-100)}\n${own}\n${(anchors.get(r.paragraph + 1) ?? '').slice(0,100)}`;
        const includeAnchor = !emittedAnchors.has(r.paragraph) && anchor.trim() && anchor.length <= 2048;
        if (includeAnchor) emittedAnchors.add(r.paragraph);
        return { paragraph: r.paragraph, status: r.checks[k] ?? 'unchecked', observed: r.observed?.[k] || '未知', expected: r.expected?.[k] ?? expected[k],
          ...(includeAnchor ? { anchor } : {}) };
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
    // 落款空行: blank lines between the body and the first signature line
    // (should be 3) and inside the signature block (should be 0).
    const spacing: { gap: number; inner: number }[] = [];
    for (let date = 0; date < lineLog.length; date++) {
      if (lineLog[date]!.kind !== 'text' || !isDateLine(lineLog[date]!.text)) continue;
      const blanksAbove = (from: number): number => { let n = 0; while (from - n >= 0 && lineLog[from - n]!.kind === 'blank' && n < 3) n++; return n; };
      const blanksBelow = (from: number): number => { let n = 0; while (from + n < lineLog.length && lineLog[from + n]!.kind === 'blank' && n < 3) n++; return n; };
      let first = date, found = 0, inner = 0;
      while (found < 2) {
        const gap = blanksAbove(first - 1), at = first - 1 - gap;
        if (gap > 2 || at < 0 || lineLog[at]!.kind !== 'text' || !isSignatureCandidate(lineLog[at]!.text)) break;
        inner += gap; first = at; found++;
      }
      if (!found) continue;
      let gap = 0, bodyEnd = first - 1;
      while (bodyEnd >= 0 && lineLog[bodyEnd]!.kind === 'blank') { gap++; bodyEnd--; }
      if (bodyEnd < 0 || lineLog[bodyEnd]!.kind !== 'text') continue;
      for (let last = date; ;) {
        const below = blanksBelow(last + 1), at = last + 1 + below;
        if (below > 2 || at >= lineLog.length || lineLog[at]!.kind !== 'text' || !isNoteLine(lineLog[at]!.text)) break;
        inner += below; last = at;
      }
      spacing.push({ gap, inner });
    }
    if (spacing.length) {
      const shown = spacing.find(s => s.gap !== 3 || s.inner !== 0) ?? spacing[0]!;
      items.push(item('signature-spacing', '落款空行', '落款单位与正文之间空3行，落款单位、成文日期、联系人之间不空行',
        `正文后空${shown.gap}行；落款内空${shown.inner}行`, spacing.every(s => s.gap === 3 && s.inner === 0) ? 'match' : 'mismatch'));
    }
    items.push(item('keep', '段落分页属性', '结合版面核对标题与下文、段内分页', `与下段同页${keepNext}段；段中不分页${keepLines}段；段前分页${pageBreaks}段；这些设置不自动判错`));
    const nativeApi = get(data, 'api');
    const idle = call(nativeApi, 'isWholeIdle'), queries = call(nativeApi, 'hasQueryCommands'), updating = get(typo, 'isupdating');
    items.push(item('state', '实时检查状态', '当前编辑器读数，不代表已保存',
      `本次复查${checked}段；复用${reused}段；空段${empty}；隐藏修订${hiddenChars}字；读取${Math.round(performance.now() - began)}ms；${idle === true && queries === false && updating === false ? '队列空闲' : '完成状态未确认'}`));
    return { items };
  } catch { return unavailable('当前格式读取失败，请使用已保存文件检查'); }
}
