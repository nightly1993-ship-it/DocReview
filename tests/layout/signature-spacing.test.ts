import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { describeLayoutApplyResult } from '../../src/layout/apply-message';
import { OA_20261228 } from '../fixtures/wps-build';

const buildFiles = [
  'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
];

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

interface Paragraph {
  text: string;
  prop: Record<string, unknown>;
  /** Hidden (deleted revision) characters inside the paragraph text, [start, end). */
  hidden?: [number, number];
  /** Native bold per character (undefined = not set). */
  bold?: (boolean | undefined)[];
  /** Native character spacing (twips) and scaling (%) per character (2026-11-06). */
  spacing?: number[];
  scale?: number[];
  /** Native font colour ('#rrggbb' or null for auto) per character (2026-12-10). */
  color?: (string | null | undefined)[];
  font: Record<string, unknown>;
  format: Record<string, unknown>;
}
interface Command {
  name: string;
  param: { pos: number; len: number; opType: number; value: number | boolean; isAuto?: boolean; unit?: number; rule?: number; rgs: { pos: number; len: number }[] };
}

/** A document whose Range.Text writes really insert and remove paragraphs. */
function documentHost(texts: string[], options: { native?: boolean; inert?: boolean; hidden?: Record<number, [number, number]>;
  track?: unknown; finalView?: boolean; controls?: boolean; props?: Record<number, Record<string, unknown>>;
  beforeRange?: (start: number, end: number) => void; afterWrite?: () => void;
  /** 2026-11-06 真机：文字写入后原生模型滞后约 60 毫秒才更新；期间原生读数仍是写入前的。 */
  nativeLagMs?: number; idleHost?: boolean;
  /** The editor accepts the spacing/scaling commands but nothing changes. */
  inertCharacterCommands?: boolean;
  /** Laid-out first line of a paragraph: glyph groups with x and per-character widths (px). */
  layout?: (begin: number, end: number) => { x: number; widths: number[] }[] | undefined } = {}) {
  const native = options.native ?? true;
  const make = (text: string): Paragraph => ({ text, font: {}, format: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() },
    prop: { list_id: -1, para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0, para_lineunit_margin_after: 0,
      para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
      line_spacing: { rule: 'exact', value: 560 }, right_indent_chars: 0, right_indent_abs: 0 } });
  let paragraphs = texts.map(make);
  for (const [index, props] of Object.entries(options.props ?? {})) Object.assign(paragraphs[Number(index)]!.prop, props);
  for (const [index, span] of Object.entries(options.hidden ?? {})) paragraphs[Number(index)]!.hidden = span;
  const textWrites: string[] = [];
  const spans: [number, number, string][] = [];
  // Native views lag behind the public text after a write when nativeLagMs is set.
  let lagged: Paragraph[] | undefined;
  let lagUntil = 0;
  const nativeParagraphs = (): Paragraph[] => (lagged !== undefined && Date.now() < lagUntil ? lagged : paragraphs);
  const raw = () => paragraphs.map(p => p.text).join('');
  const rowsOf = (list: Paragraph[]) => {
    let pos = 0;
    return list.map(p => { const row = { p, pos, len: p.text.length }; pos += p.text.length; return row; });
  };
  const rows = () => rowsOf(paragraphs);
  const splice = (start: number, end: number, value: string): void => {
    textWrites.push(value);
    spans.push([start, end, value]);
    if (options.inert) return;
    if (options.nativeLagMs !== undefined) {
      lagged = paragraphs.map(p => ({ ...p }));
      lagUntil = Date.now() + options.nativeLagMs;
    }
    const all = rows();
    const head = all.filter(r => r.pos + r.len <= start).map(r => r.p);
    const tail = all.filter(r => r.pos >= end && !(start === end && r.pos === start)).map(r => r.p);
    const owners = all.filter(r => !head.includes(r.p) && !tail.includes(r.p));
    const next = raw().slice(0, start) + value + raw().slice(end);
    const headLength = head.reduce((n, p) => n + p.text.length, 0);
    const tailLength = tail.reduce((n, p) => n + p.text.length, 0);
    const middle = next.slice(headLength, next.length - tailLength);
    // A deleted mark is part of the native paragraph. Only newly visible
    // marks split it, and prior deletions stay on the same side of the edit.
    const oldHidden = owners.length === 1 ? owners[0]!.p.hidden : undefined;
    const shift = value.length - (end - start);
    const hidden = oldHidden && oldHidden[1] <= start - headLength ? oldHidden
      : oldHidden && oldHidden[0] >= end - headLength ? [oldHidden[0] + shift, oldHidden[1] + shift] as const : undefined;
    const pieces: string[] = [];
    let offset = 0;
    for (let i = 0; i < middle.length; i++) {
      if (middle[i] !== '\r' || (hidden && i >= hidden[0] && i < hidden[1])) continue;
      pieces.push(middle.slice(offset, i + 1));
      offset = i + 1;
    }
    // Text left without a mark (a deleted paragraph's hidden revision text)
    // joins the next paragraph and stays hidden there.
    const leftover = middle.slice(pieces.join('').length);
    const owner = owners[0]?.p;
    if (leftover.length > 0 && tail[0] !== undefined) {
      const carried = owner?.hidden !== undefined && owner.hidden[0] === 0 ? Math.min(owner.hidden[1], leftover.length) : 0;
      tail[0].text = leftover + tail[0].text;
      tail[0].hidden = carried > 0 ? [0, carried] : tail[0].hidden;
    }
    // The paragraph holding the edit end keeps its mark (and properties).
    const keep = owners.at(-1)?.p;
    offset = 0;
    const rebuilt = pieces.map((text, i) => {
      const p = i === pieces.length - 1 && keep ? Object.assign(keep, { text }) : make(text);
      p.hidden = hidden && hidden[0] >= offset && hidden[1] <= offset + text.length
        ? [hidden[0] - offset, hidden[1] - offset] : undefined;
      offset += text.length;
      return p;
    });
    paragraphs = [...head, ...rebuilt, ...tail];
    options.afterWrite?.();
  };
  // The host's projection: hidden revision characters are not part of Range.Text.
  const projectOf = (list: Paragraph[]) => (start: number, end: number): string => rowsOf(list).map(r => {
    let out = '';
    for (let i = Math.max(start, r.pos); i < Math.min(end, r.pos + r.len); i += 1) {
      const rel = i - r.pos;
      if (r.p.hidden !== undefined && rel >= r.p.hidden[0] && rel < r.p.hidden[1]) continue;
      out += r.p.text[rel];
    }
    return out;
  }).join('');
  const project = (start: number, end: number): string => projectOf(paragraphs)(start, end);
  const nativeProject = (start: number, end: number): string => projectOf(nativeParagraphs())(start, end);
  const nativeRaw = () => nativeParagraphs().map(p => p.text).join('');
  const papx = () => rowsOf(nativeParagraphs()).map(r => ({ good: true, pos: r.pos, len: r.len, prop: r.p.prop }));
  // Character runs split where the hidden span or the bold value changes.
  const chpx = () => rowsOf(nativeParagraphs()).flatMap(r => {
    const runs: { pos: number; len: number; hidden: boolean; bold: boolean | undefined; spacing: number | undefined; scale: number | undefined; color: string | null | undefined }[] = [];
    for (let k = 0; k < r.len; k += 1) {
      const hidden = r.p.hidden !== undefined && k >= r.p.hidden[0] && k < r.p.hidden[1];
      const bold = r.p.bold?.[k], spacing = r.p.spacing?.[k], scale = r.p.scale?.[k], color = r.p.color?.[k];
      const last = runs.at(-1);
      if (last !== undefined && last.hidden === hidden && last.bold === bold && last.spacing === spacing && last.scale === scale && last.color === color) last.len += 1;
      else runs.push({ pos: r.pos + k, len: 1, hidden, bold, spacing, scale, color });
    }
    return runs.map(run => ({ good: true, pos: run.pos, len: run.len,
      prop: { ...(run.hidden ? { hidden: true } : {}), ...(run.bold === undefined ? {} : { bold: run.bold }),
        ...(run.spacing === undefined ? {} : { spacing: run.spacing }), ...(run.scale === undefined ? {} : { character_scale: run.scale }),
        ...(run.color === undefined ? {} : { font_color: run.color }) } }));
  });
  const overlapping = <T extends { pos: number; len: number }>(items: T[], pos: number, len: number) =>
    items.filter(r => r.pos < pos + len && r.pos + r.len > pos);
  let fullReads = 0;
  const logic = {
    specHidden: { getText: (pos: number, len: number) => ({ text: nativeProject(pos, pos + len) }),
      prime: { getText: (pos: number, len: number) => {
        const text = nativeRaw();
        if (pos === 0 && len === text.length) fullReads++;
        return text.slice(pos, pos + len);
      } } },
    collectPapxs: (pos: number, len: number) => overlapping(papx(), pos, len),
    collectChpxs: (pos: number, len: number) => overlapping(chpx(), pos, len),
  };
  const commands: Command[] = [];
  const executor = { exec: vi.fn((command: Command) => {
    commands.push(command);
    const p = command.param;
    if (p.opType === 0) {
      // Font_Bold: character format only.
      for (const row of rows()) for (let k = 0; k < row.len; k += 1) {
        if (row.pos + k >= p.pos && row.pos + k < p.pos + p.len) (row.p.bold ??= [])[k] = Boolean(p.value);
      }
      return true;
    }
    if (p.opType === 9) {
      // Font_Color: 0xRRGGBB integer formatted as '#rrggbb'.
      if (options.inertCharacterCommands) return true;
      const hex = `#${(Number(p.value) & 0xffffff).toString(16).padStart(6, '0')}`;
      for (const row of rows()) for (let k = 0; k < row.len; k += 1) {
        if (row.pos + k < p.pos || row.pos + k >= p.pos + p.len) continue;
        (row.p.color ??= Array.from(row.p.text, () => '#000000'))[k] = hex;
      }
      return true;
    }
    if (p.opType === 55 || p.opType === 56) {
      // Font_Scaling (%) / Font_Spacing (points; stored in twips).
      if (options.inertCharacterCommands) return true;
      for (const row of rows()) for (let k = 0; k < row.len; k += 1) {
        if (row.pos + k < p.pos || row.pos + k >= p.pos + p.len) continue;
        if (p.opType === 56) (row.p.spacing ??= Array.from(row.p.text, () => 0))[k] = Math.round(Number(p.value) * 20);
        else (row.p.scale ??= Array.from(row.p.text, () => 100))[k] = Number(p.value);
      }
      return true;
    }
    for (const row of logic.collectPapxs(p.pos, p.len)) {
      if (p.opType === 103 && p.unit === 4) Object.assign(row.prop, { right_indent_chars: Math.round(Number(p.value) * 100), right_indent_abs: 0 });
      if (p.opType === 101 && p.unit === 0) Object.assign(row.prop, { left_indent_abs: Math.round(Number(p.value) * 20), left_indent_chars: 0 });
      if (p.opType === 102 && p.unit === 0) Object.assign(row.prop, { first_line_indent_abs: Math.round(Number(p.value) * 20), first_line_indent_chars: 0 });
      if (p.opType === 115) row.prop.widow_control = p.value;
      if (p.opType === 13) row.prop.line_spacing = { rule: p.rule === 4 ? 'exact' : 'auto', value: Number(p.value) * 20 };
    }
    return true;
  }) };
  const info = Object.fromEntries(['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea'].map(key => [key, false]));
  const doc = { getDataLogic: () => logic, getMainTextLength: () => nativeRaw().length,
    getBodyRange: () => ({ begin: 0, end: raw().length }), contentControls: { collect: (): unknown[] => options.controls ? [{}] : [] },
    viewSettings: { utils: { isRevisionHiddenChp: (prop: Record<string, unknown>) => prop.hidden === true,
      isRevisionHiddenMode: () => options.finalView ?? false } } };
  const app = { isReadOnly: () => false, restrictEditHandler: { isRestrictProtectOn: false },
    data: { doc, api: { isConnected: () => true, hasBlocking: () => false,
      ...(options.idleHost ? { isWholeIdle: () => true, hasQueryCommands: () => false } : {}) },
      typoinfo: { ...(options.idleHost ? { isTypoEnd: true, isupdating: false, pageCount: 1, stablePageCount: 1 } : {}),
        collectTextLines: ({ begin, end }: { begin: number; end: number }) => {
        const groups = options.layout?.(begin, end);
        return groups === undefined ? [] : [{ glyphGroupInfos: groups }];
      } },
      selection: { selContext: { isInHeaderFooter: false }, selInfo: { getSelectionInfo: () => info } } },
    view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } } };
  const range = (start: number, end: number, font: Record<string, unknown> = {}, format: Record<string, unknown> = {
    SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() }) => {
    const holder: Record<string, unknown> = { Start: start, End: end, Font: font, ParagraphFormat: format };
    Object.defineProperty(holder, 'Text', { get: () => project(start, end), set: (value: string) => splice(start, end, value), enumerable: true });
    return holder;
  };
  const api = { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    TrackRevisions: 'track' in options ? options.track : false,
    Content: { Paragraphs: {
      get Count() { return paragraphs.length; },
      Item: (i: number) => {
        const row = rows()[i - 1];
        return row === undefined ? undefined : { Range: range(row.pos, row.pos + row.len, row.p.font, row.p.format) };
      },
    } },
    Range: (start: number, end: number) => { options.beforeRange?.(start, end); return range(start, end); },
  } } };
  if (native) vi.stubGlobal('APP', app);
  vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (native ? buildFiles : []).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const rightIndents = () => commands.filter(c => c.param.opType === 103)
    .map(c => [project(c.param.pos, c.param.pos + c.param.len).replace('\r', ''), c.param.value]);
  return { fullReads: () => fullReads, texts: () => paragraphs.map(p => p.text), visible: () => rows().map(r => project(r.pos, r.pos + r.len)).filter(Boolean),
    bold: (index: number) => paragraphs[index]!.bold,
    prop: (index: number) => paragraphs[index]!.prop,
    setBold: (index: number, value: boolean) => { const p = paragraphs[index]!; p.bold = Array.from(p.text, () => value); },
    setCharacter: (index: number, spacing: number, scale: number) => { const p = paragraphs[index]!;
      p.spacing = Array.from(p.text, () => spacing); p.scale = Array.from(p.text, () => scale); },
    character: (index: number) => ({ spacing: paragraphs[index]!.spacing, scale: paragraphs[index]!.scale }),
    setColor: (index: number, value: string | null | ((k: number) => string | null | undefined)) => {
      const p = paragraphs[index]!;
      p.color = Array.from(p.text, (_, k) => typeof value === 'function' ? value(k) : value);
    },
    color: (index: number) => paragraphs[index]!.color,
    font: (index: number) => paragraphs[index]!.font,
    app: () => (globalThis as unknown as { APP: typeof app }).APP,
    commands,
    hiddenText: () => paragraphs.filter(p => p.hidden !== undefined).map(p => p.text.slice(p.hidden![0], p.hidden![1])), textWrites, spans, rightIndents,
    change: (index: number, text: string) => { paragraphs[index]!.text = text; } };
}

