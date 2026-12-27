import { vi } from 'vitest';

/**
 * Fake verified-build WPS editor with automatic numbering. Paragraph props
 * live on each paragraph mark; labels are computed per base list like the
 * host's autonum service; the executor implements the one local list command
 * the numbering one-shot uses (formatOp 15 with value 0 → list_id -1). With
 * tracking on, replaced characters stay in the native text but hidden.
 */

export const VERIFIED_SCRIPTS = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

export interface FakeLevel { xst: string; nfc: 'chinese' | 'decimal'; charFollow?: number; startAt?: number; papx?: Record<string, unknown> }
export interface FakeList { base: number; levels: FakeLevel[] }
export interface FakeParagraph { list?: number; level?: number; table?: boolean; indent?: Record<string, number> }
const INDENT_KEYS = ['left_indent_abs', 'left_indent_chars', 'first_line_indent_abs', 'first_line_indent_chars',
  'right_indent_abs', 'right_indent_chars'];
interface Cell { c: string; deleted: boolean; paragraph?: FakeParagraph }

const CHINESE = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

export function numberingEditor(text: string, options: {
  lists?: Record<number, FakeList>;
  paragraph?: (index: number) => FakeParagraph;
  deleted?: readonly [number, number][];
  tracked?: boolean;
  hiddenMode?: boolean;
  readOnly?: boolean;
  scripts?: readonly string[];
  /**
   * Model the real host's server acknowledgement (2026-11-05 test document):
   * List_ApplyToRange is confirmed only with the fields of the editor's own
   * “无编号” command; otherwise it stays pending and every later edit is
   * blocked behind it.
   */
  nativeAck?: boolean;
  /**
   * 2026-11-06 real host: removing the number (“无编号”) rewrote the paragraph's
   * indents — a first-line indent of 2 characters became a left indent of 2.
   */
  removalMovesIndent?: boolean;
} = {}) {
  let paragraphIndex = 0;
  let cells: Cell[] = Array.from(text).map((c) => ({
    c, deleted: false, ...(c === '\r' ? { paragraph: { ...options.paragraph?.(paragraphIndex++) } } : {}),
  }));
  for (const [start, end] of options.deleted ?? []) for (let i = start; i < end; i += 1) cells[i]!.deleted = true;
  const lists = options.lists ?? {};
  const state = {
    tracked: options.tracked ?? false, hiddenMode: options.hiddenMode ?? true, readOnly: options.readOnly ?? false,
    commands: [] as unknown[], writes: [] as { start: number; end: number; text: string }[],
    /** Test hook: replace the list command (e.g. a host that ignores it). */
    formatOp: undefined as undefined | ((param: { pos: number; len: number; opType: number; value: unknown }) => unknown),
    setterError: false,
    /** List commands the modelled server never confirmed (nativeAck only). */
    unacknowledged: 0,
    /** Test hook: the editor's command pipeline never becomes idle. */
    stuck: false,
    /** Test hook: indent commands (101/102/103) are accepted but change nothing. */
    inertIndent: false,
  };
  const raw = () => cells.map((cell) => cell.c).join('');
  const project = (start: number, end: number) => cells.slice(start, end).filter((cell) => !cell.deleted).map((cell) => cell.c).join('');
  interface Run { pos: number; len: number; cell: Cell }
  const paragraphRuns = (): Run[] => {
    const runs: Run[] = [];
    let start = 0;
    cells.forEach((cell, index) => {
      if (cell.c !== '\r') return;
      runs.push({ pos: start, len: index + 1 - start, cell });
      start = index + 1;
    });
    return runs;
  };
  const autoOf = (p: FakeParagraph | undefined) => p?.list !== undefined && p.list !== -1 && lists[p.list] !== undefined;
  const propOf = (p: FakeParagraph) => ({
    getPropVal: (key: string) => INDENT_KEYS.includes(key) ? (p.indent?.[key] ?? 0) : ({
      list_id: autoOf(p) ? p.list : -1, list_level: p.level ?? 0,
      nest_level: p.table === true ? 1 : 0, para_type: 0,
    } as Record<string, unknown>)[key],
    hasAutoNum: () => autoOf(p),
  });
  const format = (value: number, nfc: FakeLevel['nfc']) => nfc === 'decimal' ? String(value)
    : value <= 10 ? CHINESE[value]! : `十${CHINESE[value - 10]!}`;
  /** Current label of every numbered paragraph, by paragraph start. */
  const labels = () => {
    const counters = new Map<number, number[]>();
    const out = new Map<number, { label: string; index: number; level: number; list: number }>();
    for (const run of paragraphRuns()) {
      const p = run.cell.paragraph;
      if (!autoOf(p) || run.cell.deleted) continue;
      const list = lists[p!.list!]!;
      const level = p!.level ?? 0;
      const counts = counters.get(list.base) ?? [];
      counts[level] = (counts[level] ?? (list.levels[level]!.startAt ?? 1) - 1) + 1;
      counts.length = level + 1;
      counters.set(list.base, counts);
      const definition = list.levels[level]!;
      const label = definition.xst.replace(/%(\d)/gu, (_, n: string) =>
        format(counts[Number(n) - 1] ?? 1, (list.levels[Number(n) - 1] ?? definition).nfc));
      out.set(run.pos, { label, index: counts[level]! - 1, level, list: p!.list! });
    }
    return out;
  };
  const logic = {
    collectPapxs: () => paragraphRuns().map((run) => ({ pos: run.pos, len: run.len, good: true, prop: propOf(run.cell.paragraph ?? {}) })),
    collectChpxs: () => {
      const runs: { pos: number; len: number; good: true; prop: { deleted: boolean } }[] = [];
      cells.forEach((cell, index) => {
        const last = runs.at(-1);
        if (last !== undefined && last.prop.deleted === cell.deleted) last.len += 1;
        else runs.push({ pos: index, len: 1, good: true, prop: { deleted: cell.deleted } });
      });
      return runs;
    },
    specHidden: {
      prime: { getText: (start: number, length: number) => raw().slice(start, start + length) },
      getText: (start: number, length: number) => ({ text: project(start, start + length) }),
      hiddens: { forEachHintInRange: (_s: number, _e: number, visit: (range: { pos: number; end: number }) => void) => {
        logic.collectChpxs().filter((run) => run.prop.deleted).forEach((run) => visit({ pos: run.pos, end: run.pos + run.len }));
      } },
    },
  };
  const native = {
    getMainTextLength: () => cells.length,
    getDataLogic: () => logic,
    contentControls: { collect: () => [] as unknown[] },
    viewSettings: { utils: {
      isRevisionHiddenChp: (prop: { deleted?: boolean }) => prop.deleted === true ? {} : null,
      isRevisionHiddenMode: () => state.hiddenMode,
    } },
  };
  const autonum = {
    doc: native, dataLogic: logic,
    getAutoNumNodeByPos: (pos: number) => {
      const run = paragraphRuns().find((item) => item.pos === pos);
      const info = labels().get(pos);
      if (run === undefined || info === undefined) return undefined;
      const list = lists[info.list]!;
      return { pos, end: run.pos + run.len, isVirtual: false, rawListId: info.list, listId: list.base, level: info.level,
        index: info.index, format: { levels: list.levels.map((level) => ({ ...level, papx: level.papx ?? { mixMarks: [] } })) } };
    },
    formatAutoNumNode: (node: { pos: number }) => labels().get(node.pos)?.label,
  };
  const executor = {
    exec: (command: { name: string; param: { pos: number; len: number; opType: number; value: unknown } }) => {
      state.commands.push(JSON.parse(JSON.stringify(command)));
      if (state.formatOp !== undefined) return state.formatOp(command.param);
      const indentAxis = ({ 101: 'left', 102: 'first_line', 103: 'right' } as Record<number, string>)[command.param.opType];
      if (command.name === 'formatOp' && indentAxis !== undefined) {
        if (state.inertIndent) return true;
        const unit = (command.param as unknown as { unit?: number }).unit, value = Number(command.param.value);
        for (const run of paragraphRuns()) {
          if (run.pos < command.param.pos + command.param.len && run.pos + run.len > command.param.pos) {
            const indent = { ...run.cell.paragraph?.indent };
            if (unit === 4) Object.assign(indent, { [`${indentAxis}_indent_chars`]: Math.round(value * 100), [`${indentAxis}_indent_abs`]: Math.round(value * 320) });
            else Object.assign(indent, { [`${indentAxis}_indent_chars`]: 0, [`${indentAxis}_indent_abs`]: Math.round(value * 20) });
            run.cell.paragraph = { ...run.cell.paragraph, indent };
          }
        }
        return true;
      }
      if (command.name !== 'formatOp' || command.param.opType !== 15 || command.param.value !== 0) return false;
      const flags = command.param as unknown as Record<string, unknown>;
      if (options.nativeAck === true && !(flags.bBullet === false && flags.bOpByKeyboard === false
        && flags.bSendGlyphTailBack === true && flags.glyphTail === false)) state.unacknowledged += 1;
      for (const run of paragraphRuns()) {
        if (run.pos < command.param.pos + command.param.len && run.pos + run.len > command.param.pos) {
          const old = run.cell.paragraph?.indent ?? {};
          const indent = options.removalMovesIndent === true ? { ...old, left_indent_chars: old.first_line_indent_chars ?? 0,
            left_indent_abs: 0, first_line_indent_chars: 0, first_line_indent_abs: 0 } : old;
          run.cell.paragraph = { ...run.cell.paragraph, list: -1, indent };
        }
      }
      return true;
    },
  };
  const editHandler = { cmdExecutor: executor, paraFormat: { docCmdExec: executor } };
  const app = {
    data: {
      doc: native, autonum,
      api: {
        isConnected: () => true, hasBlocking: () => false, hasQueryCommands: () => false,
        // The command pipeline is idle unless a list command was never confirmed.
        isWholeIdle: () => state.unacknowledged === 0 && !state.stuck,
      },
      selection: { selContext: { isInHeaderFooter: false }, selInfo: { getSelectionInfo: () => Object.fromEntries(
        ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote', 'isPapxNonEditable',
          'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode', 'isIncludeUnEditableControl', 'isOutOfEditableArea']
          .map((key) => [key, false])) } },
    },
    view: { uilManager: { editHandler } },
    isReadOnly: () => state.readOnly,
    restrictEditHandler: { isRestrictProtectOn: false },
  };
  const apply = (start: number, end: number, value: string) => {
    const inserted: Cell[] = Array.from(value).map((c) => ({ c, deleted: false }));
    if (state.tracked) {
      for (let i = start; i < end; i += 1) cells[i]!.deleted = true;
      cells.splice(end, 0, ...inserted);
    } else {
      cells.splice(start, end - start, ...inserted);
    }
  };
  const document = {
    get TrackRevisions() { return state.tracked; },
    Content: { get Text() { return project(0, cells.length); } },
    Range: (start: number, end: number) => ({
      get Text() { return project(start, end); },
      set Text(value: string) {
        if (state.setterError) throw new Error('setter');
        if (state.unacknowledged > 0) throw new Error('command blocking!');
        state.writes.push({ start, end, text: value });
        apply(start, end, value);
      },
    }),
  };
  // Must never be called on the verified builds (2026-11-05: it deadlocks the API queue).
  const api = { Application: { ActiveDocument: document, WhenStacksEmpty: vi.fn(() => Promise.resolve()) } };
  vi.stubGlobal('WPSOpenApi', api);
  vi.stubGlobal('APP', app);
  vi.stubGlobal('performance', { getEntriesByType: () => (options.scripts ?? VERIFIED_SCRIPTS).map((name) => ({ name: `https://wps.example/${name}` })) });
  return {
    state, app, native, api,
    raw,
    /** LF view of the visible text, as the review reads it. */
    visible: () => project(0, cells.length).replace(/\r\n?/gu, '\n'),
    labels: () => [...labels().values()].map((item) => item.label),
    automatic: () => paragraphRuns().filter((run) => autoOf(run.cell.paragraph)).length,
    replaceCells: (next: (cells: Cell[]) => Cell[]) => { cells = next(cells); },
    /** Paragraph indents by paragraph index (visible paragraphs in order). */
    indents: () => paragraphRuns().map((run) => ({ ...run.cell.paragraph?.indent })),
  };
}

export const CHINESE_LIST: FakeList = { base: 900, levels: [
  { xst: '%1、', nfc: 'chinese', charFollow: 2 },
  { xst: '（%2）', nfc: 'chinese', charFollow: 2 },
] };
