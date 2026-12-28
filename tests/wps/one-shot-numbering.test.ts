import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { executeOneShotNumberingRead } from '../../src/wps/one-shot-numbering-read';
import { executeOneShotNumberingConvert } from '../../src/wps/one-shot-numbering-convert';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';
import { CHINESE_LIST, numberingEditor, type FakeParagraph } from '../fixtures/native-numbering-editor';

afterEach(() => { vi.unstubAllGlobals(); });

// 标题甲 / 正文 / 标题乙 / 正文 / 三、手写标题
const DOC = '投资后评价工作总体情况\r国风投项目由\r存在问题\r正文\r三、下一步工作安排\r';
const numbered = (indices: readonly number[], level = 0) => (index: number): FakeParagraph =>
  indices.includes(index) ? { list: 7, level } : {};
const lists = { 7: CHINESE_LIST };

it('W04: refuses a typed number if automatic numbering appears on the last Range call', async () => {
  const editor = numberingEditor('工作安排。\r', { lists });
  const doc = editor.api.Application.ActiveDocument;
  const range = doc.Range;
  let changed = false;
  doc.Range = (start, end) => {
    if (start === 0 && end === 1) {
      changed = true;
      editor.replaceCells(cells => cells.map(c => c.paragraph
        ? { ...c, paragraph: { ...c.paragraph, list: 7 } } : c));
    }
    return range(start, end);
  };
  const result = await executeOneShotWrite({ phase: 'write', rawStart: 0, rawEnd: 5,
    originalText: '工作安排。', suggestedText: '一、工作安排。', numberingGuard: true });
  expect(changed).toBe(true);
  expect(editor.state.writes).toHaveLength(0);
  expect(result).toMatchObject({ ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' });
});

describe('live numbering read (verified builds)', () => {
  it('maps every automatic label to its LF line as the editor shows it', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    expect(await executeOneShotNumberingRead({ text: editor.visible() })).toEqual({ ok: true, paragraphs: [
      { line: 1, level: 0, label: '一、', pattern: '%1、' },
      { line: 3, level: 0, label: '二、', pattern: '%1、' },
    ], tableLines: [] });
  });

  // 2026-11-11：同一次只读一并给出表格内各行，供出卡时标出必然需手动的建议。
  it('reports the lines that are inside a table, and omits them when a paragraph cannot be classified', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: (index) => index === 0 ? { list: 7 } : index === 3 || index === 4 ? { table: true } : {} });
    expect(await executeOneShotNumberingRead({ text: editor.visible() })).toEqual({ ok: true,
      paragraphs: [{ line: 1, level: 0, label: '一、', pattern: '%1、' }], tableLines: [4, 5] });
  });

  it('reads tracked documents in the final view used by the review', async () => {
    // Deleted text inside the first heading and a fully deleted paragraph.
    const text = '投资后已删除评价\r删掉的段\r存在问题\r';
    const editor = numberingEditor(text, { lists, paragraph: numbered([0, 1, 2]), deleted: [[3, 6], [9, 14]] });
    expect(editor.visible()).toBe('投资后评价\n存在问题\n');
    expect(await executeOneShotNumberingRead({ text: editor.visible() })).toMatchObject({ ok: true, paragraphs: [
      { line: 1, label: '一、' }, { line: 2, label: '二、' },
    ] });
  });

  it('returns nothing when the text differs from what the page reviewed', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0]) });
    expect(await executeOneShotNumberingRead({ text: editor.visible().replace('正文', '正文。') }))
      .toEqual({ ok: false, errorCode: 'text-mismatch' });
  });

  it('fails closed on unverified builds and on numbered text merged by a hidden mark', async () => {
    numberingEditor(DOC, { lists, paragraph: numbered([0]), scripts: ['other.js'] });
    expect(await executeOneShotNumberingRead({ text: 'x' })).toEqual({ ok: false, errorCode: 'unverified-editor' });
    vi.unstubAllGlobals();
    // The first heading's paragraph mark is deleted: its text joins the next line.
    const merged = numberingEditor('甲标题\r乙正文\r', { lists, paragraph: numbered([0]), deleted: [[3, 4]] });
    expect(await executeOneShotNumberingRead({ text: merged.visible() })).toEqual({ ok: false, errorCode: 'unsupported' });
  });
});