const head = ['关于做好有关工作的通知\r', '\r', '各部门：\r', '现将有关事项通知如下。\r'];
const block = ['某某有限公司\r', '某某集团办公室\r', '2026年10月3日\r', '（联系人：张三，电话：12345678）\r'];
const blanks = (count: number) => Array.from({ length: count }, () => '\r');

describe('apply: no blank paragraphs above the document title', () => {
  it('removes multiple leading blanks and whitespace paragraphs, keeping title/recipient spacing', async () => {
    const title = ['某某有限公司\r', '关于做好有关工作的通知\r', '\r', '各部门：\r', '现将有关事项通知如下。\r'];
    const host = documentHost(['\r', ' \t　\r', ...title]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^标题空行:已删除2行/u);
    expect(host.texts()).toEqual(title);
    expect(host.spans).toEqual([[1, 5, ''], [0, 1, '']]);
  });

  it('cleans the title and signature gaps independently', async () => {
    const host = documentHost(['\r', '\r', ...head, ...block]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('标题空行:已删除2行');
    expect(result.ok && result.summary).toContain('落款空行:已调整');
    expect(host.texts()).toEqual([...head, ...blanks(3), ...block]);
  });

  it('does not write text when the title already starts the document', async () => {
    const host = documentHost(head);
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(host.textWrites).toEqual([]);
  });

  it.each([
    ['unverified host', { native: false }],
    ['content controls', { controls: true }],
    ['table paragraph', { props: { 0: { nest_level: 1 } } }],
    ['numbered blank', { props: { 0: { list_id: 1 } } }],
    ['numbered title', { props: { 2: { list_id: 1 } } }],
    ['visible deleted revisions', { track: true, finalView: false }],
    ['unknown revision state', { track: undefined }],
  ])('does not delete leading blanks with %s', async (_name, options) => {
    const texts = ['\r', '\r', ...head];
    const host = documentHost(texts, options);
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(host.textWrites).toEqual([]);
    expect(host.texts()).toEqual(texts);
  });

  it('allows the final revision view and keeps hidden deleted text', async () => {
    const host = documentHost(['旧文\r', ...head], { hidden: { 0: [0, 2] }, track: true, finalView: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('标题空行:已删除1行');
    expect(host.visible()).toEqual(head);
    expect(host.hiddenText()).toEqual(['旧文']);
  });

  it('does not delete an entirely blank document or a heading without a document title', async () => {
    const host = documentHost(['\r', '\r']);
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(host.textWrites).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const heading = documentHost(['\r', '一、工作情况\r', '正文。\r']);
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(heading.textWrites).toEqual([]);
  });

  it('refuses a target changed during async range creation before any text write', async () => {
    let changed = false;
    const host = documentHost(['\r', ...head], { beforeRange: () => {
      if (!changed) { changed = true; host.change(0, '新内容\r'); }
    } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('标题空行:未删除');
    expect(host.textWrites).toEqual([]);
    expect(host.texts()[0]).toBe('新内容\r');
  });

  it('locks after a deletion is issued but has no effect', async () => {
    const host = documentHost(['\r', ...head], { inert: true });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'title-blanks@0:s' });
    expect(host.textWrites).toEqual(['']);
  });

  it('locks if other document text changes after a deletion', async () => {
    const host = documentHost(['\r', '\r', ...head], { afterWrite: () => host.change(2, '他人新内容\r') });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'title-blanks@0:s' });
    expect(host.textWrites).toEqual(['']);
  });
});

describe('apply: one blank between title and recipient', () => {
  const recipient = ['公司领导：\r', '正文内容。\r'];
  it.each([0, 1, 5, 10])('leaves exactly one blank when starting with %i', async count => {
    const host = documentHost([head[0]!, ...blanks(count), ...recipient], {
      track: true, finalView: true, idleHost: true,
    });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.visible()).toEqual([head[0]!, '\r', ...recipient]);
    expect(host.textWrites).toHaveLength(Math.abs(count - 1));
  });

  it('keeps one space-only paragraph after a wrapped title with hidden revisions', async () => {
    const title = '关于审议年度预算的议题\r';
    const host = documentHost(['旧段\r', '旧字' + title, ' \r', ' \r', ...recipient], {
      hidden: { 0: [0, 3], 1: [0, 2] }, track: true, finalView: true, idleHost: true,
    });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.visible()).toEqual([title, ' \r', ...recipient]);
    expect(host.hiddenText()).toEqual(['旧段\r', '旧字']);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.textWrites).toEqual(['']);
  });

  it('normalizes both sides of a split title without touching later gaps', async () => {
    const title = ['某某有限公司\r', '董事会会议\r', '年度预算议题\r'];
    const body = [...recipient, '\r', '\r', '工作要求：\r'];
    const host = documentHost(['\r', ...title, '　\r', '\t\r', '\r', ...body], { idleHost: true });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.texts()).toEqual([...title, '\r', ...body]);
    expect(host.textWrites).toEqual(['', '', '']);
  });

  it.each([
    ['numbered blank', { props: { 1: { list_id: 3 } } }],
    ['numbered retained blank', { props: { 2: { list_id: 3 } } }],
    ['table', { props: { 2: { nest_level: 1 } } }],
    ['controls', { controls: true }],
    ['visible revisions', { track: true, finalView: false }],
  ] as const)('does not trim through %s', async (_name, options) => {
    const host = documentHost([head[0]!, '\r', '\r', ...recipient], { ...options, idleHost: true });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.textWrites).toEqual([]);
  });

  it('does not remove a gap before ordinary body text or an attachment label', async () => {
    const host = documentHost([head[0]!, '\r', '\r', '附件：\r', '正文内容。\r'], { idleHost: true });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.textWrites).toEqual([]);
  });

  it('reports a skipped trim when controls appear during the range read', async () => {
    const options = { idleHost: true, controls: false, beforeRange: () => { options.controls = true; } };
    const host = documentHost([head[0]!, '\r', '\r', ...recipient], options);
    const result = await executeOneShotLayoutApply();
    expect(host.textWrites).toEqual([]);
    expect(result.ok && describeLayoutApplyResult(result)).toContain('标题与抬头之间');
  });

  it('locks after an ineffective trim and does not replay', async () => {
    const host = documentHost([head[0]!, '\r', '\r', '\r', ...recipient], { inert: true, idleHost: true });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'recipient-blank@0:s' });
    expect(host.textWrites).toEqual(['']);
  });
});

