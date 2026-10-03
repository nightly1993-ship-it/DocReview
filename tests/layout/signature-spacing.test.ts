import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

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
  font: Record<string, unknown>;
  format: Record<string, unknown>;
}
interface Command {
  name: string;
  param: { pos: number; len: number; opType: number; value: number | boolean; unit?: number; rule?: number; rgs: { pos: number; len: number }[] };
}

/** A document whose Range.Text writes really insert and remove paragraphs. */
function documentHost(texts: string[], options: { native?: boolean; inert?: boolean; hidden?: Record<number, [number, number]> } = {}) {
  const native = options.native ?? true;
  const make = (text: string): Paragraph => ({ text, font: {}, format: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() },
    prop: { para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0, para_lineunit_margin_after: 0,
      para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
      line_spacing: { rule: 'exact', value: 560 }, right_indent_chars: 0, right_indent_abs: 0 } });
  let paragraphs = texts.map(make);
  for (const [index, span] of Object.entries(options.hidden ?? {})) paragraphs[Number(index)]!.hidden = span;
  const textWrites: string[] = [];
  const raw = () => paragraphs.map(p => p.text).join('');
  const rows = () => {
    let pos = 0;
    return paragraphs.map(p => { const row = { p, pos, len: p.text.length }; pos += p.text.length; return row; });
  };
  const splice = (start: number, end: number, value: string): void => {
    textWrites.push(value);
    if (options.inert) return;
    const all = rows();
    const head = all.filter(r => r.pos + r.len <= start).map(r => r.p);
    const tail = all.filter(r => r.pos >= end && !(start === end && r.pos === start)).map(r => r.p);
    const owners = all.filter(r => !head.includes(r.p) && !tail.includes(r.p));
    const next = raw().slice(0, start) + value + raw().slice(end);
    const headLength = head.reduce((n, p) => n + p.text.length, 0);
    const tailLength = tail.reduce((n, p) => n + p.text.length, 0);
    const middle = next.slice(headLength, next.length - tailLength);
    const pieces = middle.match(/[^\r]*\r/gu) ?? [];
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
    const rebuilt = pieces.map((text, i) => i === pieces.length - 1 && keep
      ? Object.assign(keep, { text, hidden: undefined }) : make(text));
    paragraphs = [...head, ...rebuilt, ...tail];
  };
  // The host's projection: hidden revision characters are not part of Range.Text.
  const project = (start: number, end: number): string => rows().map(r => {
    let out = '';
    for (let i = Math.max(start, r.pos); i < Math.min(end, r.pos + r.len); i += 1) {
      const rel = i - r.pos;
      if (r.p.hidden !== undefined && rel >= r.p.hidden[0] && rel < r.p.hidden[1]) continue;
      out += r.p.text[rel];
    }
    return out;
  }).join('');
  const papx = () => rows().map(r => ({ good: true, pos: r.pos, len: r.len, prop: r.p.prop }));
  const chpx = () => rows().flatMap(r => {
    const span = r.p.hidden;
    if (span === undefined) return [{ good: true, pos: r.pos, len: r.len, prop: {} }];
    return [
      ...(span[0] > 0 ? [{ good: true, pos: r.pos, len: span[0], prop: {} }] : []),
      { good: true, pos: r.pos + span[0], len: span[1] - span[0], prop: { hidden: true } },
      ...(span[1] < r.len ? [{ good: true, pos: r.pos + span[1], len: r.len - span[1], prop: {} }] : []),
    ];
  });
  const overlapping = <T extends { pos: number; len: number }>(items: T[], pos: number, len: number) =>
    items.filter(r => r.pos < pos + len && r.pos + r.len > pos);
  const logic = {
    specHidden: { getText: (pos: number, len: number) => ({ text: project(pos, pos + len) }),
      prime: { getText: (pos: number, len: number) => raw().slice(pos, pos + len) } },
    collectPapxs: (pos: number, len: number) => overlapping(papx(), pos, len),
    collectChpxs: (pos: number, len: number) => overlapping(chpx(), pos, len),
  };
  const commands: Command[] = [];
  const executor = { exec: vi.fn((command: Command) => {
    commands.push(command);
    const p = command.param;
    for (const row of logic.collectPapxs(p.pos, p.len)) {
      if (p.opType === 103 && p.unit === 4) Object.assign(row.prop, { right_indent_chars: Math.round(Number(p.value) * 100), right_indent_abs: 0 });
      if (p.opType === 115) row.prop.widow_control = p.value;
      if (p.opType === 13) row.prop.line_spacing = { rule: p.rule === 4 ? 'exact' : 'auto', value: Number(p.value) * 20 };
    }
    return true;
  }) };
  const info = Object.fromEntries(['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea'].map(key => [key, false]));
  const doc = { getDataLogic: () => logic, getMainTextLength: () => raw().length,
    getBodyRange: () => ({ begin: 0, end: raw().length }), contentControls: { collect: (): unknown[] => [] },
    viewSettings: { utils: { isRevisionHiddenChp: (prop: Record<string, unknown>) => prop.hidden === true } } };
  const app = { isReadOnly: () => false, restrictEditHandler: { isRestrictProtectOn: false },
    data: { doc, api: { isConnected: () => true, hasBlocking: () => false },
      selection: { selContext: { isInHeaderFooter: false }, selInfo: { getSelectionInfo: () => info } } },
    view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } } };
  const range = (start: number, end: number, font: Record<string, unknown> = {}, format: Record<string, unknown> = {
    SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() }) => {
    const holder: Record<string, unknown> = { Start: start, End: end, Font: font, ParagraphFormat: format };
    Object.defineProperty(holder, 'Text', { get: () => project(start, end), set: (value: string) => splice(start, end, value), enumerable: true });
    return holder;
  };
  const api = { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    Content: { Paragraphs: {
      get Count() { return paragraphs.length; },
      Item: (i: number) => {
        const row = rows()[i - 1];
        return row === undefined ? undefined : { Range: range(row.pos, row.pos + row.len, row.p.font, row.p.format) };
      },
    } },
    Range: (start: number, end: number) => range(start, end),
  } } };
  if (native) vi.stubGlobal('APP', app);
  vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (native ? buildFiles : []).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const rightIndents = () => commands.filter(c => c.param.opType === 103)
    .map(c => [project(c.param.pos, c.param.pos + c.param.len).replace('\r', ''), c.param.value]);
  return { texts: () => paragraphs.map(p => p.text), visible: () => rows().map(r => project(r.pos, r.pos + r.len)).filter(Boolean),
    hiddenText: () => paragraphs.filter(p => p.hidden !== undefined).map(p => p.text.slice(p.hidden![0], p.hidden![1])), textWrites, rightIndents };
}

