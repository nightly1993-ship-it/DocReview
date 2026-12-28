import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { executeOneShotWrite, type OneShotWriteOutcome } from '../../src/wps/one-shot-write';

const scripts = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

type Props = Record<string, unknown>;
const paragraphDefaults = (): Props => ({
  nest_level: 0, para_type: 0, list_id: -1, list_level: 0, horizontal_align_mode: 4, first_line_indent_chars: 200,
  line_spacing: { rule: 'exact', value: 560 }, basestyle: { id: 0, name: '正文' }, widow_control: false,
  keep_next: false, keep_lines: false, page_break_before: false, para_margin_before: 0, para_margin_after: 0,
});
const characterDefaults = (): Props => ({
  font_name_ascii: 1, font_name_asia_east: 1, font_size_normal: 320, bold: false, italic: false,
  underline: 0, strike: false, character_scale: 100, spacing: 0,
});

interface Cell { c: string; deleted: boolean; char: Props; paragraph?: Props & { autoNum?: boolean } }

/**
 * Fake verified-build editor. Paragraph format lives on each paragraph mark
 * (as in Word): removing a mark merges into the following paragraph's format.
 * With tracking on, deleted characters stay in the native text but hidden.
 */
function editor(text: string, options: {
  tracked?: boolean; hiddenMode?: boolean; deleted?: readonly [number, number][];
  paragraph?: (index: number) => Props & { autoNum?: boolean }; character?: (index: number) => Props;
} = {}) {
  let paragraphIndex = 0;
  let cells: Cell[] = Array.from(text).map((c, index) => {
    const cell: Cell = { c, deleted: false, char: { ...characterDefaults(), ...options.character?.(index) } };
    if (c === '\r') cell.paragraph = { ...paragraphDefaults(), ...options.paragraph?.(paragraphIndex++) };
    return cell;
  });
  for (const [start, end] of options.deleted ?? []) for (let i = start; i < end; i++) cells[i]!.deleted = true;
  const state = {
    tracked: options.tracked ?? false, hiddenMode: options.hiddenMode ?? true,
    writes: [] as { start: number; end: number; text: string }[], afterWrite: undefined as undefined | (() => void),
    counts: { Shapes: 0, InlineShapes: 0, Fields: 0, ContentControls: 0 },
  };
  const raw = () => cells.map((cell) => cell.c).join('');
  const project = (start: number, end: number) => cells.slice(start, end).filter((cell) => !cell.deleted).map((cell) => cell.c).join('');
  const propOf = (values: Props, autoNum = false) => ({ getPropVal: (key: string) => values[key], hasAutoNum: () => autoNum });
  const paragraphRuns = () => {
    const runs: { pos: number; len: number; good: true; prop: object }[] = [];
    let start = 0;
    cells.forEach((cell, index) => {
      if (cell.c !== '\r') return;
      runs.push({ pos: start, len: index + 1 - start, good: true, prop: propOf(cell.paragraph!, cell.paragraph!.autoNum === true) });
      start = index + 1;
    });
    if (start < cells.length) runs.push({ pos: start, len: cells.length - start, good: true, prop: propOf(paragraphDefaults()) });
    return runs;
  };
  const characterRuns = () => {
    const runs: { pos: number; len: number; good: true; prop: object & { deleted: boolean } }[] = [];
    cells.forEach((cell, index) => {
      const key = JSON.stringify([cell.deleted, cell.char]);
      const last = runs.at(-1);
      if (last !== undefined && JSON.stringify([last.prop.deleted, (last.prop as unknown as { values: Props }).values]) === key) last.len += 1;
      else runs.push({ pos: index, len: 1, good: true, prop: Object.assign(propOf(cell.char), { deleted: cell.deleted, values: cell.char }) });
    });
    return runs;
  };
  const hiddenRanges = () => characterRuns().filter((run) => run.prop.deleted).map((run) => ({ pos: run.pos, end: run.pos + run.len }));
  const apply = (start: number, end: number, value: string) => {
    const owner = cells.slice(start).find((cell) => cell.c === '\r')?.paragraph ?? paragraphDefaults();
    const template = cells[start - 1]?.char ?? cells[end]?.char ?? characterDefaults();
    const inserted: Cell[] = Array.from(value).map((c) => ({ c, deleted: false, char: { ...template },
      ...(c === '\r' ? { paragraph: { ...owner } } : {}) }));
    if (state.tracked) {
      for (let i = start; i < end; i++) cells[i]!.deleted = true;
      cells.splice(end, 0, ...inserted);
    } else {
      cells.splice(start, end - start, ...inserted);
    }
  };
  const logic = {
    collectPapxs: () => paragraphRuns(),
    collectChpxs: () => characterRuns(),
    specHidden: {
      prime: { getText: (start: number, length: number) => raw().slice(start, start + length) },
      getText: (start: number, length: number) => ({ text: project(start, start + length) }),
      hiddens: { forEachHintInRange: (_start: number, _end: number, visit: (range: { pos: number; end: number }) => void) => {
        hiddenRanges().forEach(visit);
      } },
    },
  };
  const native = {
    contentControls: { collect: () => state.counts.ContentControls === 0 ? [] : [{}] },
    getMainTextLength: () => cells.length,
    getDataLogic: () => logic,
    viewSettings: { utils: {
      isRevisionHiddenChp: (prop: object) => (prop as { deleted?: boolean }).deleted ? {} : null,
      isRevisionHiddenMode: () => state.hiddenMode,
    } },
  };
  const document = {
    get TrackRevisions() { return state.tracked; },
    Shapes: { get Count() { return state.counts.Shapes; } },
    InlineShapes: { get Count() { return state.counts.InlineShapes; } },
    Fields: { get Count() { return state.counts.Fields; } },
    Content: { get Text() { return project(0, cells.length); } },
    Range: (start: number, end: number) => ({
      ContentControls: { get Count() { return state.counts.ContentControls; } },
      get Text() { return project(start, end); },
      set Text(value: string) {
        state.writes.push({ start, end, text: value });
        apply(start, end, value);
        state.afterWrite?.();
      },
    }),
  };
  const api = { Application: { ActiveDocument: document } };
  vi.stubGlobal('WPSOpenApi', api);
  vi.stubGlobal('APP', { data: { doc: native } });
  vi.stubGlobal('performance', { getEntriesByType: () => scripts.map((name) => ({ name: `https://wps.example/${name}` })) });
  return {
    state, api, native, raw, visible: () => project(0, cells.length),
    cells: () => cells, replaceCells: (next: Cell[]) => { cells = next; },
  };
}