describe('automatic number to typed number (verified builds)', () => {
  const convert = (editor: ReturnType<typeof numberingEditor>, line: number, oldLabel: string, newLabel: string) =>
    executeOneShotNumberingConvert({ text: editor.visible(), line, oldLabel, newLabel });

  it('sends the editor’s own “无编号” fields so the server confirms every list command (2026-11-05 real host)', async () => {
    // Without these fields the real server never confirmed the command; it stayed
    // pending and every later edit queued behind it until the page was reloaded.
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]), nativeAck: true });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: true, converted: [
      { line: 1, label: '（一）' }, { line: 3, label: '二、' },
    ] });
    expect(editor.state.unacknowledged).toBe(0);
    expect(editor.state.commands).toHaveLength(2);
    for (const command of editor.state.commands) {
      expect(command).toMatchObject({ name: 'formatOp', param: {
        opType: 15, value: 0, bBullet: false, bOpByKeyboard: false, bSendGlyphTailBack: true, glyphTail: false,
      } });
    }
    expect(editor.visible()).toBe('（一）投资后评价工作总体情况\n国风投项目由\n二、存在问题\n正文\n三、下一步工作安排\n');
  });

  it('never waits on WhenStacksEmpty and stops when the editor does not confirm a list command (2026-11-05 real host)', async () => {
    // WhenStacksEmpty waits for the whole API queue; a later call queued behind
    // it deadlocked the real editor. An unconfirmed command must stop the
    // conversion before any text is written into the stuck pipeline.
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    editor.state.stuck = true;
    vi.useFakeTimers();
    try {
      const pending = convert(editor, 1, '一、', '（一）');
      await vi.advanceTimersByTimeAsync(4000);
      expect(await pending).toEqual({ ok: false, errorCode: 'verify-failed' });
    } finally {
      vi.useRealTimers();
    }
    expect(editor.state.writes).toEqual([]);
    expect(editor.state.commands).toHaveLength(1);
    expect((editor.api.Application.WhenStacksEmpty as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it('changes the last item of a list without touching earlier numbers', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 3, '二、', '（二）')).toEqual({ ok: true, converted: [{ line: 3, label: '（二）' }] });
    expect(editor.visible()).toBe('投资后评价工作总体情况\n国风投项目由\n（二）存在问题\n正文\n三、下一步工作安排\n');
    expect(editor.labels()).toEqual(['一、']);
  });

  it('freezes later items from the end backwards so no other visible number changes', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: true, converted: [
      { line: 1, label: '（一）' }, { line: 3, label: '二、' },
    ] });
    expect(editor.visible()).toBe('（一）投资后评价工作总体情况\n国风投项目由\n二、存在问题\n正文\n三、下一步工作安排\n');
    expect(editor.automatic()).toBe(0);
    // Backwards: the later item is converted before the target.
    expect(editor.state.commands.map((command) => (command as { param: { pos: number } }).param.pos))
      .toEqual([DOC.indexOf('存在问题'), 0]);
  });

  it('removes a number and keeps the following numbers as they were shown', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 1, '一、', '')).toEqual({ ok: true, converted: [{ line: 1, label: '' }, { line: 3, label: '二、' }] });
    expect(editor.visible()).toBe('投资后评价工作总体情况\n国风投项目由\n二、存在问题\n正文\n三、下一步工作安排\n');
  });

  it('keeps every level of the same list and leaves other lists alone', async () => {
    const text = '甲\r甲一\r乙\r乙一\r其他\r';
    const editor = numberingEditor(text, {
      lists: { 7: CHINESE_LIST, 8: { base: 901, levels: [{ xst: '%1.', nfc: 'decimal', charFollow: 2 }] } },
      paragraph: (index) => [{ list: 7, level: 0 }, { list: 7, level: 1 }, { list: 7, level: 0 }, { list: 7, level: 1 }, { list: 8 }][index]!,
    });
    expect(editor.labels()).toEqual(['一、', '（一）', '二、', '（一）', '1.']);
    expect(await convert(editor, 2, '（一）', '（1）')).toMatchObject({ ok: true });
    expect(editor.visible()).toBe('甲\n（1）甲一\n二、乙\n（一）乙一\n其他\n');
    expect(editor.labels()).toEqual(['一、', '1.']);
  });

  it('works under tracked changes in the final view', async () => {
    const editor = numberingEditor('前文删去\r投资后评价\r存在问题\r', {
      lists, paragraph: numbered([1, 2]), deleted: [[2, 4]], tracked: true,
    });
    expect(await convert(editor, 2, '一、', '（一）')).toMatchObject({ ok: true });
    expect(editor.visible()).toBe('前文\n（一）投资后评价\n二、存在问题\n');
  });

  it.each([
    ['the markup view of a tracked document', { tracked: true, hiddenMode: false }, 'view'],
    ['a read-only editor', { readOnly: true }, 'not-editable'],
    ['an unverified build', { scripts: ['other.js'] }, 'unverified-editor'],
  ] as const)('refuses %s before writing', async (_name, options, reason) => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]), ...options });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: false, errorCode: 'numbering-unsupported', reason });
    expect(editor.state.commands).toEqual([]);
    expect(editor.state.writes).toEqual([]);
  });

  it.each([
    ['an unknown character after the number', { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 7 }] } }, 'follow'],
    ['paragraph properties other than indents carried by the level', { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 2,
      papx: { mixMarks: [], left_indent_chars: 200, line_spacing: { rule: 'exact', value: 560 } } }] } }, 'level-format'],
  ])('refuses %s, which typed text cannot reproduce', async (_name, custom, reason) => {
    const editor = numberingEditor(DOC, { lists: custom, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: false, errorCode: 'numbering-unsupported', reason });
    expect(editor.state.commands).toEqual([]);
  });

  // 用户 2026-11-06 决定放宽（本部署粘贴来的列表编号后都是制表符，编号库列表的级别都带缩进）。
  it('converts a list with a tab after the number, typing the label without the tab', async () => {
    const tabbed = { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 0 }] } };
    const editor = numberingEditor(DOC, { lists: tabbed, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: true, converted: [
      { line: 1, label: '（一）' }, { line: 3, label: '二、' },
    ] });
    expect(editor.visible()).toBe('（一）投资后评价工作总体情况\n国风投项目由\n二、存在问题\n正文\n三、下一步工作安排\n');
  });

  // 2026-11-06 真机（S4c）：粘贴来的列表级别除缩进外还带编号后制表符用的制表位。
  const pasted = { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 0,
    papx: { mixMarks: [], tab_stops: [{ pos: 420, align: 0 }], left_indent_abs: 420 } }] } };
  it('converts a pasted list whose level carries the tab stop for the number (2026-11-06 real host)', async () => {
    const editor = numberingEditor(DOC, { lists: pasted, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 3, '二、', '（二）')).toEqual({ ok: true, converted: [{ line: 3, label: '（二）' }] });
    expect(editor.visible()).toBe('投资后评价工作总体情况\n国风投项目由\n（二）存在问题\n正文\n三、下一步工作安排\n');
  });

  it('refuses when the level carries tab stops and a converted paragraph has a tab of its own', async () => {
    const editor = numberingEditor('投资后评价\t总体情况\r国风投项目由\r存在问题\r正文\r三、下一步工作安排\r',
      { lists: pasted, paragraph: numbered([0, 2]) });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'level-format' });
    expect(editor.state.commands).toEqual([]);
  });

  it('writes the paragraph indents back after the number is removed (2026-11-06 real host)', async () => {
    const indented = { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 2,
      papx: { mixMarks: [], left_indent_chars: 0, first_line_indent_abs: 420 } }] } };
    const heading = { first_line_indent_chars: 200, first_line_indent_abs: 640 };
    const editor = numberingEditor(DOC, { lists: indented, removalMovesIndent: true,
      paragraph: (index) => [0, 2].includes(index) ? { list: 7, indent: { ...heading } } : {} });
    expect(await convert(editor, 1, '一、', '（一）')).toMatchObject({ ok: true });
    const [first, , third] = editor.indents();
    for (const indent of [first, third]) {
      expect(indent).toMatchObject({ first_line_indent_chars: 200, left_indent_chars: 0, left_indent_abs: 0 });
    }
    const indentCommands = editor.state.commands.filter((command) => [101, 102, 103].includes((command as { param: { opType: number } }).param.opType));
    expect(indentCommands.length).toBeGreaterThan(0);
  });

  it('reports verify-failed when the indents cannot be written back', async () => {
    const indented = { 7: { base: 900, levels: [{ xst: '%1、', nfc: 'chinese' as const, charFollow: 2,
      papx: { mixMarks: [], first_line_indent_abs: 420 } }] } };
    const editor = numberingEditor(DOC, { lists: indented, removalMovesIndent: true,
      paragraph: (index) => [0, 2].includes(index) ? { list: 7, indent: { first_line_indent_chars: 200, first_line_indent_abs: 640 } } : {} });
    editor.state.inertIndent = true;
    expect(await convert(editor, 3, '二、', '（二）')).toEqual({ ok: false, errorCode: 'verify-failed' });
  });

  it('refuses a stale request: other text, another label or a line without a number', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    const stale = { ok: false, errorCode: 'numbering-unsupported', reason: 'state-changed' };
    expect(await executeOneShotNumberingConvert({ text: editor.visible() + '多', line: 1, oldLabel: '一、', newLabel: '（一）' })).toEqual(stale);
    expect(await convert(editor, 1, '二、', '（一）')).toEqual(stale);
    expect(await convert(editor, 2, '一、', '（一）')).toEqual(stale);
    expect(await convert(editor, 1, '一、', '一、')).toEqual(stale);
    expect(editor.state.commands).toEqual([]);
  });

  it('refuses a numbered table paragraph', async () => {
    const editor = numberingEditor(DOC, { lists, paragraph: (index) => index === 0 ? { list: 7, table: true } : index === 2 ? { list: 7 } : {} });
    expect(await convert(editor, 1, '一、', '（一）')).toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'table' });
  });

  it('reports verify-failed once a command ran and the result is not exactly as planned', async () => {
    // The host accepts the command but leaves the number in place.
    const ignored = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    ignored.state.formatOp = () => true;
    expect(await convert(ignored, 3, '二、', '（二）')).toEqual({ ok: false, errorCode: 'verify-failed' });
    vi.unstubAllGlobals();
    // The host drops every number, not just the requested one.
    const greedy = numberingEditor(DOC, { lists, paragraph: numbered([0, 1, 2]) });
    greedy.state.formatOp = () => {
      greedy.replaceCells((cells) => cells.map((cell) => cell.paragraph === undefined ? cell : { ...cell, paragraph: { list: -1 } }));
      return true;
    };
    expect(await convert(greedy, 2, '二、', '（二）')).toEqual({ ok: false, errorCode: 'verify-failed' });
    vi.unstubAllGlobals();
    // The text assignment throws after the number was removed.
    const failing = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]) });
    failing.state.setterError = true;
    expect(await convert(failing, 3, '二、', '（二）')).toEqual({ ok: false, errorCode: 'verify-failed' });
  });
});