const head = ['关于做好有关工作的通知\r', '\r', '各部门：\r', '现将有关事项通知如下。\r'];
const block = ['某某有限公司\r', '某某集团办公室\r', '2026年10月3日\r', '（联系人：张三，电话：12345678）\r'];
const blanks = (count: number) => Array.from({ length: count }, () => '\r');

describe('apply: blank lines around the signature block', () => {
  it('pads the gap to three blank lines and removes blank lines inside the block', async () => {
    const host = documentHost([...head, ...blanks(2), block[0]!, '\r', block[1]!, block[2]!, '\r', block[3]!]);
    const result = await executeOneShotLayoutApply([], true);
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.summary).toMatch(/^落款空行:已调整/u);
    expect(host.texts()).toEqual([...head, ...blanks(3), ...block]);
    // Formatting runs on the adjusted document: signature lines and the date get their right indent.
    expect(host.rightIndents()).toEqual([['某某有限公司', 4.25], ['某某集团办公室', 3.75], ['2026年10月3日', 4]]);
  });

  it('removes extra blank lines and inserts missing ones before the first signature line', async () => {
    const extra = documentHost([...head, ...blanks(5), ...block]);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(extra.texts()).toEqual([...head, ...blanks(3), ...block]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const none = documentHost([...head, ...block.slice(0, 3)]);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(none.texts()).toEqual([...head, ...blanks(3), ...block.slice(0, 3)]);
    // The marks are inserted before the first character; the signature text stays the same.
    expect(none.textWrites).toEqual(['\r\r\r某']);
  });

  it('writes nothing when the spacing already conforms', async () => {
    const host = documentHost([...head, ...blanks(3), ...block]);
    const result = await executeOneShotLayoutApply([], true);
    expect(result.ok && result.summary).toMatch(/^落款空行:已符合/u);
    expect(host.textWrites).toEqual([]);
  });

  it('removes only the visible mark of a blank line holding a deleted passage', async () => {
    // As on the test document: a blank line between the date and the contact
    // still contains 74 characters deleted under track changes.
    const deleted = '旧的聊天记录';
    const texts = [...head, ...blanks(3), block[0]!, block[1]!, '2026年9月 日\r', `${deleted}\r`, block[3]!];
    const host = documentHost(texts, { hidden: { [texts.length - 2]: [0, deleted.length] } });
    const result = await executeOneShotLayoutApply([], true);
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
    const result = await executeOneShotLayoutApply([], true);
    expect(result.ok && result.summary).toMatch(/^落款空行:未调整/u);
    expect(host.textWrites).toEqual([]);
    expect(host.texts()).toEqual(texts);
  });

  it('does not touch blank lines on an unverified editor or without a signature line', async () => {
    const unverified = documentHost([...head, ...blanks(1), ...block], { native: false });
    const plain = await executeOneShotLayoutApply([], true);
    expect(plain.ok && plain.summary).not.toContain('落款空行');
    expect(unverified.textWrites).toEqual([]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const dateOnly = documentHost([...head, ...blanks(1), '2026年10月3日\r']);
    const result = await executeOneShotLayoutApply([], true);
    expect(result.ok && result.summary).not.toContain('落款空行');
    expect(dateOnly.textWrites).toEqual([]);
  });

  it('stops with apply-failed when a write does not take effect', async () => {
    const host = documentHost([...head, ...blanks(2), ...block], { inert: true });
    expect(await executeOneShotLayoutApply([], true)).toEqual({ ok: false, errorCode: 'apply-failed' });
    expect(host.textWrites).toEqual(['\r某']);
  });
});