type Editor = ReturnType<typeof editor>;
const write = (h: Editor, originalText: string, suggestedText: string) => {
  const at = h.visible().indexOf(originalText);
  return executeOneShotWrite({ phase: 'write', rawStart: at, rawEnd: at + originalText.length, originalText, suggestedText });
};
const restore = (result: OneShotWriteOutcome, originalText: string, suggestedText: string) => {
  if (!result.ok || result.restoreRange === undefined) throw new Error('no restore range');
  return executeOneShotWrite({ phase: 'restore', rawStart: result.restoreRange.start, rawEnd: result.restoreRange.end,
    originalText, suggestedText });
};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('native §4.1 gate on verified builds', () => {
  it.each([
    ['merge an accidental break', '第一段的文字\r第二段文字\r末段\r', '第一段的文字\r第二段文字', '第一段的文字第二段文字'],
    ['split a paragraph', '第一段的文字第二段文字\r末段\r', '第一段的文字第二段文字', '第一段的文字\n第二段文字'],
    ['remove an empty paragraph', '甲段内容\r\r乙段内容\r末段\r', '甲段内容\r\r乙段内容', '甲段内容\n乙段内容'],
  ])('can %s and restore it', async (_name, text, original, suggestion) => {
    const h = editor(text);
    const result = await write(h, original, suggestion);
    expect(result).toMatchObject({ ok: true });
    expect(h.visible()).toBe(text.replace(original, suggestion.replaceAll('\n', '\r')));
    expect(h.state.writes).toHaveLength(1);
    expect(await restore(result, original, suggestion)).toMatchObject({ ok: true });
    expect(h.visible()).toBe(text);
    expect(h.state.writes).toHaveLength(2);
  });

  it('merges under track changes in a document with hidden history, keeping that history', async () => {
    const text = '已删历史第一段的文字\r第二段文字\r末段\r';
    const h = editor(text, { tracked: true, deleted: [[0, 4]] });
    const original = '第一段的文字\r第二段文字';
    const suggestion = '第一段的文字第二段文字';
    expect(h.visible()).toBe('第一段的文字\r第二段文字\r末段\r');
    const result = await write(h, original, suggestion);
    expect(result).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段的文字第二段文字\r末段\r');
    // Tracked: the removed mark stays in the document as a hidden deletion.
    expect(h.raw().startsWith('已删历史')).toBe(true);
    expect(h.cells().filter((cell) => cell.c === '\r' && cell.deleted)).toHaveLength(1);
    expect(await restore(result, original, suggestion)).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段的文字\r第二段文字\r末段\r');
  });

  it('merges right beside hidden deleted text without touching it', async () => {
    const h = editor('第一段的文字旧\r第二段文字\r末段\r', { deleted: [[6, 7]] });
    expect(h.visible()).toBe('第一段的文字\r第二段文字\r末段\r');
    expect(await write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字')).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段的文字第二段文字\r末段\r');
    expect(h.raw()).toContain('旧');
  });

  // 2.1.67（用户 2026-11-04 决定）：覆盖已删除修订的修改以一次赋值写入，被删文字仍为删除。
  it('writes an edit span that covers hidden deleted text, keeping it deleted', async () => {
    const h = editor('甲段\r旧乙段内容\r末段\r', { deleted: [[3, 4]], tracked: true });
    expect(await write(h, '甲段\r乙段内容', '甲段丙段内容')).toMatchObject({ ok: true });
    expect(h.state.writes).toHaveLength(1);
    expect(h.visible()).toBe('甲段丙段内容\r末段\r');
    expect(h.raw()).toContain('旧');
  });

  it('splits under track changes', async () => {
    const h = editor('第一段的文字第二段文字\r末段\r', { tracked: true });
    expect(await write(h, '第一段的文字第二段文字', '第一段的文字\n第二段文字')).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段的文字\r第二段文字\r末段\r');
  });

  it.each([['original', scripts], ['upgraded', OA_20261228]] as const)('works when serialized into a fresh MAIN world on %s', async (_version, files) => {
    const h = editor('第一段的文字\r第二段文字\r末段\r');
    const globals = globalThis as unknown as { APP: unknown; performance: unknown };
    const injected = runInNewContext(`(${executeOneShotWrite.toString()})`, {
      WPSOpenApi: h.api, APP: globals.APP, performance: { getEntriesByType: () => files.map(name => ({ name: `https://wps.example/${name}` })) }, URL, setTimeout, clearTimeout,
    }) as typeof executeOneShotWrite;
    const at = h.visible().indexOf('第一段的文字');
    expect(await injected({ phase: 'write', rawStart: at, rawEnd: at + 12, originalText: '第一段的文字\r第二段文字',
      suggestedText: '第一段的文字第二段文字' })).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段的文字第二段文字\r末段\r');
  });
});

