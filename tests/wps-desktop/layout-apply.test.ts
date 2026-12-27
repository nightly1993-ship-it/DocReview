import { describe, expect, it } from 'vitest';

import { applyDesktopLayout, classifyForApply, targetFor } from '../../wps-desktop/src/layout/layout-apply';
import { readDesktopLayout } from '../../wps-desktop/src/layout/layout-reader';
import type { LayoutParagraphInput } from '../../wps-desktop/src/layout/live-rules';
import type { WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

const input = (text: string, patch: Partial<LayoutParagraphInput> = {}): LayoutParagraphInput => ({
  text: `${text}\r`, inTable: false, props: {}, runs: [], ...patch,
});

describe('classifyForApply (extension apply-path roles)', () => {
  it('takes the first plain paragraph as the title regardless of its current format', () => {
    const roles = classifyForApply([
      input('关于开展桌面版综合测试的'), input('通知'), input('各部门：'), input('为做好测试工作，现通知如下。'),
      input('一、总体安排'), input('（一）工作目标'), input('1.具体要求'), input('（1）细则'),
      input('', { text: '\r' }), input('表内', { inTable: true }), input('标签', { listLabel: '甲.' }), input('编号标题', { listLabel: '二、' }),
      input('特此通知。'), input('联系人：张三'), input('某某办公室'), input('2026年10月19日'),
    ]);
    expect(roles.map((role) => role.kind)).toEqual([
      'title', 'title', 'recipient', 'body', 'h1', 'h2', 'h3', 'h4', 'blank', 'skip', 'skip', 'h1', 'body', 'note', 'signature', 'date',
    ]);
    expect(roles[14]).toEqual({ kind: 'signature', rightChars: 5 });
    expect(roles[15]).toEqual({ kind: 'date', rightChars: 4 });
  });

  it('maps roles to the live-check baselines', () => {
    expect(targetFor({ kind: 'title' })).toEqual({ eastFont: '方正小标宋简体', sizePt: 22, alignment: 1, firstLineChars: 0 });
    expect(targetFor({ kind: 'h2' })).toMatchObject({ eastFont: '楷体_GB2312', alignment: 3, firstLineChars: 2, bold: false });
    expect(targetFor({ kind: 'h3' })).toMatchObject({ eastFont: '仿宋_GB2312', alignment: 3, firstLineChars: 2, bold: true });
    expect(targetFor({ kind: 'caption' })).toMatchObject({ eastFont: '仿宋_GB2312', alignment: 1, firstLineChars: 0 });
    expect(targetFor({ kind: 'body' })).toMatchObject({ eastFont: '仿宋_GB2312', sizePt: 16, alignment: 3, firstLineChars: 2 });
    expect(targetFor({ kind: 'signature', rightChars: 5 })).toMatchObject({ alignment: 2, firstLineChars: 0, rightChars: 5 });
  });
});

// ---------------------------------------------------------------------------
// Fake object model with assignable Word-style properties
// ---------------------------------------------------------------------------

interface FakePara { Text: string; table?: boolean; list?: string }

/**
 * List levels shared by label shape (一、/二、 level 1, （一） level 2). Like WPS, `ListTemplate` is a
 * copy; only `ApplyListTemplate` brings a changed copy back.
 */
function listLevels(options: { frozen?: boolean; relabel?: boolean } = {}) {
  const font = (): Record<string, unknown> => ({ Name: 'Calibri', NameAscii: 'Calibri', NameFarEast: '宋体', Size: 10 });
  const levels = [{ Font: font() }, { Font: font() }];
  let relabeled = false;
  const levelOf = (label: string) => (label.startsWith('（') ? 2 : 1);
  const copy = () => levels.map((level) => ({ Font: { ...level.Font } }));
  return { levels, listFormat: (label: string) => ({
    ListType: 4, get ListString() { return relabeled && label === '二、' ? '三、' : label; }, ListLevelNumber: levelOf(label),
    get ListTemplate() { const copied = copy(); return { copied, ListLevels: { Item: (n: number) => copied[n - 1] } }; },
    ApplyListTemplate: (template: { copied: { Font: Record<string, unknown> }[] }) => {
      if (!options.frozen) template.copied.forEach((level, at) => { levels[at]!.Font = { ...level.Font }; });
      if (options.relabel) relabeled = true;
    },
  }) };
}

function fakeDocument(paragraphs: FakePara[], options: { revisions?: number; rejectSizeAt?: number; mutateText?: boolean; positions?: boolean; lists?: ReturnType<typeof listLevels> } = {}) {
  const undo: string[] = [];
  const groupRanges: [number, number][] = [];
  const objects = paragraphs.map((p, index) => {
    const font: Record<string, unknown> = { NameFarEast: '宋体', NameAscii: 'Times New Roman', Name: 'Times New Roman', Size: 12, Spacing: 0, Scaling: 100 };
    if (options.rejectSizeAt === index) {
      Object.defineProperty(font, 'Size', { get: () => 12, set: () => { throw new Error('rejected'); } });
    }
    return {
      Format: {
        Alignment: 0, CharacterUnitFirstLineIndent: 0, FirstLineIndent: 0, CharacterUnitRightIndent: 0, RightIndent: 0,
        LineSpacingRule: 0, LineSpacing: 12, SpaceBefore: 6, SpaceAfter: 6, LineUnitBefore: 0, LineUnitAfter: 0,
        SpaceBeforeAuto: false, SpaceAfterAuto: false, WidowControl: true, KeepWithNext: false, KeepTogether: false, PageBreakBefore: false,
      } as Record<string, unknown>,
      Range: { Text: p.Text, Font: font, Tables: { Count: p.table ? 1 : 0 },
        ListFormat: p.list !== undefined && options.lists !== undefined ? options.lists.listFormat(p.list) : { ListType: p.list ? 2 : 0, ListString: p.list ?? '' } },
    };
  });
  if (options.positions) {
    let at = 0;
    for (const object of objects) {
      Object.assign(object.Range, { Start: at, End: at + object.Range.Text.length });
      at += object.Range.Text.length;
    }
  }
  /** A multi-paragraph Range whose Font / ParagraphFormat assignments reach every member. */
  const spanning = (a: number, b: number) => {
    const members = objects.filter((o) => (o.Range as { Start?: number }).Start! >= a && (o.Range as { End?: number }).End! <= b);
    groupRanges.push([a, b]);
    const fanOut = (pick: (o: typeof objects[number]) => Record<string, unknown>) => new Proxy({}, {
      get: (_target, key) => pick(members[0]!)[key as string],
      set: (_target, key, value) => { for (const m of members) pick(m)[key as string] = value; return true; },
    });
    return {
      Text: members.map((m) => m.Range.Text).join(''),
      Tables: { Count: members.some((m) => m.Range.Tables.Count > 0) ? 1 : 0 },
      Font: fanOut((m) => m.Range.Font),
      ParagraphFormat: fanOut((m) => m.Format),
    };
  };
  const setup: Record<string, unknown> = { PageWidth: 612, PageHeight: 792, TopMargin: 72, BottomMargin: 72, LeftMargin: 90, RightMargin: 90, TextColumns: { Count: 1 } };
  let extra = '';
  const document = {
    FullName: '/x/docreview-test-apply.docx',
    TrackRevisions: false,
    Revisions: { Count: options.revisions ?? 0 },
    get Content() {
      // Simulates an edit that lands while the apply runs (after the title was written).
      if (options.mutateText && objects[0]!.Format.Alignment === 1) extra = 'x';
      return { Text: objects.map((o) => o.Range.Text).join('') + extra };
    },
    Paragraphs: { Count: objects.length, Item: (i: number) => objects[i - 1] },
    Sections: { Count: 1, Item: () => ({ PageSetup: setup }) },
    ComputeStatistics: () => 1,
    Range: (a: number, b: number) => spanning(a, b),
  };
  const runtime: WpsRuntime = {
    WpsApplication: () => ({
      Build: 'fake', ActiveDocument: document as never,
      UndoRecord: { StartCustomRecord: (name: string) => undo.push(`start:${name}`), EndCustomRecord: () => undo.push('end') },
    } as never),
    CreateTaskPane: () => { throw new Error('unused'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
  };
  return { runtime, objects, setup, undo, groupRanges };
}

const OFFICIAL: FakePara[] = [
  { Text: '关于开展桌面版综合测试的通知\r' }, { Text: '各部门：\r' }, { Text: '为做好测试工作，现通知如下。\r' },
  { Text: '一、总体安排\r' }, { Text: '表格内文字\r\u0007', table: true }, { Text: '特此通知。\r' },
  { Text: '\r' }, { Text: '\r' }, { Text: '\r' }, { Text: '某某办公室\r' }, { Text: '2026年10月19日\r' },
];
const quick = { pause: async () => undefined };

describe('applyDesktopLayout', () => {
  it('writes the standard formats so the live check then passes, leaving tables and text untouched', async () => {
    const { runtime, objects, setup, undo } = fakeDocument(OFFICIAL);
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', paragraphs: 7, blanks: 3, sections: 1, skipped: { table: 1, unknownNumber: 0 } });
    expect(undo).toEqual(['start:DocReview 套用标准格式', 'end']);
    expect(objects[0]!.Range.Font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
    expect(objects[0]!.Format).toMatchObject({ Alignment: 1, CharacterUnitFirstLineIndent: 0, LineSpacingRule: 4, LineSpacing: 28, WidowControl: false });
    expect(objects[4]!.Range.Font).toMatchObject({ NameFarEast: '宋体', Size: 12 });
    expect(objects[9]!.Format).toMatchObject({ Alignment: 2, CharacterUnitRightIndent: 5 });
    expect(setup.TopMargin).toBeCloseTo(104.88, 1);

    const report = await readDesktopLayout(runtime, quick);
    const status = Object.fromEntries(report.items.map((item) => [item.id, item.status]));
    for (const id of ['paper', 'page', 'live-font', 'live-size', 'live-indent', 'live-alignment', 'live-line', 'live-before', 'live-after', 'live-widow', 'live-sections']) {
      expect([id, status[id]]).toEqual([id, 'match']);
    }
  });

  it('writes contiguous paragraphs with one target as a single Range, never across a table', async () => {
    const body = Array.from({ length: 6 }, (_, i) => ({ Text: `第${i + 1}条，正文内容。\r` }));
    const paragraphs: FakePara[] = [
      { Text: '关于开展桌面版综合测试的通知\r' }, { Text: '各部门：\r' }, ...body,
      { Text: '表格内文字\r\u0007', table: true }, ...body.slice(0, 3), { Text: '\r' }, { Text: '\r' },
    ];
    const { runtime, objects, groupRanges } = fakeDocument(paragraphs, { positions: true });
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', paragraphs: 11, blanks: 2, skipped: { table: 1 } });
    // Six body paragraphs, three body paragraphs after the table, two blanks: three group writes.
    expect(groupRanges).toHaveLength(3);
    for (const index of [2, 7, 9, 10, 11]) expect(objects[index]!.Format).toMatchObject({ LineSpacingRule: 4, LineSpacing: 28 });
    expect(objects[7]!.Range.Font).toMatchObject({ NameFarEast: '仿宋_GB2312', Size: 16 });
    expect(objects[8]!.Range.Font).toMatchObject({ NameFarEast: '宋体', Size: 12 });
  });

  it('applies in a document with revisions, leaving deleted (hidden) paragraphs alone', async () => {
    // A paragraph deleted with track changes on stays in Paragraphs and reads ''.
    const { runtime, objects } = fakeDocument([...OFFICIAL.slice(0, 2), { Text: '' }, ...OFFICIAL.slice(2)], { revisions: 3 });
    expect(await applyDesktopLayout(runtime, quick)).toMatchObject({ status: 'applied', paragraphs: 7, blanks: 3 });
    expect(objects[2]!.Format.Alignment).toBe(0);
    expect(objects[3]!.Format.Alignment).toBe(3);
  });

  it('stops at the first rejected write and reports how far it got', async () => {
    const { runtime, objects } = fakeDocument(OFFICIAL, { rejectSizeAt: 2 });
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'failed', reason: 'write-error', paragraphs: 2 });
    expect(objects[3]!.Format.Alignment).toBe(0);
  });

  it('fails closed when the text changes during apply', async () => {
    const { runtime } = fakeDocument(OFFICIAL, { mutateText: true });
    expect(await applyDesktopLayout(runtime, quick)).toMatchObject({ status: 'uncertain', reason: 'text-changed' });
  });

  it('sets the number font of heading list levels and reads it back', async () => {
    const lists = listLevels();
    const numbered: FakePara[] = [
      { Text: '关于开展桌面版综合测试的通知\r' }, { Text: '各部门：\r' }, { Text: '为做好测试工作，现通知如下。\r' },
      { Text: '总体安排\r', list: '一、' }, { Text: '工作目标\r', list: '（一）' }, { Text: '组织部署\r', list: '二、' },
    ];
    const { runtime } = fakeDocument(numbered, { lists });
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', numberFonts: { written: 2, failed: 0 } });
    expect(lists.levels[0]!.Font).toMatchObject({ NameFarEast: '黑体', NameAscii: '黑体', Size: 16 });
    expect(lists.levels[1]!.Font).toMatchObject({ NameFarEast: '楷体_GB2312', NameAscii: '楷体_GB2312', Size: 16 });
  });

  it('stops before the paragraph formats when a number label changes', async () => {
    const lists = listLevels({ relabel: true });
    const { runtime, objects } = fakeDocument([
      { Text: '关于测试的通知\r' }, { Text: '总体安排\r', list: '一、' }, { Text: '组织部署\r', list: '二、' },
    ], { lists });
    expect(await applyDesktopLayout(runtime, quick)).toMatchObject({ status: 'uncertain', reason: 'numbering-changed', paragraphs: 0 });
    expect(objects[0]!.Format.Alignment).toBe(0);
  });

  it('counts a level that does not take the font without failing the apply', async () => {
    const lists = listLevels({ frozen: true });
    const { runtime } = fakeDocument([{ Text: '关于测试的通知\r' }, { Text: '总体安排\r', list: '一、' }], { lists });
    expect(await applyDesktopLayout(runtime, quick)).toMatchObject({ status: 'applied', numberFonts: { written: 0, failed: 1 } });
  });

  it('applies bold rules, table caption, and attachment hanging indents accurately', async () => {
    const doc: FakePara[] = [
      { Text: '关于测试的通知\r' },
      { Text: '\r' },
      { Text: '一、一级标题\r' },
      { Text: '1.三级标题\r' },
      { Text: '表1：指标明细\r' },
      { Text: '附件：1.实施方案\r' },
      { Text: '2.工作台账\r' },
      { Text: '1.5亿元资金用于建设。\r' },
    ];
    const { runtime, objects } = fakeDocument(doc);
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.status).toBe('applied');
    expect(objects[2]!.Range.Font).toMatchObject({ NameFarEast: '黑体', Bold: false });
    expect(objects[3]!.Range.Font).toMatchObject({ NameFarEast: '仿宋_GB2312', Bold: true });
    expect(objects[4]!.Format).toMatchObject({ Alignment: 1, CharacterUnitFirstLineIndent: 0, FirstLineIndent: 0 });
    expect(objects[5]!.Format).toMatchObject({ Alignment: 3, CharacterUnitLeftIndent: 0, CharacterUnitFirstLineIndent: 0, LeftIndent: 6 * 16, FirstLineIndent: -4 * 16 });
    expect(objects[6]!.Format).toMatchObject({ Alignment: 3, CharacterUnitLeftIndent: 0, CharacterUnitFirstLineIndent: 0, LeftIndent: 6 * 16, FirstLineIndent: -1 * 16 });
    // Decimal-leading body paragraph must not be treated as an attachment item.
    expect(objects[7]!.Format).toMatchObject({ Alignment: 3, CharacterUnitFirstLineIndent: 2 });
  });

  it('excludes date/note/recipient/closing lines from title classification (A-13 #2)', () => {
    expect(classifyForApply([input('2026年10月19日')])).toEqual([{ kind: 'date', rightChars: 4 }]);
    expect(classifyForApply([input('联系人：张三')])).toEqual([{ kind: 'note' }]);
    expect(classifyForApply([input('各部门：')])).toEqual([{ kind: 'body' }]);
    expect(classifyForApply([input('特此通知。')])).toEqual([{ kind: 'body' }]);
  });

  it('sets non-black Font.Color to 0 while leaving auto (-16777216) and black untouched', async () => {
    const doc: FakePara[] = [
      { Text: '关于测试的通知\r' },
      { Text: '正文红字。\r' },
      { Text: '正文自动。\r' },
    ];
    const { runtime, objects } = fakeDocument(doc);
    (objects[0]!.Range.Font as Record<string, unknown>).Color = 0;
    (objects[1]!.Range.Font as Record<string, unknown>).Color = 0x0000ff;
    (objects[2]!.Range.Font as Record<string, unknown>).Color = -16777216;
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.status).toBe('applied');
    expect(objects[0]!.Range.Font.Color).toBe(0);
    expect(objects[1]!.Range.Font.Color).toBe(0);
    expect(objects[2]!.Range.Font.Color).toBe(-16777216);
  });

  it('skips paragraphs with ContentControls in writeOne and flush (A-07)', async () => {
    const doc: FakePara[] = [
      { Text: '关于测试的通知\r' },
      { Text: '正文一。\r' },
      { Text: '控件段落。\r' },
      { Text: '正文三。\r' },
    ];
    const { runtime, objects } = fakeDocument(doc, { positions: true });
    (objects[2]!.Range as Record<string, unknown>).ContentControls = { Count: 1 };
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', skipped: { contentControl: 1 } });
    expect(objects[2]!.Range.Font.NameFarEast).toBe('宋体');
    expect(objects[1]!.Range.Font.NameFarEast).toBe('仿宋_GB2312');
    expect(objects[3]!.Range.Font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('skips text phase when TrackRevisions is on and a join-next paragraph also has an edit', async () => {
    const doc: FakePara[] = [
      { Text: '关于测试的通知\r' },
      { Text: '附件：\r' },
      { Text: '1.实施方案\r' },
    ];
    const { runtime, objects } = fakeDocument(doc, { positions: true });
    const appDoc = runtime.WpsApplication().ActiveDocument as unknown as Record<string, unknown>;
    appDoc.TrackRevisions = true;
    // Simulate a gap between end of paragraph 2 and start of paragraph 3.
    const r1 = objects[1]!.Range as Record<string, unknown>;
    const r2 = objects[2]!.Range as Record<string, unknown>;
    r2.Start = Number(r1.End) + 2;
    r2.End = Number(r2.Start) + objects[2]!.Range.Text.length;
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', text: { status: 'skipped', reason: 'structure' } });
  });
});