describe('apply: blank lines around the signature block', () => {
  it('pads one visible blank to three after an attachment without replacing deleted marks before the signature', async () => {
    const body = [...head, '附件：1.有关工作方案\r'];
    const gap = '    旧文\r\r\r\r';
    const prefix = '\r\r\r';
    const signature = [block[0]!, ...block.slice(2)];
    const host = documentHost([...body, gap, prefix + signature[0]!, ...signature.slice(1)], {
      hidden: { [body.length]: [4, gap.length - 1], [body.length + 1]: [0, prefix.length] },
      track: true, finalView: true, idleHost: true,
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('落款空行:已调整');
    const first = body.join('').length + gap.length + prefix.length;
    expect(host.spans).toEqual([[first, first + 1, '\r\r某']]);
    expect(host.visible()).toEqual([...body, '    \r', '\r', '\r', ...signature]);
    expect(host.hiddenText()).toEqual([gap.slice(4, -1), prefix]);
    const again = await executeOneShotLayoutApply();
    expect(again.ok && again.summary).toContain('落款空行:已符合');
    expect(host.textWrites).toHaveLength(1);
  });

  it('keeps hidden trailing signature text outside the first visible character', async () => {
    const host = documentHost([...head, '某某有限公司旧名\r', ...block.slice(2)], {
      hidden: { [head.length]: [6, 8] }, track: true, finalView: true, idleHost: true,
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('落款空行:已调整');
    expect(host.visible()).toEqual([...head, ...blanks(3), block[0]!, ...block.slice(2)]);
    expect(host.hiddenText()).toEqual(['旧名']);
  });

  it('does not span a hidden deletion splitting a supplementary first character', async () => {
    const host = documentHost([...head, '\ud840旧\udc00某公司\r', '\r', ...block.slice(2)], {
      hidden: { [head.length]: [1, 2] }, track: true, finalView: true, idleHost: true,
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('落款空行:未调整');
    expect(host.textWrites).toEqual([]); // Preflight also prevents partial inner-gap deletions.
  });

  it('skips insertion if a control appears during the range read', async () => {
    const options = { track: true, finalView: true, idleHost: true, controls: false,
      hidden: { [head.length]: [0, 1] as [number, number] }, beforeRange: () => { options.controls = true; } };
    const host = documentHost([...head, '\r某某有限公司\r', ...block.slice(2)], options);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('落款空行:未调整');
    expect(host.textWrites).toEqual([]);
  });

  it('locks without replay if an old deletion changes despite the expected visible spacing', async () => {
    const host = documentHost([...head, '\r', '旧某某有限公司\r', ...block.slice(2)], {
      hidden: { [head.length + 1]: [0, 1] }, track: true, finalView: true, idleHost: true,
      afterWrite: () => host.change(head.length + 1, '改\r'),
    });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'signature-spacing@0:s' });
    expect(host.visible()).toEqual([...head, ...blanks(3), block[0]!, ...block.slice(2)]);
    expect(host.textWrites).toEqual(['\r\r某']);
  });

  it('pads the gap to three blank lines and removes blank lines inside the block', async () => {
    const host = documentHost([...head, ...blanks(2), block[0]!, '\r', block[1]!, block[2]!, '\r', block[3]!]);
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.summary).toMatch(/^落款空行:已调整/u);
    expect(host.texts()).toEqual([...head, ...blanks(3), ...block]);
    // Formatting runs on the adjusted document: signature lines and the date get their right indent.
    expect(host.rightIndents()).toEqual([['某某有限公司', 4.25], ['某某集团办公室', 3.75], ['2026年10月3日', 4]]);
  });

  it('removes extra blank lines and inserts missing ones before the first signature line', async () => {
    const extra = documentHost([...head, ...blanks(5), ...block]);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(extra.texts()).toEqual([...head, ...blanks(3), ...block]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const none = documentHost([...head, ...block.slice(0, 3)]);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(none.texts()).toEqual([...head, ...blanks(3), ...block.slice(0, 3)]);
    // The marks are inserted before the first character; the signature text stays the same.
    expect(none.textWrites).toEqual(['\r\r\r某']);
  });

  it('writes nothing when the spacing already conforms', async () => {
    const host = documentHost([...head, ...blanks(3), ...block]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:已符合/u);
    expect(host.textWrites).toEqual([]);
  });

  it('removes only the visible mark of a blank line holding a deleted passage', async () => {
    // As on the test document: a blank line between the date and the contact
    // still contains 74 characters deleted under track changes.
    const deleted = '旧的聊天记录';
    const texts = [...head, ...blanks(3), block[0]!, block[1]!, '2026年9月 日\r', `${deleted}\r`, block[3]!];
    const host = documentHost(texts, { hidden: { [texts.length - 2]: [0, deleted.length] } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:已调整/u);
    expect(host.textWrites).toEqual(['']);
    expect(host.visible()).toEqual([...head, ...blanks(3), block[0]!, block[1]!, '2026年9月 日\r', block[3]!]);
    // The deleted passage is kept as hidden revision text, now in the contact paragraph.
    expect(host.hiddenText()).toEqual([deleted]);
    // A date with the day left blank still anchors the signature: width 6, so 4 + (6 − 6) / 2 and 4 + (6 − 7) / 2.
    expect(host.rightIndents()).toEqual([['某某有限公司', 4], ['某某集团办公室', 3.5], ['2026年9月 日', 4]]);
  });

  it('leaves a blank line alone when hidden text sits between visible characters', async () => {
    const texts = [...head, ...blanks(3), block[0]!, ' 删\r', ...block.slice(1)];
    const host = documentHost(texts, { hidden: { 8: [1, 2] } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:未调整/u);
    expect(host.textWrites).toEqual([]);
    expect(host.texts()).toEqual(texts);
  });

  it('does not touch blank lines on an unverified editor or without a signature line', async () => {
    const unverified = documentHost([...head, ...blanks(1), ...block], { native: false });
    const plain = await executeOneShotLayoutApply();
    expect(plain.ok && plain.summary).not.toContain('落款空行');
    expect(unverified.textWrites).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const dateOnly = documentHost([...head, ...blanks(1), '2026年10月3日\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('落款空行');
    expect(dateOnly.textWrites).toEqual([]);
  });

  it('stops with apply-failed when a write does not take effect', async () => {
    const host = documentHost([...head, ...blanks(2), ...block], { inert: true });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'signature-spacing@0:s' });
    expect(host.textWrites).toEqual(['\r某']);
  });

  it('removes the blank lines between the body and a closing phrase', async () => {
    // As on the test document: 特此函复 one blank line (holding a space) below the body.
    const host = documentHost([...head, '\r', ' \r', '特此函复！\r', ...blanks(2), ...block]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:已调整，结束语空行:已删除2行，/u);
    expect(host.texts()).toEqual([...head, '特此函复！\r', ...blanks(3), ...block]);
    expect(host.rightIndents()).toEqual([['某某有限公司', 4.25], ['某某集团办公室', 3.75], ['2026年10月3日', 4]]);
  });

  it('keeps blank lines above a closing phrase that has no body line above it', async () => {
    const texts = ['\r', '特此通知。\r', ...blanks(3), ...block];
    const host = documentHost(texts);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('结束语空行');
    expect(host.texts()).toEqual(texts);
  });

  it('does not write while track changes show deletions', async () => {
    const shown = documentHost([...head, '\r', '特此函复！\r', ...blanks(2), ...block], { track: true, finalView: false });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:未调整/u);
    expect(shown.textWrites).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const unknown = documentHost([...head, ...blanks(2), ...block], { track: undefined });
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(unknown.textWrites).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    // The final view hides deleted text, so the result can be checked by its visible text.
    const final = documentHost([...head, '\r', '特此函复！\r', ...blanks(2), ...block], { track: true, finalView: true });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(final.texts()).toEqual([...head, '特此函复！\r', ...blanks(3), ...block]);
  });
});

describe('apply: spaces at either end of the signature lines', () => {
  it('trims them so the signature is centered on the date', async () => {
    // As on the test document: trailing spaces after the unit name, the date padded on both sides.
    const host = documentHost([...head, ...blanks(3), '某某有限公司   \r', '　　2026年10月3日  \r', ' （联系人：张三） \r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:已符合，落款空格:已删除，/u);
    expect(host.texts()).toEqual([...head, ...blanks(3), '某某有限公司\r', '2026年10月3日\r', '（联系人：张三）\r']);
    // Bottom-up, trailing before leading, one span per write.
    expect(host.textWrites).toEqual(['', '', '', '', '']);
    expect(host.rightIndents()).toEqual([['某某有限公司', 4.25], ['2026年10月3日', 4]]);
  });

  it('leaves the leading spaces of a signature line to the paragraph cleanup', async () => {
    // Under track changes a deleted leading space stays as hidden revision text,
    // which the later leading-space cleanup would try to delete again; so this
    // step trims only line ends there, and dates (which that cleanup skips) fully.
    const host = documentHost([...head, ...blanks(3), ' 某某有限公司  \r', '2026年10月3日\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空行:已符合，落款空格:已删除，/u);
    const start = [...head, ...blanks(3)].join('').length;
    expect(host.spans).toEqual([[start + 7, start + 9, ''], [start, start + 1, '']]);
    expect(host.texts()).toEqual([...head, ...blanks(3), '某某有限公司\r', '2026年10月3日\r']);
  });

  it('trims a date line without a signature above it', async () => {
    const host = documentHost([...head, '2026年10月3日  \r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^落款空格:已删除，/u);
    expect(host.texts()).toEqual([...head, '2026年10月3日\r']);
  });

  it('writes nothing when the lines have no spaces at either end', async () => {
    const host = documentHost([...head, ...blanks(3), ...block]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('落款空格');
    expect(host.textWrites).toEqual([]);
  });

  it.each([
    ['hidden text splits the spaces', { hidden: { 7: [7, 8] as [number, number] } }, '某某有限公司 删 \r'],
    ['the line is in a content control', { controls: true }, '某某有限公司  \r'],
    ['track changes show deletions', { track: true, finalView: false }, '某某有限公司  \r'],
  ])('leaves the spaces alone when %s', async (_name, options, signature) => {
    const texts = [...head, ...blanks(3), signature, '2026年10月3日\r'];
    const host = documentHost(texts, options);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('落款空格:未删除');
    expect(host.textWrites).toEqual([]);
    expect(host.texts()).toEqual(texts);
  });

  it('stops with apply-failed when a deletion does not take effect', async () => {
    const host = documentHost([...head, ...blanks(3), '某某有限公司  \r', '2026年10月3日\r'], { inert: true });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'signature-whitespace@0:s' });
    expect(host.textWrites).toEqual(['']);
  });
});

describe('apply: full-width and half-width (2.1.67)', () => {
  const body = ['一、总体要求:提高认识,加强领导.\r', '(一)经费约１２０万元,增长12.5%,范围25~30万元.\r', '1．加强领导\r',
    '他说"同意"(暂定).\r', '网址http://a.b/c,d不改，Tom\'s 和 Jerry\'s 不改。\r', '金额1,234.56元，时间15:30。\r'];

  it('turns Chinese punctuation full-width and numbers half-width, one character per write', async () => {
    const host = documentHost([...head, ...body]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toMatch(/^全角半角:已改18处，/u);
    expect(host.texts().slice(head.length)).toEqual(['一、总体要求：提高认识，加强领导。\r',
      '（一）经费约120万元，增长12.5%，范围25～30万元。\r', '1.加强领导\r', '他说“同意”（暂定）。\r', body[4], body[5]]);
    expect(host.spans.filter(([start, end]) => end - start === 1)).toHaveLength(18);
    // Successful changes are not listed to the user (用户 2026-11-03 要求).
    expect(describeLayoutApplyResult(result as { applied: number; summary: string })).not.toContain('全角');
  });

  it('does nothing when every mark already conforms', async () => {
    const host = documentHost([...head, body[5]!]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('全角半角');
    expect(host.textWrites).toEqual([]);
  });

  it('leaves the text alone and asks for a manual fix while revision marks are shown', async () => {
    const host = documentHost([...head, body[0]!], { track: true, finalView: false });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('全角半角:已改0处/未改3处');
    expect(host.texts().at(-1)).toBe(body[0]);
    expect(describeLayoutApplyResult(result as { applied: number; summary: string }))
      .toContain('3 处标点或数字的全角/半角未能自动修改，请在「格式检查」的“全角半角”项中定位后手动修改。');
  });

  it('skips a paragraph holding a content control', async () => {
    const host = documentHost([...head, body[0]!], { controls: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('全角半角:已改0处/未改3处');
    expect(host.texts().at(-1)).toBe(body[0]);
  });

  it('locks the page when a write changes anything besides the planned character', async () => {
    let changed = false;
    const host = documentHost([...head, body[0]!], { afterWrite: () => {
      if (!changed) { changed = true; host.change(3, '现将有关事项通知如下\r'); }
    } });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'width@0:s' });
  });
});

describe('apply: heading bold through the native format command (2.1.67)', () => {
  it('keeps a leading page break and the original split position in typed headings', async () => {
    const lines = [...head, '\u000f一、总体要求\r', '\u000f　1.准备。接续正文。\r', '\u000f1.5万元。\r'];
    const host = documentHost(lines, { idleHost: true });
    host.setBold(4, true);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.texts()).toEqual(lines);
    expect(host.textWrites).toHaveLength(0);
    expect(host.bold(4)?.slice(1, 7)).toEqual(Array(6).fill(false));
    expect(host.bold(5)?.slice(2, 7)).toEqual(Array(5).fill(true));
    expect(host.bold(5)?.slice(7, 12)).toEqual(Array(5).fill(false));
    expect(host.bold(6)?.some(Boolean)).toBeFalsy();
  });

  it('removes bold from first- and second-level headings and bolds a third-level heading part', async () => {
    const host = documentHost([...head, '一、总体要求\r', '（一）有效化解风险。该车辆使用年限久远。\r', '1.加强领导。成立专班。\r']);
    host.setBold(4, true);
    host.setBold(5, true);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('标题加粗');
    expect(host.bold(4)?.slice(0, 6)).toEqual(Array(6).fill(false));
    // Heading part unbolded, body after the 。 left as it was.
    expect(host.bold(5)?.slice(0, 10)).toEqual(Array(10).fill(false));
    expect(host.bold(5)?.slice(10, 20)).toEqual(Array(10).fill(true));
    expect(host.bold(6)?.slice(0, 7)).toEqual(Array(7).fill(true));
    expect(host.bold(6)?.slice(7, 12)).toEqual(Array(5).fill(false));
  });

  it('sets bold on the visible heading text around hidden deleted text, leaving the hidden text alone', async () => {
    // 修订模式下标题部分夹有已删除的“删除”二字（最终状态视图隐藏）。
    const host = documentHost([...head, '（一）有效删除化解风险。该车辆使用年限久远。\r'], { hidden: { 4: [5, 7] } });
    host.setBold(4, true);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('标题加粗');
    const bold = host.bold(4)!;
    expect(bold.slice(0, 5)).toEqual(Array(5).fill(false));
    expect(bold.slice(5, 7)).toEqual([true, true]);
    expect(bold.slice(7, 12)).toEqual(Array(5).fill(false));
    expect(bold.slice(12, 22)).toEqual(Array(10).fill(true));
  });

  it('writes the run-in heading and body faces around hidden deleted text in the body part', async () => {
    // test 公文实测（2.1.67）：AI 改字后段内留下删除修订，同段标题此前无法分段写字体。
    const host = documentHost([...head, '（三）经营状况符合要求。依据规定删除办理。\r'], { hidden: { 4: [16, 18] } });
    const document = (globalThis as unknown as { WPSOpenApi: { Application: { ActiveDocument: {
      Range: (start: number, end: number) => { Start: number; Text: string; Font: Record<string, unknown> } } } } })
      .WPSOpenApi.Application.ActiveDocument;
    const original = document.Range;
    const made: ReturnType<typeof original>[] = [];
    document.Range = (start, end) => { const range = original(start, end); made.push(range); return range; };
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('标题分段');
    const base = head.join('').length;
    expect(made.filter(r => r.Start >= base && r.Font.NameFarEast !== undefined).map(r => [r.Text, r.Font.NameFarEast]))
      .toEqual([['（三）经营状况符合要求。', '楷体_GB2312'], ['依据规定', '仿宋_GB2312'], ['办理。', '仿宋_GB2312']]);
    expect(host.hiddenText()).toEqual(['删除']);
  });

  it('does not write a heading that already conforms', async () => {
    const host = documentHost([...head, '一、总体要求\r']);
    host.setBold(4, false);
    await executeOneShotLayoutApply();
    expect(host.bold(4)).toEqual(Array(7).fill(false));
  });

  it('locks the page when the command does not change the bold value', async () => {
    const host = documentHost([...head, '一、总体要求\r']);
    host.setBold(4, true);
    const app = (globalThis as { APP?: { view: { uilManager: { editHandler: { cmdExecutor: { exec: (c: unknown) => unknown } } } } } }).APP!;
    const original = app.view.uilManager.editHandler.cmdExecutor.exec;
    app.view.uilManager.editHandler.cmdExecutor.exec = vi.fn((command: unknown) =>
      (command as { param: { opType: number } }).param.opType === 0 ? true : original(command));
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
  });
});

describe('apply: attachment note (GB/T 9704-2012 7.3.5, 2.1.67)', () => {
  const items = ['附件：\r', '1.总经理办公会议纪要（深科技经营重纪〔2026〕20号）\r', '2.联审联签表\r'];

  it('joins the first attachment to 附件： and aligns numbers and wrapped lines with hanging indents', async () => {
    const host = documentHost([...head, ...items]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('附件说明');
    expect(host.texts().slice(head.length)).toEqual(['附件：1.总经理办公会议纪要（深科技经营重纪〔2026〕20号）\r', '2.联审联签表\r']);
    // 附件：at 2, name at 6 (2 + “附件：” 3 + “1.” 1); later numbers at 5, names at 6.
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1920, left_indent_chars: 0, first_line_indent_abs: -1280, first_line_indent_chars: 0 });
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1920, left_indent_chars: 0, first_line_indent_abs: -320, first_line_indent_chars: 0 });
  });

  it('indents an attachment note already on one line without changing its text', async () => {
    const host = documentHost([...head, '附件：1.总经理办公会议纪要\r', '10.联审联签表\r']);
    await executeOneShotLayoutApply();
    expect(host.texts().slice(head.length)).toEqual(['附件：1.总经理办公会议纪要\r', '10.联审联签表\r']);
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1920, first_line_indent_abs: -1280 });
    // “10.” is 1.5 characters wide: the name starts at 6.5.
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 2080, first_line_indent_abs: -480 });
  });

  // 2026-11-04 用户决定：附件之间的空行删除；最后一个附件之后与不接续的序号前的空行不动。
  it('removes blank lines between attachments, including one after 附件：, and keeps the gap after the list', async () => {
    const host = documentHost([...head, '附件：\r', ' \r', '1.总经理办公会议纪要\r', '\r', '2.联审联签表\r', '\r', '4.不接续\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('附件空行:已删2');
    expect(host.texts().slice(head.length)).toEqual(['附件：1.总经理办公会议纪要\r', '2.联审联签表\r', '\r', '4.不接续\r']);
  });

  it('leaves the blank lines and asks for a manual fix when a content control is present', async () => {
    const lines = [...head, '附件：1.总经理办公会议纪要\r', '\r', '2.联审联签表\r'];
    const host = documentHost(lines, { controls: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('附件空行:未删除');
    expect(host.texts().slice(head.length)).toEqual(lines.slice(head.length));
    expect(describeLayoutApplyResult(result as { applied: number; summary: string })).toContain('附件之间的空行未能自动删除，请手动删除。');
  });

  it('leaves 附件： on its own line and asks for a manual fix when a content control is present', async () => {
    const host = documentHost([...head, ...items], { controls: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('附件说明:未合并');
    expect(host.texts().slice(head.length)).toEqual(items);
    expect(describeLayoutApplyResult(result as { applied: number; summary: string }))
      .toContain('附件说明未能自动调整，请把第一个附件名称接在“附件：”后面。');
  });

  it('locks the page when joining changes anything else', async () => {
    let changed = false;
    const host = documentHost([...head, ...items], { afterWrite: () => {
      if (!changed) { changed = true; host.change(3, '现将有关事项通知如下\r'); }
    } });
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'attachment@0:s' });
  });
});

describe('apply: character spacing and scaling through the editor commands (2026-11-06)', () => {
  // 用户 2026-11-06 决定：本部署公开 Font.Spacing/Font.Scaling 赋值无效（S6 实测），
  // 已核对构建改用编辑器 formatOp 56（字距，磅）/55（缩放，%）。
  const body = '各单位要认真落实。\r';
  const characterCommands = (host: ReturnType<typeof documentHost>) =>
    host.commands.filter(c => c.param.opType === 55 || c.param.opType === 56).map(c => [c.param.opType, c.param.pos, c.param.len, c.param.value]);

  it('resets 1 pt spacing and 90% scaling of the visible characters and leaves the paragraph mark alone', async () => {
    const host = documentHost([...head, body]);
    host.setCharacter(head.length, 20, 90);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    const pos = head.join('').length, len = body.length - 1;
    expect(characterCommands(host)).toEqual([[56, pos, len, 0], [55, pos, len, 100]]);
    const after = host.character(head.length);
    expect(after.spacing?.slice(0, len).every(v => v === 0)).toBe(true);
    expect(after.scale?.slice(0, len).every(v => v === 100)).toBe(true);
    expect(after.spacing?.[len]).toBe(20);
    expect(result.summary).not.toContain('字距缩放');
  });

  it('writes around hidden deleted characters without touching them', async () => {
    const text = '各单位要删除认真落实。\r';
    const host = documentHost([...head, text], { hidden: { [head.length]: [4, 6] } });
    host.setCharacter(head.length, 20, 100);
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    const pos = head.join('').length;
    expect(characterCommands(host)).toEqual([[56, pos, 4, 0], [56, pos + 6, text.length - 7, 0]]);
    const after = host.character(head.length).spacing!;
    expect(after.slice(4, 6)).toEqual([20, 20]);
    expect(after.slice(0, 4).concat(after.slice(6, text.length - 1)).every(v => v === 0)).toBe(true);
  });

  it('locks the page when the editor accepts the command but the value does not change', async () => {
    const host = documentHost([...head, body], { inertCharacterCommands: true });
    host.setCharacter(head.length, 20, 90);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
  });

  it('refuses the whole apply in read-only mode before issuing commands', async () => {
    const host = documentHost([...head, body]);
    host.setCharacter(head.length, 20, 90);
    host.app().isReadOnly = () => true;
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'read-only' });
    expect(characterCommands(host)).toEqual([]);
  });

  it('reports the paragraph when restricted protection prevents native commands', async () => {
    const host = documentHost([...head, body]);
    host.setCharacter(head.length, 20, 90);
    host.app().restrictEditHandler.isRestrictProtectOn = true;
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(characterCommands(host)).toEqual([]);
    expect(result.summary).toContain('字距缩放:未完成1段');
    expect(describeLayoutApplyResult(result)).toContain('1 段的字距或缩放未能自动调整，请手动设置：字符间距标准（0 磅）、缩放 100%。');
  });
});

describe('apply: font colour through the editor command (2026-12-10)', () => {
  const body = '各单位要认真落实。\r';
  const colorCommands = (host: ReturnType<typeof documentHost>) =>
    host.commands.filter(c => c.param.opType === 9).map(c => [c.param.pos, c.param.len, c.param.value, c.param.isAuto]);

  it('sets non-black visible characters to #000000 via formatOp 9 and leaves the paragraph mark alone', async () => {
    const host = documentHost([...head, body]);
    host.setColor(head.length, '#333333');
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    const pos = head.join('').length, len = body.length - 1;
    expect(colorCommands(host)).toEqual([[pos, len, 0, false]]);
    const after = host.color(head.length)!;
    expect(after.slice(0, len).every(v => v === '#000000')).toBe(true);
    expect(after[len]).toBe('#333333');
    expect(result.summary).not.toContain('字体颜色');
  });

  it('does not send commands for already-black or automatic (null / sentinel) text', async () => {
    const host = documentHost([...head, '黑字。\r', '自动。\r', '自动值。\r']);
    host.setColor(head.length, '#000000');
    host.setColor(head.length + 1, null);
    host.setColor(head.length + 2, '#ffffffffff000000');
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(colorCommands(host)).toEqual([]);
  });

  it('writes only the non-black spans inside a mixed-colour paragraph', async () => {
    const text = '甲乙红红丙自动灰灰。\r';
    const host = documentHost([...head, text]);
    host.setColor(head.length, k => k >= 2 && k < 4 ? '#FF0000' : k >= 5 && k < 7 ? null : k >= 7 && k < 9 ? '#333333' : '#000000');
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    const pos = head.join('').length;
    expect(colorCommands(host)).toEqual([[pos + 2, 2, 0, false], [pos + 7, 2, 0, false]]);
    const after = host.color(head.length)!;
    expect(after.slice(2, 4)).toEqual(['#000000', '#000000']);
    expect(after.slice(5, 7)).toEqual([null, null]);
    expect(after.slice(7, 9)).toEqual(['#000000', '#000000']);
  });

  it('writes around hidden deleted characters without touching them', async () => {
    const text = '各单位要删除认真落实。\r';
    const host = documentHost([...head, text], { hidden: { [head.length]: [4, 6] } });
    host.setColor(head.length, '#333333');
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    const pos = head.join('').length;
    expect(colorCommands(host)).toEqual([[pos, 4, 0, false], [pos + 6, text.length - 7, 0, false]]);
    const after = host.color(head.length)!;
    expect(after.slice(4, 6)).toEqual(['#333333', '#333333']);
    expect(after.slice(0, 4).concat(after.slice(6, text.length - 1)).every(v => v === '#000000')).toBe(true);
  });

  it('locks the page when the editor accepts the colour command but the value does not change', async () => {
    const host = documentHost([...head, body], { inertCharacterCommands: true });
    host.setColor(head.length, '#333333');
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
  });

  it('refuses the whole apply in read-only mode before issuing commands', async () => {
    const host = documentHost([...head, body]);
    host.setColor(head.length, '#333333');
    host.app().isReadOnly = () => true;
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'read-only' });
    expect(colorCommands(host)).toEqual([]);
  });

  it('reports the paragraph when restricted protection prevents native commands', async () => {
    const host = documentHost([...head, body]);
    host.setColor(head.length, '#333333');
    host.app().restrictEditHandler.isRestrictProtectOn = true;
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(colorCommands(host)).toEqual([]);
    expect(result.summary).toContain('字体颜色:未完成1段');
    expect(describeLayoutApplyResult(result)).toContain('1 段的字体颜色未能自动改为黑色，请在「格式检查」的“字体颜色”项中定位后手动设为黑色。');
  });

  it('falls back to best-effort public Font.Color on unverified builds', async () => {
    const host = documentHost([...head, body], { native: false });
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(host.font(head.length).Color).toBe('#000000');
  });
});

describe('apply: native model catching up after a text change (2026-11-06)', () => {
  // 真机（S6，修订关闭）：删掉段首空格后，原生模型约 60 毫秒后才跟上公开范围的新位置；
  // 引擎同步的快速通道只等约 50 毫秒，随即核对编号判为“未知”，本段样式被跳过，
  // 还被报成“1 段自动编号无法确认层级”（全文并没有自动编号）。
  it('waits for the native model before judging the paragraph whose leading spaces were removed', async () => {
    const host = documentHost([...head, '  各单位要认真落实。\r', '请按时报送材料。\r'], { nativeLagMs: 120, idleHost: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(host.texts()[head.length]).toBe('各单位要认真落实。\r');
    expect(result.summary).not.toContain('未能确认');
    expect(describeLayoutApplyResult(result)).not.toContain('自动编号无法确认层级');
  });
});

describe('apply: attachment alignment follows the laid-out first line (2.1.67)', () => {
  // Measured on the real OA document: the colon of “附件：” squeezed to 17.5 px.
  const squeezed = [{ x: 42.67, widths: [21.33, 21.33] }, { x: 85.33, widths: [17.5] },
    { x: 102.83, widths: [10.67, 10.67] }, { x: 124.17, widths: [21.33, 21.33] }];

  it('aligns later numbers with the real “1.” and wrapped lines with the real first character of the name', async () => {
    const lines = [...head, '附件：1.总经理办公会议纪要\r', '2.联审联签表\r'];
    const leadPos = head.join('').length;
    const host = documentHost(lines, { layout: begin => begin === leadPos ? squeezed : undefined });
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    // x × 15 = twips: “1.” at 1542, the name at 1863, the first character at 640.
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -1223,
      left_indent_chars: 0, first_line_indent_chars: 0 });
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -321 });
  });

  // 2026-11-03 实测：附件之间夹空行时，空行后的“2.”仍按字数缩进，与“1.”差约 0.18 字；
  // 2026-11-04 用户决定删除附件之间的空行，删除后“2.”同样按实测位置对齐。
  it('removes a blank line between attachments and aligns the next number with the real “1.”', async () => {
    const lines = [...head, '附件：1.总经理办公会议纪要\r', '\r', '2.联审联签表\r'];
    const leadPos = head.join('').length;
    const host = documentHost(lines, { layout: begin => begin === leadPos ? squeezed : undefined });
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('附件空行:已删1');
    expect(host.texts().slice(head.length)).toEqual(['附件：1.总经理办公会议纪要\r', '2.联审联签表\r']);
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -321 });
  });

  it.each([1, 2])('aligns only the visible attachment after %i confirmed deleted blank lines', async n => {
    const lead = '附件：1.总经理办公会议纪要\r', item = '2.联审联签表\r';
    const lines = [...head, lead, '\r'.repeat(n) + item];
    const leadPos = head.join('').length;
    const host = documentHost(lines, { track: true, finalView: true,
      layout: begin => begin === leadPos ? squeezed : undefined, hidden: { [head.length + 1]: [0, n] } });
    vi.mocked(performance.getEntriesByType).mockReturnValue(OA_20261228.map(name => ({ name: 'https://example.invalid/' + name })) as PerformanceEntry[]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).not.toContain('附件对齐:未完成');
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -321 });
    const start = leadPos + lead.length + n;
    const writes = host.commands.filter(c => c.param.pos >= leadPos + lead.length &&
      c.param.opType === 101 && Math.round(Number(c.param.value) * 20) === 1863);
    expect(writes.map(c => c.param.rgs)).toEqual([[{ pos: start, len: item.length }]]);
    expect(host.texts()).toEqual(lines);
    expect(host.hiddenText()).toEqual(['\r'.repeat(n)]);
  });

  it.each(['原文\r', '\r原文', '\r\r\r\r'])('rejects a merged attachment with an unverified prefix %j', async prefix => {
    const lines = [...head, '附件：1.工作清单\r', prefix + '2.进度表\r'];
    const host = documentHost(lines, { track: true, finalView: true,
      layout: () => squeezed, hidden: { [head.length + 1]: [0, prefix.length] } });
    vi.mocked(performance.getEntriesByType).mockReturnValue(OA_20261228.map(name => ({ name: 'https://example.invalid/' + name })) as PerformanceEntry[]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('附件对齐:未完成1行');
    expect(host.texts()).toEqual(lines);
  });

  // 2026-11-06 真机（S6，修订开启）：删掉附件之间的空行后，被删的段落标记 `\r` 作为隐藏文字并入
  // 下一行（底层跨两个原生段落）。只跳过含隐藏 `\r` 的这一行并提示，本组其余各行照常对齐。
  it('skips only an attachment line holding a merged hidden paragraph mark and reports it', async () => {
    const lines = [...head, '附件：1.总经理办公会议纪要\r', '\r2.联审联签表\r', '3.工作台账\r'];
    const leadPos = head.join('').length;
    const host = documentHost(lines, { layout: begin => begin === leadPos ? squeezed : undefined,
      hidden: { [head.length + 1]: [0, 1] } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -1223 });
    expect(host.prop(head.length + 1)).not.toMatchObject({ left_indent_abs: 1863 });
    expect(host.prop(head.length + 2)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -321 });
    expect(result.summary).toContain('附件对齐:未完成1行');
    expect(describeLayoutApplyResult(result)).toContain('1 行附件说明含修订内容，未能自动对齐');
  });

  // 2026-12-17 真机（OA 公文 requestid=262515，修订开启）：第 69 段“2.党委会会议纪要”原稿段首有
  // 6 个半角空格，套用删掉段首空格后留下 6 字段内隐藏删除修订（底层仍为单一原生段落、无隐藏 `\r`），
  // 应带字符快照保护按第 68 段冒号压缩后的实测坐标（1485 / 1805 缇）自动对齐，不再跳过。
  it('aligns attachment lines that hold inline hidden deleted characters (such as removed leading spaces)', async () => {
    const realSqueezed = [
      { x: 640 / 15, widths: [320 / 15, 320 / 15] },
      { x: 1280 / 15, widths: [205 / 15] },
      { x: 1485 / 15, widths: [160 / 15, 160 / 15] },
      { x: 1805 / 15, widths: [320 / 15, 320 / 15] },
    ];
    const lines = [
      ...head,
      '附件：1.深圳湾科技发展有限公司所属三级及以下企业薪酬管理分类表\r',
      '      2.党委会会议纪要\r',
      '3.总办会会议纪要\r',
    ];
    const leadPos = head.join('').length;
    const host = documentHost(lines, {
      layout: begin => begin === leadPos ? realSqueezed : undefined,
      hidden: { [head.length + 1]: [0, 6] },
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(host.texts()[head.length + 1]).toBe('      2.党委会会议纪要\r');
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1805, first_line_indent_abs: -1165 });
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1805, first_line_indent_abs: -320 });
    expect(host.prop(head.length + 2)).toMatchObject({ left_indent_abs: 1805, first_line_indent_abs: -320 });
    expect(result.summary).not.toContain('附件对齐:未完成');
    expect(describeLayoutApplyResult(result)).not.toContain('未能自动对齐');
  });

  it('maps visible offsets when the lead “附件：1.×××” line itself contains inline hidden deletions', async () => {
    // Raw lead has 2 hidden deleted leading spaces (0-width glyph slots at x = 42.67 px).
    const leadWithHiddenSpaces = [
      { x: 42.67, widths: [0, 0, 21.33, 21.33] },
      { x: 85.33, widths: [17.5] },
      { x: 102.83, widths: [10.67, 10.67] },
      { x: 124.17, widths: [21.33, 21.33] },
    ];
    const lines = [...head, '  附件：1.总经理办公会议纪要\r', '旧2.联审联签表\r'];
    const leadPos = head.join('').length;
    const host = documentHost(lines, {
      layout: begin => begin === leadPos ? leadWithHiddenSpaces : undefined,
      hidden: { [head.length]: [0, 2], [head.length + 1]: [0, 1] },
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -1223 });
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1863, first_line_indent_abs: -321 });
    expect(result.summary).not.toContain('附件对齐:未完成');
  });

  it('fails closed in attachment stage if indent command mutates hidden character runs', async () => {
    const lines = [...head, '附件：1.总经理办公会议纪要\r', '  2.联审联签表\r'];
    const leadPos = head.join('').length;
    const host = documentHost(lines, {
      layout: begin => begin === leadPos ? squeezed : undefined,
      hidden: { [head.length + 1]: [0, 2] },
    });
    const app = host.app() as unknown as {
      view: { uilManager: { editHandler: { cmdExecutor: { exec: (cmd: Command) => boolean } } } };
    };
    const origExec = app.view.uilManager.editHandler.cmdExecutor.exec;
    app.view.uilManager.editHandler.cmdExecutor.exec = vi.fn((cmd: Command) => {
      const ok = origExec(cmd);
      // Corrupt character format only during the final measured-alignment pass (1863 twips = 93.15 pt).
      if (cmd.param.opType === 101 && Math.round(Number(cmd.param.value) * 20) === 1863 && cmd.param.pos > leadPos) {
        host.setBold(head.length + 1, true);
      }
      return ok;
    });
    const result = await executeOneShotLayoutApply();
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'attachment@0:s' });
  });

  it('keeps the counted indents when the layout cannot be read', async () => {
    const host = documentHost([...head, '附件：1.总经理办公会议纪要\r', '2.联审联签表\r']);
    await executeOneShotLayoutApply();
    expect(host.prop(head.length)).toMatchObject({ left_indent_abs: 1920, first_line_indent_abs: -1280 });
    expect(host.prop(head.length + 1)).toMatchObject({ left_indent_abs: 1920, first_line_indent_abs: -320 });
  });

  it('removes multiple blank lines between attachments when the last attachment ends the document', async () => {
    const host = documentHost([...head, '附件：1.方案\r', '\r', '\r', '2.台账\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(result.summary).toContain('附件空行:已删2');
    expect(host.texts().slice(head.length)).toEqual(['附件：1.方案\r', '2.台账\r']);
  });

  it('does not treat decimal-leading paragraphs after an attachment list as attachment items', async () => {
    const host = documentHost([...head, '附件：1.方案\r', '1.5亿元资金用于基础设施建设。\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.prop(head.length + 1)).not.toMatchObject({ left_indent_abs: 1920 });
  });

  it('keeps both sides of brackets around a URL consistent during width fixes', async () => {
    const host = documentHost([...head, '详见(https://example.com)通知。\r']);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.texts()[head.length]).toBe('详见（https://example.com）通知。\r');
  });
});


describe('apply: line spacing of automatically numbered headings (2.1.67)', () => {
  // 2026-11-04 test 公文实测：首次套用改了编号段缩进后，编辑器按编号重排把这些段的
  // 行距清回未设置；第二次套用才补上。排版稳定后按原生属性补写。
  function numbered(label: string) {
    const lines = [...head, '车辆配置情况\r', '车辆使用情况。车辆使用频次较高。\r'];
    const host = documentHost(lines, { props: { [head.length]: { list_id: 7, list_level: 0, line_spacing: null },
      [head.length + 1]: { list_id: 7, list_level: 0, line_spacing: null } } });
    const offsets = (index: number) => { const pos = lines.slice(0, index).join('').length; return { pos, end: pos + lines[index]!.length }; };
    const app = (globalThis as unknown as { APP: { data: { doc: unknown; autonum?: unknown } } }).APP;
    const logic = (app.data.doc as { getDataLogic: () => unknown }).getDataLogic();
    app.data.autonum = { doc: app.data.doc, dataLogic: logic,
      getAutoNumNodeByPos: (pos: number) => [head.length, head.length + 1].map(offsets).find(o => o.pos === pos)
        && { ...[head.length, head.length + 1].map(offsets).find(o => o.pos === pos)!, level: 0, rawListId: 7, isVirtual: false },
      formatAutoNumNode: () => label };
    return host;
  }

  it('sets fixed 28 pt on numbered headings whose line spacing was cleared', async () => {
    const host = numbered('1.');
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    for (const offset of [0, 1]) expect(host.prop(head.length + offset).line_spacing).toEqual({ rule: 'exact', value: 560 });
  });

  it('leaves numbering it cannot read as a heading alone', async () => {
    const host = numbered('★');
    expect((await executeOneShotLayoutApply()).ok).toBe(true);
    expect(host.prop(head.length).line_spacing).toBeNull();
  });
});

describe('apply: signature spacing protects automatically numbered blanks (W05)', () => {
  it('skips deleting a numbered blank between signature and date and preserves paragraph count', async () => {
    const lines = [
      '关于做好有关工作的通知\r',
      '\r',
      '各有关单位：\r',
      '正文内容第一段。\r',
      '正文内容第二段。\r',
      '\r',
      '\r',
      '\r',
      '某某有限公司\r',
      '\r', // index 9: numbered blank between signature and date (W05 repro)
      '2026年12月14日\r',
    ];
    const host = documentHost(lines, { props: { 9: { list_id: 7, list_level: 0 } } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(result.summary).toContain('落款空行:未调整');
    expect(host.texts()).toHaveLength(lines.length);
    expect(host.textWrites).toHaveLength(0);
  });

  it.each([
    ['body-signature gap', 7],
    ['closing gap', 4],
    ['date-contact gap', 10],
  ] as const)('skips signature spacing when a numbered blank sits in %s', async (_name, numberedIndex) => {
    const lines = [
      '关于做好有关工作的通知\r',
      '\r',
      '各有关单位：\r',
      '正文内容。\r',
      '\r',
      '\r',
      '特此函复。\r',
      '\r',
      '某某有限公司\r',
      '2026年12月14日\r',
      '\r',
      '（联系人：张三，电话：12345678）\r',
    ];
    const host = documentHost(lines, { props: { [numberedIndex]: { list_id: 3, list_level: 0 } } });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('apply failed');
    expect(result.summary).toContain('落款空行:未调整');
    expect(host.texts()).toHaveLength(lines.length);
    expect(host.textWrites).toHaveLength(0);
  });

  it.each(['missing', 'hasAutoNum', 'list_id', 'invalid'])('W05: leaves blank paragraphs with %s numbering evidence intact', async mode => {
    const lines = [...head, '\r', '\r', '\r', '某某有限公司\r', '\r', '2026年12月14日\r'];
    const host = documentHost(lines, { idleHost: true });
    const prop = host.prop(8);
    if (mode === 'missing') delete prop.list_id;
    else if (mode === 'invalid') prop.hasAutoNum = true;
    else Object.defineProperty(prop, mode, { get() { throw new Error('unavailable'); } });
    const result = await executeOneShotLayoutApply();
    expect(host.textWrites).toEqual([]);
    expect(result.ok && result.summary).toContain('落款空行:未调整');
  });

  it('skips when hasAutoNum is unreadable or numbering appears during async range preparation', async () => {
    const lines = [
      '关于做好有关工作的通知\r',
      '正文内容。\r',
      '\r',
      '\r',
      '\r',
      '某某有限公司\r',
      '\r',
      '2026年12月14日\r',
    ];
    // Case 1: hasAutoNum throws -> cannot reliably determine numbering -> skip.
    const unreadable = documentHost(lines, {
      props: { 6: { list_id: -1, hasAutoNum: () => { throw new Error('unreadable'); } } },
    });
    const res1 = await executeOneShotLayoutApply();
    expect(res1.ok && res1.summary).toContain('落款空行:未调整');
    expect(unreadable.textWrites).toHaveLength(0);

    // Case 2: numbering flips during async buildDocumentRange -> post-async recheck aborts before write.
    const host: ReturnType<typeof documentHost> = documentHost(lines, {
      beforeRange: () => { host.prop(6).list_id = 9; },
    });
    const res2 = await executeOneShotLayoutApply();
    expect(res2.ok && res2.summary).toContain('落款空行:未调整');
    expect(host.texts()).toHaveLength(lines.length);
    expect(host.textWrites).toHaveLength(0);
  });

  it('still deletes an ordinary blank with hidden deleted text, while skipping a numbered blank with hidden text', async () => {
    const base = [
      '关于做好有关工作的通知\r',
      '正文内容。\r',
      '\r',
      '\r',
      '\r',
      '某某有限公司\r',
      '旧字\r',
      '2026年12月14日\r',
    ];
    const plain = documentHost(base, { hidden: { 6: [0, 2] } });
    const resPlain = await executeOneShotLayoutApply();
    expect(resPlain.ok && resPlain.summary).toContain('落款空行:已调整');
    expect(plain.texts()).toHaveLength(7);

    const numberedBlank = documentHost(base, { hidden: { 6: [0, 2] }, props: { 6: { list_id: 5, list_level: 0 } } });
    const resNumbered = await executeOneShotLayoutApply();
    expect(resNumbered.ok && resNumbered.summary).toContain('落款空行:未调整');
    expect(numberedBlank.texts()).toHaveLength(8);
    expect(numberedBlank.textWrites).toHaveLength(0);
  });
});

describe('F02 on-demand coordinate mapping and full-document verification in fixWidths', () => {
  it.each([[12, 1], [120, 3]])('F02: retains one full post-write check per edited line across %i paragraphs (stride %i)', async (size, stride) => {
    const host = documentHost([...head, ...Array.from({ length: size }, (_, i) =>
      i % stride === 0 ? '正文,后文。\r' : '无需调整。\r')], { idleHost: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.textWrites).toHaveLength(size / stride);
    expect(host.fullReads()).toBeGreaterThanOrEqual(size / stride);
    expect(host.fullReads()).toBeLessThanOrEqual(size / stride + 8);
  });

  it('F02: rechecks content controls that appear during range construction', async () => {
    const options = { idleHost: true, controls: false, beforeRange: () => { options.controls = true; } };
    const host = documentHost([...head, '文,需调整。\r'], options);
    await executeOneShotLayoutApply();
    expect(options.controls).toBe(true);
    expect(host.textWrites).toEqual([]);
  });

  it('detects concurrent edits on a non-target paragraph during fixWidths and fails closed with apply-failed', async () => {
    let edited = false;
    const host = documentHost(
      [
        '关于开展重点工作的通知\r',
        '\r',
        '各有关单位：\r',
        '第一段正常内容。\r',
        '第二段,需要修正逗号。\r',
        '第三段,也需要修正逗号。\r',
      ],
      {
        afterWrite: () => {
          if (edited) return;
          edited = true;
          // Mutate a non-target paragraph concurrently after the first write.
          const firstBody = host.visible()[3];
          void firstBody;
          // Access underlying text via Range write on non-target paragraph 3.
          const appApi = (globalThis as { WPSOpenApi?: { Application?: { ActiveDocument?: { Range?: (s: number, e: number) => { Text: string } } } } }).WPSOpenApi;
          const doc = appApi?.Application?.ActiveDocument;
          // Mutate the first character of paragraph 3 ("第" -> "甲").
          const prefixLen = '关于开展重点工作的通知\r\r各有关单位：\r'.length;
          const targetRange = doc?.Range?.(prefixLen, prefixLen + 1);
          if (targetRange) targetRange.Text = '甲';
        },
      },
    );
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('apply-failed');
    }
  });

  it('detects editor reload during fixWidths and stops without writing further', async () => {
    let reloaded = false;
    const host = documentHost(
      [
        '关于开展重点工作的通知\r',
        '\r',
        '各有关单位：\r',
        '第一段,需要修正逗号。\r',
        '第二段,也需要修正逗号。\r',
      ],
      {
        afterWrite: () => {
          if (reloaded) return;
          reloaded = true;
          // Simulate editor replacing its document instance mid-apply.
          const app = (globalThis as { APP?: { data?: { doc?: unknown } } }).APP;
          if (app?.data) app.data.doc = {};
        },
      },
    );
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('apply-failed');
    }
    expect(host.textWrites).toHaveLength(1);
  });

  it('maps segmented native coordinates accurately around hidden revisions in target and non-target paragraphs', async () => {
    const host = documentHost(
      [
        '关于开展重点工作的通知\r',
        '\r',
        '各有关单位：\r',
        '旧第一段正常内容。\r',
        '删第二段,修正前句;修正后句!\r',
      ],
      {
        track: true,
        finalView: true,
        hidden: {
          3: [0, 1], // hidden revision in non-target paragraph
          4: [0, 1], // hidden revision before punctuation fixes in target paragraph
        },
      },
    );
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    // Target paragraph fixes all 3 punctuation marks while preserving hidden leading char "删".
    expect(host.texts()[4]).toBe('删第二段，修正前句；修正后句！\r');
    expect(host.visible()[4]).toBe('第二段，修正前句；修正后句！\r');
    // Non-target paragraph stays untouched including its hidden revision.
    expect(host.texts()[3]).toBe('旧第一段正常内容。\r');
  });

  it('F02: rechecks the target after waiting for revision state', async () => {
    let changed = false;
    const host: ReturnType<typeof documentHost> = documentHost([...head, '文,需调整。\r'], {
      idleHost: true,
      beforeRange: () => {
        const doc = (globalThis as unknown as { WPSOpenApi: { Application: { ActiveDocument: object } } }).WPSOpenApi.Application.ActiveDocument;
        Object.defineProperty(doc, 'TrackRevisions', { configurable: true, get: async () => {
          if (!changed) {
            changed = true;
            host.change(head.length, '文A需调整。\r');
          }
          return false;
        } });
      },
    });
    await executeOneShotLayoutApply();
    expect(changed).toBe(true);
    expect(host.textWrites).toEqual([]);
    expect(host.texts().at(-1)).toBe('文A需调整。\r');
  });

  it('verifies partial completion inside one paragraph against only the applied fixes', async () => {
    let rangeCalls = 0;
    const host = documentHost(
      [
        '关于开展重点工作的通知\r',
        '\r',
        '各有关单位：\r',
        '第一段,前句;后句!\r',
      ],
      {
        beforeRange: () => {
          rangeCalls += 1;
          // After the first (rightmost) fix "!" succeeds, switch TrackRevisions
          // to non-boolean so trackedViewOk() refuses fix #2 (";") before assign,
          // while editable() remains true for post-write verification of fix #1.
          if (rangeCalls === 2) {
            const doc = (globalThis as { WPSOpenApi?: { Application?: { ActiveDocument?: Record<string, unknown> } } }).WPSOpenApi?.Application?.ActiveDocument;
            if (doc) doc.TrackRevisions = undefined;
          }
        },
      },
    );
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.textWrites).toEqual(['！']);
    expect(host.texts()[3]).toBe('第一段,前句;后句！\r');
  });

  it('detects lagged native reads during fixWidths and fails closed with apply-failed', async () => {
    const host = documentHost(
      [
        '关于开展重点工作的通知\r',
        '\r',
        '各有关单位：\r',
        '第一段,需要修正逗号。\r',
      ],
      {
        nativeLagMs: 5_000,
      },
    );
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errorCode).toBe('apply-failed');
    expect(host.textWrites).toEqual(['，']);
  });
});