describe('refuses before any assignment, with the reason', () => {
  const merge = (h: Editor) => write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字');
  const text = '第一段的文字\r第二段文字\r末段\r';
  it.each([
    ['table', { paragraph: (index: number) => (index === 1 ? { nest_level: 1 } : {}) }],
    ['numbering', { paragraph: (index: number) => (index === 0 ? { list_id: 3 } : {}) }],
    ['numbering', { paragraph: (index: number) => (index === 1 ? { autoNum: true } : {}) }],
    ['paragraph-format', { paragraph: (index: number) => (index === 1 ? { horizontal_align_mode: 1 } : {}) }],
    ['paragraph-format', { paragraph: (index: number) => (index === 0 ? { basestyle: { id: 2, name: '标题 2' } } : {}) }],
    ['character-format', { character: (index: number) => (index === 7 ? { bold: true } : {}) }],
    ['view', { tracked: true, hiddenMode: false }],
  ] as const)('%s', async (reason, options) => {
    const h = editor(text, options);
    expect(await merge(h)).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason });
    expect(h.state.writes).toHaveLength(0);
  });

  it.each(['Shapes', 'InlineShapes', 'Fields', 'ContentControls'] as const)('objects: %s', async (key) => {
    const h = editor(text);
    h.state.counts[key] = 1;
    expect(await merge(h)).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'objects' });
    expect(h.state.writes).toHaveLength(0);
  });

  it('allows different character formats that are not joined (empty paragraph removal)', async () => {
    const h = editor('甲段内容\r\r乙段内容\r末段\r', { character: (index: number) => (index >= 6 ? { bold: true } : {}) });
    expect(await write(h, '甲段内容\r\r乙段内容', '甲段内容\n乙段内容')).toMatchObject({ ok: true });
  });

  it('falls back to the public gate on an unverified build', async () => {
    const h = editor(text);
    vi.stubGlobal('performance', { getEntriesByType: () => [] });
    expect(await merge(h)).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' });
    expect(h.state.writes).toHaveLength(0);
  });

  it('refuses when the native text does not match the verified range', async () => {
    const h = editor(text);
    const getText = h.native.getDataLogic().specHidden.prime.getText;
    h.native.getDataLogic().specHidden.prime.getText = (start, length) => getText(start, length).replace('第二', '第三');
    expect(await merge(h)).toMatchObject({ ok: false });
    expect(h.state.writes).toHaveLength(0);
  });

  it('a timed-out native inspection cannot trigger a late write', async () => {
    vi.useFakeTimers();
    const h = editor(text);
    let release!: (value: number) => void;
    const slow = new Promise<number>((resolve) => { release = resolve; });
    Object.defineProperty(h.api.Application.ActiveDocument.Fields, 'Count', { get: () => slow });
    const pending = merge(h);
    await vi.advanceTimersByTimeAsync(2501);
    expect(await pending).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'timeout' });
    release(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.state.writes).toHaveLength(0);
  });
});