describe('serialized into a fresh MAIN world', () => {
  it.each(['original', 'upgraded'])('both numbering one-shots reference no module scope on %s', async version => {
    const editor = numberingEditor(DOC, { lists, paragraph: numbered([0, 2]), scripts: version === 'original' ? undefined : OA_20261228 });
    const globals = globalThis as unknown as { APP: unknown; WPSOpenApi: unknown; performance: unknown };
    const context = { WPSOpenApi: globals.WPSOpenApi, APP: globals.APP, performance: globals.performance, URL, setTimeout, clearTimeout };
    const read = runInNewContext(`(${executeOneShotNumberingRead.toString()})`, context) as typeof executeOneShotNumberingRead;
    expect(await read({ text: editor.visible() })).toMatchObject({ ok: true, paragraphs: [{ line: 1 }, { line: 3 }] });
    const convert = runInNewContext(`(${executeOneShotNumberingConvert.toString()})`, context) as typeof executeOneShotNumberingConvert;
    expect(await convert({ text: editor.visible(), line: 3, oldLabel: '二、', newLabel: '（二）' })).toMatchObject({ ok: true });
    expect(editor.visible()).toContain('（二）存在问题');
  });
});

describe('audit regressions: listId and post-Range contentControls', () => {
  const twoLists = { 7: CHINESE_LIST, 8: { ...CHINESE_LIST, base: 901 } };

  it.each(['  ', '-1', '0\n'])('rejects unreliable list identity %j before grouping two lists', async (id) => {
    const editor = numberingEditor('甲\r乙\r', { lists: twoLists, paragraph: (i) => ({ list: 7 + i }) });
    const service = editor.app.data.autonum;
    const getNode = service.getAutoNumNodeByPos;
    service.getAutoNumNodeByPos = (pos) => {
      const node = getNode(pos);
      if (node) Reflect.set(node, 'listId', id);
      return node;
    };
    await executeOneShotNumberingConvert({ text: editor.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' });
    expect(editor.state.commands).toHaveLength(0);
    expect(editor.automatic()).toBe(2);
  });

  it('refuses conversion when node.listId is omitted on both lists', async () => {
    const editor = numberingEditor('甲\r乙\r', { lists: twoLists, paragraph: (i) => ({ list: 7 + i }) });
    const autonum = editor.app.data.autonum;
    const orig = autonum.getAutoNumNodeByPos;
    autonum.getAutoNumNodeByPos = (pos: number) => {
      const node = orig(pos);
      if (node) Reflect.deleteProperty(node, 'listId');
      return node;
    };
    expect(await executeOneShotNumberingConvert({ text: editor.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' }))
      .toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'unsupported' });
    expect(editor.state.commands).toEqual([]);
    expect(editor.automatic()).toBe(2);
  });

  it('refuses conversion when node.listId is omitted on a separate second list', async () => {
    const editor = numberingEditor('甲\r乙\r', { lists: twoLists, paragraph: (i) => ({ list: 7 + i }) });
    const autonum = editor.app.data.autonum;
    const orig = autonum.getAutoNumNodeByPos;
    autonum.getAutoNumNodeByPos = (pos: number) => {
      const node = orig(pos);
      if (node && pos > 0) Reflect.deleteProperty(node, 'listId');
      return node;
    };
    expect(await executeOneShotNumberingConvert({ text: editor.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' }))
      .toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'unsupported' });
    expect(editor.state.commands).toEqual([]);
    expect(editor.automatic()).toBe(2);
  });

  it('stops before writing prefix text if a content control appears during Range lookup', async () => {
    const editor = numberingEditor('甲\r', { lists: twoLists, paragraph: () => ({ list: 7 }) });
    let protectedNow = false;
    editor.native.contentControls.collect = () => protectedNow ? [{}] : [];
    const doc = editor.api.Application.ActiveDocument;
    const oldRange = doc.Range;
    doc.Range = (start: number, end: number) => {
      protectedNow = true;
      return oldRange(start, end);
    };
    expect(await executeOneShotNumberingConvert({ text: editor.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' }))
      .toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(editor.state.writes).toHaveLength(0);
  });

  it('A-18: refuses a hidden low surrogate even if the next visible code unit is identical', async () => {
    const editor = numberingEditor('\uD840\uDC00\uDC00\r', {
      lists: twoLists, paragraph: () => ({ list: 7 }), deleted: [[1, 2]],
    });
    expect(editor.visible()).toBe('𠀀\n');
    expect(await executeOneShotNumberingConvert({ text: editor.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' }))
      .toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'unsupported' });
    expect(editor.state.commands).toEqual([]);
    expect(editor.state.writes).toEqual([]);
  });

  it('A-18: rejects invalid list_id in read and lone high surrogate before CR in convert', async () => {
    const badReadEditor = numberingEditor('甲\r', { lists: { [-2]: CHINESE_LIST }, paragraph: () => ({ list: -2 }) });
    expect(await executeOneShotNumberingRead({ text: badReadEditor.visible() }))
      .toEqual({ ok: false, errorCode: 'unsupported' });

    const badSurrogate = numberingEditor('\uD840\r', { lists: twoLists, paragraph: () => ({ list: 7 }) });
    expect(await executeOneShotNumberingConvert({ text: badSurrogate.visible(), line: 1, oldLabel: '一、', newLabel: '（一）' }))
      .toEqual({ ok: false, errorCode: 'numbering-unsupported', reason: 'unsupported' });
    expect(badSurrogate.state.writes).toHaveLength(0);
  });
});