describe('2026-12-26 audit regressions: addresses, controls, attachments, recipient blank', () => {
  it.each([
    '请发至用户@示例.中国。',
    '详见政务.服务.cn/公告?year=2026。',
    '详见示例.中国?年份=２０２６。',
    '详见https://示例.中国/第一章，第二（修订）节?lang=zh。',
    '请发至office@示例.中国。',
    '详见gov.example.cn/公告?year=2026。',
    '详见https://示例.中国/第一章，第二节?lang=zh。',
  ])('keeps address characters intact during full layout apply: %s', async (line) => {
    const host = documentHost([...head, `${line}\r`], { idleHost: true });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.textWrites).toHaveLength(0);
    expect(host.texts().at(-1)?.trim()).toBe(line);
  });

  it('does not delete attachment blanks when content controls appear during Range lookup', async () => {
    const options = { idleHost: true, controls: false, beforeRange: () => { options.controls = true; } };
    const host = documentHost([...head, '附件：1.附件名\r', '\r', '2.其他名\r'], options);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.textWrites).toHaveLength(0);
    expect(host.texts()).toHaveLength(head.length + 3);
  });

  it('does not merge an auto-numbered or unreadable attachment paragraph after 附件：', async () => {
    const autoHost = documentHost([...head, '附件：\r', '1.附件名\r', '2.其他名\r'], {
      idleHost: true,
      props: { [head.length + 1]: { list_id: 7, hasAutoNum: () => true, list_level: 0 } },
    });
    const autoResult = await executeOneShotLayoutApply();
    expect(autoResult.ok).toBe(true);
    expect(autoHost.textWrites).toHaveLength(0);
    expect(autoHost.texts()).toHaveLength(head.length + 3);
    if (autoResult.ok) expect(autoResult.summary).toContain('附件说明:未合并');

    vi.unstubAllGlobals();
    const unknownOptions = { idleHost: true, props: { [head.length + 1]: { list_id: undefined, hasAutoNum: undefined } } };
    const unknownHost = documentHost([...head, '附件：\r', '1.附件名\r', '2.其他名\r'], unknownOptions);
    const unknownResult = await executeOneShotLayoutApply();
    expect(unknownResult.ok).toBe(true);
    expect(unknownHost.textWrites).toHaveLength(0);
    expect(unknownHost.texts()).toHaveLength(head.length + 3);
  });

  it('does not merge if auto-numbering appears on the attachment line during Range lookup', async () => {
    const host = documentHost([...head, '附件：\r', '1.附件名\r', '2.其他名\r'], {
      idleHost: true,
      beforeRange: () => {
        Object.assign(host.prop(head.length + 1), { list_id: 7, hasAutoNum: () => true, list_level: 0 });
      },
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.textWrites).toHaveLength(0);
    expect(host.texts()).toHaveLength(head.length + 3);
  });

  it('does not insert a blank into a recipient covered by a content control', async () => {
    const host = documentHost([head[0]!, '各部门：\r', '正文内容。\r'], { idleHost: true, controls: true });
    await executeOneShotLayoutApply();
    expect(host.textWrites).toHaveLength(0);
  });

  it.each(['before', 'after'])('checks the recipient while reading neighbors %s inserting a blank', async (phase) => {
    const host = documentHost([head[0]!, '各部门：\r', '正文内容。\r'], { idleHost: true });
    const { Content } = (globalThis as unknown as { WPSOpenApi: { Application: { ActiveDocument: {
      Content: { Paragraphs: { Item: (index: number) => unknown } };
    } } } }).WPSOpenApi.Application.ActiveDocument;
    const getItem = Content.Paragraphs.Item;
    let changed = false;
    Content.Paragraphs.Item = (index) => {
      const recipient = phase === 'before' ? 1 : 2;
      if (index === recipient + 2 && !changed && (phase === 'before' || host.textWrites.length > 0)) {
        changed = true;
        host.change(recipient, '各单位：\r');
      }
      return getItem(index);
    };
    const result = await executeOneShotLayoutApply();
    expect(changed).toBe(true);
    if (phase === 'before') {
      expect(host.textWrites).toHaveLength(0);
      expect(result).toMatchObject({ summary: expect.stringContaining('抬头空行:未调整') });
    } else {
      expect(result).toMatchObject({ ok: false, errorCode: 'apply-failed', stage: expect.stringContaining('recipient-blank') });
      expect(host.font(2)).toEqual({});
    }
  });

  it('fails closed when recipient blank insertion is inert or recipient text changes', async () => {
    const inertHost = documentHost([head[0]!, '各部门：\r', '正文内容。\r'], { idleHost: true, inert: true });
    const inertResult = await executeOneShotLayoutApply();
    expect(inertResult).toEqual({ ok: false, errorCode: 'apply-failed', stage: expect.stringContaining('recipient-blank') });
    expect(inertHost.texts()).toHaveLength(3);

    vi.unstubAllGlobals();
    const changedHost = documentHost([head[0]!, '各部门：\r', '正文内容。\r'], {
      idleHost: true,
      afterWrite: () => changedHost.change(2, '另一个部门：\r'),
    });
    const changedResult = await executeOneShotLayoutApply();
    expect(changedResult).toEqual({ ok: false, errorCode: 'apply-failed', stage: expect.stringContaining('recipient-blank') });
    expect(changedHost.font(2)).toEqual({});
  });

  it('A-02/A-07: blocks leading-space writes and all formatOp commands on non-final views or content controls', async () => {
    const nonFinal = documentHost([head[0]!, '　正文内容。\r'], { idleHost: true, track: true, finalView: false });
    await executeOneShotLayoutApply();
    expect(nonFinal.textWrites).toHaveLength(0);

    vi.unstubAllGlobals();
    const hiddenLead = documentHost([head[0]!, '旧　正文内容。\r'], {
      idleHost: true,
      track: true,
      finalView: true,
      hidden: { 1: [0, 1] },
    });
    await executeOneShotLayoutApply();
    expect(hiddenLead.texts()[1]).toBe('旧正文内容。\r');

    vi.unstubAllGlobals();
    const controlled = documentHost([head[0]!, '　正文内容。\r', '一、第一部分\r'], {
      idleHost: true,
      controls: true,
      props: { 2: { bold: true, font_color: '#333333', spacing: 20, character_scale: 90 } },
    });
    await executeOneShotLayoutApply();
    expect(controlled.textWrites).toHaveLength(0);
    expect(controlled.commands.filter(c => [0, 9, 55, 56, 101, 102, 13].includes(c.param.opType))).toHaveLength(0);
  });

  it('A-02: does not fall back to public text writes on a known build when the native document is missing', async () => {
    const host = documentHost([head[0]!, '各部门：\r', '  正文。\r'], { idleHost: true });
    vi.stubGlobal('APP', undefined);
    await executeOneShotLayoutApply();
    expect(host.spans).toEqual([]);
    expect(host.textWrites).toEqual([]);
  });

  it('A-02: inserts a blank using only the visible recipient anchor, preserving the hidden prefix', async () => {
    const host = documentHost([head[0]!, '旧各部门：\r', '正文。\r'], {
      track: true, finalView: true, hidden: { 1: [0, 1] }, idleHost: true,
    });
    const result = await executeOneShotLayoutApply();
    expect(host.hiddenText()).toEqual(['旧']);
    expect(host.spans).toEqual([[head[0]!.length + 1, head[0]!.length + 2, '\r各']]);
    expect(host.visible()).toEqual([head[0], '\r', '各部门：\r', '正文。\r']);
    expect(result.ok).toBe(true);
  });

  it('A-02: refuses a space deletion if the revision view changes during the final range lookup', async () => {
    const options = { track: true, finalView: true, hidden: { 1: [0, 1] as [number, number] },
      idleHost: true, beforeRange: (start: number, end: number) => { if (start === head[0]!.length + 1 && end === start + 2) options.finalView = false; } };
    const host = documentHost([head[0]!, '删  正文。\r'], options);
    await executeOneShotLayoutApply();
    expect(options.finalView).toBe(false);
    expect(host.spans).toEqual([]);
  });

  it('A-07: skips genuine color, scale, spacing, bold and attachment changes in controlled ranges', async () => {
    const host = documentHost([...head, '（一）工作要求。正文。\r', '附件：1.工作方案\r', '2.联审表\r'], {
      idleHost: true, controls: true, layout: () => [{ x: 42.67, widths: [21, 21, 18, 11, 11, 21, 21] }],
    });
    host.setColor(3, '#333333');
    host.setCharacter(3, 5, 95);
    host.setBold(4, true);
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(true);
    expect(host.commands.filter(c => [0, 9, 55, 56, 101, 102, 13].includes(c.param.opType))).toEqual([]);
  });

  it('A-12: waits for native lag before deciding color/spacing/bold after a leading-space write', async () => {
    const host = documentHost([head[0]!, '　正文内容。\r'], {
      idleHost: true,
      nativeLagMs: 120,
      props: {},
    });
    // Mark visible body chars as non-black on paragraph 2.
    host.setColor(1, '#333333');
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true });
    expect(host.commands.some(c => c.param.opType === 9)).toBe(true);
  });

  it('A-13: skips closing gap >= 4 blanks and treats NBSP-only paragraph as barrier', async () => {
    const host = documentHost([head[0]!, '正文内容。\r', '\r', '\r', '\r', '\r', '特此通知。\r', '\r', '\r', '\r', '甲单位\r', '2026年12月1日\r'], {
      idleHost: true,
    });
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, summary: expect.stringContaining('落款空行:未调整') });
    expect(host.textWrites).toHaveLength(0);

    vi.unstubAllGlobals();
    const nbspHost = documentHost([head[0]!, '\u00a0\r', '正文内容。\r'], { idleHost: true });
    await executeOneShotLayoutApply();
    expect(nbspHost.textWrites).toHaveLength(0);
  });
});