describe('verifies the result against a fresh native snapshot', () => {
  it.each(['bold', 'controls', 'view'] as const)('A-04: locks if %s changes after the assignment', async change => {
    const h = editor('第一段\r第二段\r末段\r', { tracked: true });
    h.state.afterWrite = () => {
      if (change === 'bold') h.cells().find(cell => cell.c === '二')!.char.bold = true;
      if (change === 'controls') h.state.counts.ContentControls = 1;
      if (change === 'view') h.state.hiddenMode = false;
    };
    expect(await write(h, '第一段\r第二段', '第一段第二段')).toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(h.state.writes).toHaveLength(1);
  });

  it('A-04: rejects a simultaneous change of both sides of a join during final range lookup', async () => {
    const h = editor('第一段\r第二段\r末段\r');
    const d = h.api.Application.ActiveDocument;
    const range = d.Range;
    d.Range = (a, b) => {
      if (a === 2 && b === 4) {
        h.cells()[2]!.char.bold = true;
        h.cells()[4]!.char.bold = true;
      }
      return range(a, b);
    };
    expect(await write(h, '第一段\r第二段', '第一段第二段'))
      .toMatchObject({ ok: false, errorCode: 'boundary-unsupported', reason: 'character-format' });
    expect(h.state.writes).toHaveLength(0);
  });

  it('A-20: verifies a split and restores the CRLF source', async () => {
    const h = editor('甲乙\r\n丙\r\n');
    const result = await write(h, '甲乙', '甲\n乙');
    expect(result).toMatchObject({ ok: true, restoreRange: { start: 0, end: 4 } });
    expect(h.visible()).toBe('甲\r\n乙\r\n丙\r\n');
    expect(await restore(result, '甲乙', '甲\n乙')).toMatchObject({ ok: true });
    expect(h.visible()).toBe('甲乙\r\n丙\r\n');
  });

  it('locks when the editor changes the merged paragraph format', async () => {
    const h = editor('第一段的文字\r第二段文字\r末段\r');
    h.state.afterWrite = () => {
      const mark = h.cells().find((cell) => cell.c === '\r' && !cell.deleted);
      if (mark?.paragraph) mark.paragraph.horizontal_align_mode = 1;
    };
    expect(await write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字')).toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(h.state.writes).toHaveLength(1);
  });

  it('locks when the visible body differs from the expected result', async () => {
    const h = editor('第一段的文字\r第二段文字\r末段\r');
    h.state.afterWrite = () => { h.cells().push({ c: '多', deleted: false, char: characterDefaults() }); };
    expect(await write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字')).toEqual({ ok: false, errorCode: 'verify-failed' });
  });

  it('locks when the join turns into a list paragraph', async () => {
    const h = editor('第一段的文字\r第二段文字\r末段\r');
    h.state.afterWrite = () => {
      const mark = h.cells().find((cell) => cell.c === '\r' && !cell.deleted);
      if (mark?.paragraph) mark.paragraph.list_id = 5;
    };
    expect(await write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字')).toEqual({ ok: false, errorCode: 'verify-failed' });
  });
});

describe('numbering guard for a typed paragraph-start number (2.1.59)', () => {
  const guarded = (h: Editor, originalText: string, suggestedText: string) => {
    const at = h.visible().indexOf(originalText);
    return executeOneShotWrite({ phase: 'write', rawStart: at, rawEnd: at + originalText.length,
      originalText, suggestedText, numberingGuard: true });
  };

  it('writes the number when the paragraph has no automatic number', async () => {
    const h = editor('投资后评价工作总体情况\r国风投项目由\r');
    expect(await guarded(h, '投资后评价工作总体情况', '一、投资后评价工作总体情况')).toMatchObject({ ok: true });
    expect(h.visible()).toBe('一、投资后评价工作总体情况\r国风投项目由\r');
  });

  it('refuses before writing when the editor shows an automatic number there', async () => {
    const h = editor('投资后评价工作总体情况\r国风投项目由\r', {
      paragraph: (index) => (index === 0 ? { list_id: 3210745659, autoNum: true } : {}),
    });
    expect(await guarded(h, '投资后评价工作总体情况', '一、投资后评价工作总体情况'))
      .toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' });
    expect(h.state.writes).toEqual([]);
  });

  it('refuses on an editor whose native model cannot confirm it', async () => {
    const h = editor('投资后评价工作总体情况\r国风投项目由\r');
    vi.stubGlobal('performance', { getEntriesByType: () => [{ name: 'https://wps.example/other.js' }] });
    expect(await guarded(h, '投资后评价工作总体情况', '一、投资后评价工作总体情况'))
      .toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' });
    expect(h.state.writes).toEqual([]);
  });

  it('A-04: refuses boundary write if character bold changes during final async Range read', async () => {
    const h = editor('第一段的文字\r第二段文字\r');
    const doc = h.api.Application.ActiveDocument;
    const origRange = doc.Range;
    let mutated = false;
    doc.Range = (start: number, end: number) => {
      const rangeObj = origRange(start, end);
      return {
        ContentControls: rangeObj.ContentControls,
        get Text() {
          if (!mutated && start === 5 && end === 7) {
            mutated = true;
            h.cells()[5]!.char = { ...h.cells()[5]!.char, bold: true };
          }
          return rangeObj.Text;
        },
        set Text(value: string) {
          rangeObj.Text = value;
        },
      };
    };
    const result = await write(h, '第一段的文字\r第二段文字', '第一段的文字第二段文字');
    expect(mutated).toBe(true);
    expect(result).toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'character-format' });
    expect(h.state.writes).toEqual([]);
  });

  it('A-20: verifies CRLF boundary join using raw normalized span offsets', async () => {
    const h = editor('第一段\r\n第二段\r\n');
    const original = '第一段\r\n第二段';
    const result = await write(h, original, '第一段第二段');
    expect(result).toMatchObject({ ok: true });
    expect(h.visible()).toBe('第一段第二段\r\n');
  });
});