describe('inline object protection', () => {
  it('protects hidden floating anchors even on blank lines and in attachment post-processing', async () => {
    const lines = [...head, '  图前\u0001图后,\r', '\u0001\r', '附件：1.清单\r', '2.复核\u0001记录\r', '普通段落。\r'];
    const host = documentHost(lines, { idleHost: true, layout: () => [{ x: 40, widths: [20, 20, 20, 10, 10, 20] }],
      hidden: { 4: [4, 5], 5: [0, 1], 7: [4, 5] } });
    vi.mocked(performance.getEntriesByType).mockReturnValue(OA_20261228.map(name => ({ name: 'https://example.invalid/' + name })) as PerformanceEntry[]);
    const result = await executeOneShotLayoutApply();
    expect(result.ok && result.summary).toContain('图文跳过:3段');
    expect(host.texts()).toEqual(lines);
    for (const i of [4, 5, 7]) {
      const start = lines.slice(0, i).join('').length;
      const end = start + lines[i]!.length;
      expect(host.commands.filter(({ param: p }) => p.pos < end && p.pos + p.len > start)).toEqual([]);
      expect(host.font(i)).toEqual({});
    }
  });

  it.each(['\u0001', '\ufffc'])('keeps the entire image paragraph out of text, grouping and format passes (%j)', async mark => {
    const protectedLines = [mark + '\r', '  图前,' + mark + '图后！\r', '附件：1.示意图' + mark + '\r'];
    const lines = [...head, ...protectedLines, '图后正常正文。\r'];
    const host = documentHost(lines, { idleHost: true });
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, applied: 4 });
    expect(result.ok && result.summary).toContain('图文跳过:3段');
    expect(host.texts()).toEqual(lines);
    const start = head.join('').length, end = start + protectedLines.join('').length;
    expect(host.commands.filter(({ param: p }) => p.pos < end && p.pos + p.len > start)).toEqual([]);
    for (let i = 4; i <= 6; i++) expect(host.font(i)).toEqual({});
    expect(host.font(7).Size).toBe(16);
  });
});

it('leaves a native formula and neighbouring embedded objects untouched, including hidden markers', async () => {
  const lines = [...head, '  算式\u001a22+17+27\u001b72\u001b,\r', '分式\u001b分母\r', '\u0001汇总表\r', '\u0001复核单\r', '实际正文。\r'];
  const host = documentHost(lines, { idleHost: true, hidden: { 4: [4, 5], 5: [2, 3] } });
  vi.mocked(performance.getEntriesByType).mockReturnValue(OA_20261228.map(name => ({ name: 'https://example.invalid/' + name })) as PerformanceEntry[]);
  const result = await executeOneShotLayoutApply();
  expect(result.ok && result.summary).toContain('图文跳过:4段');
  const start = head.join('').length, end = lines.slice(0, 8).join('').length;
  expect(host.commands.filter(({ param: p }) => p.pos < end && p.pos + p.len > start)).toEqual([]);
  for (let i = 4; i < 8; i++) expect(host.font(i)).toEqual({});
  expect(host.font(8).Size).toBe(16);
  expect(host.texts()).toEqual(lines);
});
