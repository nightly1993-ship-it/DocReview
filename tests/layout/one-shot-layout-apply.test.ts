import { describe, expect, it, vi } from 'vitest';

import type { LayoutValues } from '../../src/layout/values';
import { createFakeWpsApi } from '../../src/testing/wps/fake-wps-api';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

function runWith(api: unknown): Promise<Awaited<ReturnType<typeof executeOneShotLayoutApply>>> {
  const runtime = globalThis as { WPSOpenApi?: unknown };
  const previous = runtime.WPSOpenApi;
  runtime.WPSOpenApi = api;
  return executeOneShotLayoutApply().finally(() => {
    if (previous === undefined) delete runtime.WPSOpenApi;
    else runtime.WPSOpenApi = previous;
  });
}

async function fakeParagraphFormat(api: unknown): Promise<unknown> {
  const application = (api as { Application: Record<string, unknown> }).Application;
  const document = await application.ActiveDocument;
  const content = await (document as Record<string, unknown>).Content;
  const paragraphs = await (content as Record<string, unknown>).Paragraphs;
  const paragraph = await (paragraphs as { Item: (index: number) => unknown }).Item(1);
  const range = await (paragraph as Record<string, unknown>).Range;
  return await (range as Record<string, unknown>).ParagraphFormat;
}

async function fakeValue(holder: unknown, property: string): Promise<unknown> {
  return await (holder as Record<string, unknown>)[property];
}

function makeApi(
  text: string,
  font: Record<string, unknown>,
  paragraphFormat: Record<string, unknown>,
  extras: Record<string, unknown> = {},
) {
  const range = { Text: text, Start: 0, End: text.length, Font: font, ParagraphFormat: paragraphFormat };
  return {
    Application: {
      ActiveDocument: {
        Content: {
          Paragraphs: {
            Count: 1,
            Item: () => ({ Range: range }),
          },
        },
        ...extras,
      },
    },
  };
}

describe('executeOneShotLayoutApply', () => {
  it('handles promise-valued paragraph collections without losing the live range', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const range = {
      Text: '现将有关事项通知如下',
      Start: 0,
      End: '现将有关事项通知如下'.length,
      Font: font,
      ParagraphFormat: paragraphFormat,
    };
    const api = {
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: Promise.resolve({
              Count: Promise.resolve(1),
              Item: () => Promise.resolve({ Range: Promise.resolve(range) }),
            }),
          },
        },
      },
    };
    expect(await runWith(api)).toMatchObject({ ok: true, applied: 1 });
    expect(font.NameFarEast).toBe('方正小标宋简体');
    expect(font.Size).toBe(22);
    expect(paragraphFormat.Alignment).toBe(1);
  });

  it('keeps walking Item(i) when Paragraphs.Count undercounts', async () => {
    const paragraphs = [
      {
        Range: {
          Text: '关于印发工作方案的通知',
          Start: 0,
          End: 10,
          Font: {},
          ParagraphFormat: {},
        },
      },
      {
        Range: {
          Text: '第一章 总则',
          Start: 10,
          End: 16,
          Font: {},
          ParagraphFormat: {},
        },
      },
      {
        Range: {
          Text: '第二章 职责',
          Start: 16,
          End: 22,
          Font: {},
          ParagraphFormat: {},
        },
      },
    ];
    const api = {
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 1,
              Item: (index: number) => paragraphs[index - 1],
            },
          },
        },
      },
    };
    expect(await runWith(api)).toMatchObject({ ok: true, applied: 3 });
  });

  it('stops the walk at the 10000-paragraph safety cap when Item never misses', async () => {
    // Audit A-05: LAYOUT_PARAGRAPH_SAFETY_CAP had no test.
    let highest = 0;
    const api = {
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 3,
              // A fresh holder without a Range each time: never a miss, never a repeat.
              Item: (index: number) => { highest = Math.max(highest, index); return {}; },
            },
          },
        },
      },
    };
    expect(await runWith(api)).toMatchObject({ ok: true, applied: 0 });
    expect(highest).toBe(10000);
  });

  it('defers pure-format settles to every third paragraph and at the end', async () => {
    const api = createFakeWpsApi({
      paragraphs: [
        { text: '一、总体要求' },
        { text: '现将有关事项通知如下' },
        { text: '二、主要任务' },
        { text: '按照要求推进各项工作。' },
        { text: '三、工作要求' },
        { text: '特此通知。' },
      ],
    }) as { Application: Record<string, unknown> };
    const whenStacksEmpty = vi.fn();
    api.Application.WhenStacksEmpty = whenStacksEmpty;
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({ ok: true, applied: 6 });
      // 6 targeted paragraphs: flush after the 3rd and after the 6th; the
      // final flush is a no-op because the batch is already empty.
      expect(whenStacksEmpty).toHaveBeenCalledTimes(2);
      expect(result.ok && result.performance?.settleCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes a partial batch once when the walk ends below three paragraphs', async () => {
    const api = createFakeWpsApi({
      paragraphs: [{ text: '一、总体要求' }, { text: '现将有关事项通知如下' }],
    }) as { Application: Record<string, unknown> };
    const whenStacksEmpty = vi.fn();
    api.Application.WhenStacksEmpty = whenStacksEmpty;
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      expect(await resultPromise).toMatchObject({ ok: true, applied: 2 });
      expect(whenStacksEmpty).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues after a hanging WPS command-stack barrier times out', async () => {
    const api = createFakeWpsApi({
      paragraphs: [{ text: '现将有关事项通知如下' }],
    }) as { Application: Record<string, unknown> };
    const whenStacksEmpty = vi.fn(() => new Promise<void>(() => undefined));
    api.Application.WhenStacksEmpty = whenStacksEmpty;
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({ ok: true, applied: 1 });
      expect(whenStacksEmpty).toHaveBeenCalledTimes(1);
      expect(result.ok && result.performance?.settleTimeouts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies title font, spacing, and centered alignment to the first non-ordinal paragraph', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      WidowControl: true,
      SpaceBeforeAuto: 1, SpaceAfterAuto: 1, LineUnitBefore: 1,
      LineUnitAfter: 1, SpaceBefore: 13, SpaceAfter: 13, Spacing: 5,
    };
    const result = await runWith(makeApi('现将有关事项通知如下', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(font).toMatchObject({
      Name: '方正小标宋简体',
      NameFarEast: '方正小标宋简体',
      Size: 22,
      Spacing: 0,
      Scaling: 100,
    });
    expect(paragraphFormat).toMatchObject({
      CharacterUnitFirstLineIndent: 0,
      Alignment: 1,
      LineSpacing: 28,
      SpaceBeforeAuto: 0,
      SpaceAfterAuto: 0,
      LineUnitBefore: 0,
      LineUnitAfter: 0,
      SpaceBefore: 0,
      SpaceAfter: 0,
      Spacing: 0,
      WidowControl: false,
    });
  });

  it('recognizes a centered 2号 title before applying title style', async () => {
    const font: Record<string, unknown> = {
      NameFarEast: '方正小标宋简体',
      Size: 22,
    };
    const paragraphFormat: Record<string, unknown> = { Alignment: 1 };
    const result = await runWith(makeApi('关于印发工作方案的通知', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(font).toMatchObject({ Name: '方正小标宋简体', NameFarEast: '方正小标宋简体', Size: 22 });
    expect(paragraphFormat).toMatchObject({ Alignment: 1, CharacterUnitFirstLineIndent: 0, LineSpacing: 28 });
  });

  it('applies h1 black font and justify alignment', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const result = await runWith(makeApi('一、总体要求', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(font.Name).toBe('黑体');
    expect(font.NameFarEast).toBe('黑体');
    expect(font.Size).toBe(16);
    expect(paragraphFormat.Alignment).toBe(3);
    expect(paragraphFormat.CharacterUnitFirstLineIndent).toBe(2);
  });

  it('uses fixed-line method while assigning alignment property when the method exists', async () => {
    const setAlignment = vi.fn();
    const setFixedLineSpacing = vi.fn();
    const typesetToPage = vi.fn();
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      SetAlignment: setAlignment,
      SetFixedLineSpacing: setFixedLineSpacing,
    };
    const result = await runWith(
      makeApi('一、总体要求', font, paragraphFormat, { TypesetToPage: typesetToPage }),
    );

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(setAlignment).toHaveBeenCalledTimes(1);
    expect(setAlignment).toHaveBeenCalledWith(4);
    expect(setFixedLineSpacing).toHaveBeenCalledTimes(1);
    expect(setFixedLineSpacing).toHaveBeenCalledWith(28, 0);
    expect(result).toMatchObject({
      counts: {
        total: 1,
        alignment: { success: 1, propLive: 1, propSnap: 0, propBoth: 0 },
        lineSpacing: { success: 1, spacingObj: 0, spacingRule: 0, spacingPositional: 1 },
        firstLineIndent: { success: 1 },
        font: { success: 1 },
      },
    });
    expect(paragraphFormat.Alignment).toBeUndefined();
    expect(paragraphFormat).not.toHaveProperty('LineSpacing');
    expect(typesetToPage).not.toHaveBeenCalled();
  });

  it('calls SetSpaceBefore/SetSpaceAfter with 0 instead of assigning the properties', async () => {
    const setSpaceBefore = vi.fn();
    const setSpaceAfter = vi.fn();
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      SetSpaceBefore: setSpaceBefore,
      SetSpaceAfter: setSpaceAfter,
    };
    const result = await runWith(makeApi('现将有关事项通知如下', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(setSpaceBefore).toHaveBeenCalledTimes(1);
    expect(setSpaceBefore).toHaveBeenCalledWith(0);
    expect(setSpaceAfter).toHaveBeenCalledTimes(1);
    expect(setSpaceAfter).toHaveBeenCalledWith(0);
    expect(paragraphFormat).not.toHaveProperty('SpaceBefore');
    expect(paragraphFormat).not.toHaveProperty('SpaceAfter');
  });

  it.each([false, { ok: false }, { success: false }])('does not treat a rejected spacing signature (%j) as success', async (rejected) => {
    const format: Record<string, unknown> = { SpaceBefore: 5, SpaceAfter: 5 };
    const before = vi.fn((value: number, unit?: number) => {
      if (unit === undefined) return rejected;
      format.SpaceBefore = value;
      return true;
    });
    const after = vi.fn((value: number, unit?: number) => {
      if (unit === undefined) return Promise.resolve(rejected);
      format.SpaceAfter = value;
      return Promise.resolve(true);
    });
    format.SetSpaceBefore = before;
    format.SetSpaceAfter = after;
    const result = await runWith(makeApi('一、总体要求', {}, format));
    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(before.mock.calls).toEqual([[0], [0, 0]]);
    expect(after.mock.calls).toEqual([[0], [0, 0]]);
    expect(format.SpaceBefore).toBe(0);
    expect(format.SpaceAfter).toBe(0);
    expect(format.LineSpacing).toBe(28);
    expect(format.CharacterUnitFirstLineIndent).toBe(2);
  });

  it('uses the existing point property when a no-op command leaves readable 5pt spacing', async () => {
    const format: Record<string, unknown> = {
      SpaceBefore: 5, SpaceAfter: 5,
      SetSpaceBefore: vi.fn(), SetSpaceAfter: vi.fn(),
    };
    await runWith(makeApi('一、总体要求', {}, format));
    expect(format.SpaceBefore).toBe(0);
    expect(format.SpaceAfter).toBe(0);
    expect(format.SetSpaceBefore).toHaveBeenCalledTimes(1);
    expect(format.SetSpaceAfter).toHaveBeenCalledTimes(1);
  });

  it('falls back to the point property when all command signatures explicitly reject', async () => {
    const format: Record<string, unknown> = {
      SpaceBefore: 5, SpaceAfter: 5,
      SetSpaceBefore: vi.fn(() => false), SetSpaceAfter: vi.fn(() => false),
    };
    await runWith(makeApi('一、总体要求', {}, format));
    expect(format.SpaceBefore).toBe(0);
    expect(format.SpaceAfter).toBe(0);
    expect(format.SetSpaceBefore).toHaveBeenCalledTimes(3);
  });

  it('calls SpaceBefore/SpaceAfter as functions when no Set* method exists', async () => {
    const spaceBefore = vi.fn();
    const spaceAfter = vi.fn();
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      SpaceBefore: spaceBefore,
      SpaceAfter: spaceAfter,
    };
    const result = await runWith(makeApi('一、总体要求', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(spaceBefore).toHaveBeenCalledTimes(1);
    expect(spaceBefore).toHaveBeenCalledWith(0);
    expect(spaceAfter).toHaveBeenCalledTimes(1);
    expect(spaceAfter).toHaveBeenCalledWith(0);
  });

  it('never calls CloseUp/OpenUp/OpenOrCloseUp/Reset and falls back to 0 磅 properties', async () => {
    const closeUp = vi.fn();
    const openUp = vi.fn();
    const openOrCloseUp = vi.fn();
    const reset = vi.fn();
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      CloseUp: closeUp,
      OpenUp: openUp,
      OpenOrCloseUp: openOrCloseUp,
      Reset: reset,
      SpaceBefore: 5,
      SpaceAfter: 5,
    };
    const result = await runWith(makeApi('现将有关事项通知如下', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(closeUp).not.toHaveBeenCalled();
    expect(openUp).not.toHaveBeenCalled();
    expect(openOrCloseUp).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(paragraphFormat.SpaceBefore).toBe(0);
    expect(paragraphFormat.SpaceAfter).toBe(0);
  });

  it('records a snapshot-only alignment property assignment when no live proxy exists', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const range = {
      Text: '一、总体要求',
      Start: 0,
      End: '一、总体要求'.length,
      Font: font,
      ParagraphFormat: Promise.resolve(paragraphFormat),
    };
    const api = {
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 1,
              Item: () => ({ Range: Promise.resolve(range) }),
            },
          },
        },
      },
    };

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: {
        alignment: { success: 1, propLive: 0, propSnap: 1, propBoth: 0 },
      },
    });
    expect(paragraphFormat.Alignment).toBe(3);
  });

  it('assigns alignment through both fake ParagraphFormat layers', async () => {
    const paragraph = {
      text: '一、总体要求',
      alignment: 2,
      alignmentAssignments: [] as { layer: 'live' | 'snapshot'; value: unknown }[],
      paragraphFormatAssignments: [] as {
        layer: 'live' | 'snapshot';
        property: string;
        value: unknown;
      }[],
      alignmentSetter: 'alignment-object' as const,
      lineSpacingSetter: 'value-object' as const,
    };
    const api = createFakeWpsApi({ paragraphs: [paragraph] });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: {
        total: 1,
        alignment: { success: 1, propLive: 0, propSnap: 0, propBoth: 1 },
        lineSpacing: { success: 1, spacingObj: 1, spacingRule: 0, spacingPositional: 0 },
      },
    });
    expect(paragraph.alignmentAssignments).toEqual([
      { layer: 'live', value: 3 },
      { layer: 'snapshot', value: 3 },
    ]);
    expect(paragraph.paragraphFormatAssignments.map(({ layer, property }) => `${layer}:${property}`)).toEqual([
      'live:CharacterUnitFirstLineIndent',
      'live:SetFixedLineSpacing',
      'live:SpaceBeforeAuto',
      'live:SpaceAfterAuto',
      'live:LineUnitBefore',
      'live:LineUnitAfter',
      'live:SpaceBefore',
      'live:SpaceAfter',
      'live:Spacing',
      'live:WidowControl',
      'snapshot:SetFixedLineSpacing',
      'snapshot:SpaceBeforeAuto',
      'snapshot:SpaceAfterAuto',
      'snapshot:LineUnitBefore',
      'snapshot:LineUnitAfter',
      'snapshot:SpaceBefore',
      'snapshot:SpaceAfter',
      'snapshot:Spacing',
      'snapshot:WidowControl',
      'live:Alignment',
      'snapshot:Alignment',
    ]);
    const paragraphFormat = await fakeParagraphFormat(api);
    expect(await fakeValue(paragraphFormat, 'Alignment')).toBe(3);
    expect(await fakeValue(paragraphFormat, 'LineSpacing')).toBe(28);
  });

  it('zeros 段前段后 through auto, line-unit, and point properties on every layer', async () => {
    const paragraph = {
      text: '一、总体要求',
      paragraphFormatAssignments: [] as {
        layer: 'live' | 'snapshot';
        property: string;
        value: unknown;
      }[],
    };
    const api = createFakeWpsApi({ paragraphs: [paragraph] });

    const result = await runWith(api);

    expect(result).toMatchObject({ ok: true, applied: 1 });
    const spacingWrites = paragraph.paragraphFormatAssignments.filter(
      ({ property }) =>
        property === 'SpaceBeforeAuto' ||
        property === 'SpaceAfterAuto' ||
        property === 'LineUnitBefore' ||
        property === 'LineUnitAfter' ||
        property === 'SpaceBefore' ||
        property === 'SpaceAfter',
    );
    expect(spacingWrites).toEqual([
      { layer: 'live', property: 'SpaceBeforeAuto', value: 0 },
      { layer: 'live', property: 'SpaceAfterAuto', value: 0 },
      { layer: 'live', property: 'LineUnitBefore', value: 0 },
      { layer: 'live', property: 'LineUnitAfter', value: 0 },
      { layer: 'live', property: 'SpaceBefore', value: 0 },
      { layer: 'live', property: 'SpaceAfter', value: 0 },
      { layer: 'snapshot', property: 'SpaceBeforeAuto', value: 0 },
      { layer: 'snapshot', property: 'SpaceAfterAuto', value: 0 },
      { layer: 'snapshot', property: 'LineUnitBefore', value: 0 },
      { layer: 'snapshot', property: 'LineUnitAfter', value: 0 },
      { layer: 'snapshot', property: 'SpaceBefore', value: 0 },
      { layer: 'snapshot', property: 'SpaceAfter', value: 0 },
    ]);
  });

  it('keeps the Selection alignment channel disabled after the real-OA regression', async () => {
    // 2026-08-31: enabling the Selection path regressed stable font/indent
    // writes (command-queue overload) without landing alignment. The channel
    // stays wired but must stay off until a future OA/WPS change is verified.
    const selectionRanges: { start: number; end: number }[] = [];
    const title = {
      text: '关于印发工作方案的通知',
      alignment: 2,
      alignmentAssignments: [] as { layer: 'live' | 'snapshot'; value: unknown }[],
      selectionAlignmentAssignments: [] as { layer: 'live' | 'snapshot'; value: unknown }[],
    };
    const body = {
      text: '现将有关事项通知如下',
      alignment: 0,
      alignmentAssignments: [] as { layer: 'live' | 'snapshot'; value: unknown }[],
      selectionAlignmentAssignments: [] as { layer: 'live' | 'snapshot'; value: unknown }[],
    };
    const result = await runWith(
      createFakeWpsApi({
        selection: true,
        selectionRanges,
        formatOnDocRange: true,
        paragraphs: [title, body],
      }),
    );

    expect(result).toMatchObject({
      ok: true,
      applied: 2,
      counts: {
        total: 2,
        alignment: {
          success: 2,
          propLive: 0,
          propSnap: 0,
          propBoth: 2,
          selProp: 0,
        },
      },
    });
    expect(selectionRanges).toEqual([]);
    expect(title.selectionAlignmentAssignments).toEqual([]);
    expect(body.selectionAlignmentAssignments).toEqual([]);
    expect(result.ok && result.summary).toContain('对齐:2/2（both:2）');
  });

  it('skips Selection alignment when Range.Select fails without aborting apply', async () => {
    const selectionRanges: { start: number; end: number }[] = [];
    const paragraph = { text: '一、总体要求', alignment: 2 };
    const result = await runWith(
      createFakeWpsApi({
        selection: true,
        selectionRanges,
        selectionSelectFails: true,
        paragraphs: [paragraph],
      }),
    );

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(result.ok && result.counts?.alignment.selProp).toBe(0);
    expect(selectionRanges).toEqual([]);
  });

  it('keeps alignment as the final write on both paragraph-format layers', async () => {
    const writes: {
      layer: 'live' | 'snapshot';
      property: string;
      value: unknown;
    }[] = [];
    const api = createFakeWpsApi({
      paragraphs: [
        {
          text: '一、总体要求',
          paragraphFormatAssignments: writes,
          lineSpacingSetter: 'value-object',
        },
      ],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: { alignment: { success: 1, propBoth: 1 } },
    });
    const alignmentIndices = writes
      .map(({ property }, index) => (property === 'Alignment' ? index : -1))
      .filter((index) => index >= 0);
    const otherIndices = writes
      .map(({ property }, index) => (property !== 'Alignment' ? index : -1))
      .filter((index) => index >= 0);
    expect(alignmentIndices).toEqual([writes.length - 2, writes.length - 1]);
    expect(Math.min(...alignmentIndices)).toBeGreaterThan(Math.max(...otherIndices));
    expect(writes.slice(-2).map(({ layer, property }) => `${layer}:${property}`)).toEqual([
      'live:Alignment',
      'snapshot:Alignment',
    ]);
  });

  it('records line-spacing failure when the host rejects both dictionary forms', async () => {
    const api = createFakeWpsApi({
      paragraphs: [
        {
          text: '一、总体要求',
          alignment: 2,
          alignmentSetter: 'value-object',
          lineSpacingSetter: 'value-rule-object',
        },
      ],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: {
        alignment: { success: 1, propLive: 0, propSnap: 0, propBoth: 1 },
        lineSpacing: { success: 0, spacingObj: 0, spacingRule: 0, spacingPositional: 0 },
      },
    });
    const paragraphFormat = await fakeParagraphFormat(api);
    expect(await fakeValue(paragraphFormat, 'Alignment')).toBe(3);
    expect(await fakeValue(paragraphFormat, 'LineSpacing')).toBeUndefined();
    expect(await fakeValue(paragraphFormat, 'LineSpacingRule')).toBeUndefined();
  });

  it('keeps the positional fixed-line variant without calling SetAlignment', async () => {
    const api = createFakeWpsApi({
      paragraphs: [
        {
          text: '一、总体要求',
          alignment: 2,
          alignmentSetter: 'positional',
          lineSpacingSetter: 'positional',
        },
      ],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: {
        alignment: { success: 1, propLive: 0, propSnap: 0, propBoth: 1 },
        lineSpacing: { success: 1, spacingObj: 0, spacingRule: 0, spacingPositional: 1 },
      },
    });
    const paragraphFormat = await fakeParagraphFormat(api);
    expect(await fakeValue(paragraphFormat, 'Alignment')).toBe(4);
    expect(await fakeValue(paragraphFormat, 'LineSpacing')).toBe(28);
    expect(await fakeValue(paragraphFormat, 'LineSpacingRule')).toBe(0);
  });

  it('counts each targeted paragraph once and keeps the legacy property path', async () => {
    const api = createFakeWpsApi({
      paragraphs: [
        {
          text: '一、总体要求',
          alignmentSetter: 'alignment-object',
          lineSpacingSetter: 'value-object',
        },
        { text: '现将有关事项通知如下' },
      ],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 2,
      counts: {
        total: 2,
        alignment: { success: 1, propLive: 0, propSnap: 0, propBoth: 1 },
        lineSpacing: { success: 1, spacingObj: 1, spacingRule: 0, spacingPositional: 0 },
        firstLineIndent: { success: 1 },
        font: { success: 0 },
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const summary = result.summary;
      expect(summary).toBeDefined();
      if (summary !== undefined) {
        expect(summary.length).toBeLessThanOrEqual(120);
        expect(summary).toContain('对齐:1/2');
        expect(summary).toContain('both:1');
      }
    }
  });

  it('keeps alignment property writes independent from a rejected command method', async () => {
    const setAlignment = vi.fn(() => {
      throw new Error('alignment rejected');
    });
    const setFixedLineSpacing = vi.fn(() => {
      throw new Error('spacing rejected');
    });
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {
      SetAlignment: setAlignment,
      SetFixedLineSpacing: setFixedLineSpacing,
    };
    const result = await runWith(
      makeApi('一、总体要求', font, paragraphFormat),
    );

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: {
        total: 1,
        alignment: { success: 1, propLive: 1, propSnap: 0, propBoth: 0 },
        lineSpacing: { success: 0, spacingObj: 0, spacingRule: 0, spacingPositional: 0 },
      },
    });
    expect(setAlignment).toHaveBeenCalledTimes(1);
    expect(setAlignment).toHaveBeenCalledWith(4);
    expect(setFixedLineSpacing).toHaveBeenCalledTimes(2);
    expect(paragraphFormat.Alignment).toBe(3);
    expect(paragraphFormat).not.toHaveProperty('LineSpacing');
  });

  it('skips empty text without assigning any format', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const result = await runWith(makeApi(' \r', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 0 });
    expect(font).toEqual({});
    expect(paragraphFormat).toEqual({});
  });

  it('writes through live Font and ParagraphFormat proxies before their empty await snapshots', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    Object.defineProperty(font, 'then', {
      value: (resolve: (value: unknown) => void) => resolve({}),
    });
    Object.defineProperty(paragraphFormat, 'then', {
      value: (resolve: (value: unknown) => void) => resolve({}),
    });
    const result = await runWith(makeApi('现将有关事项通知如下', font, paragraphFormat));

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(font.NameFarEast).toBe('方正小标宋简体');
    expect(paragraphFormat.Alignment).toBe(1);
  });

  it('uses ActiveDocument.Range(start,end) when the paragraph range has no format holder', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const documentRange = vi.fn(() => ({ Font: font, ParagraphFormat: paragraphFormat }));
    const api = makeApi('现将有关事项通知如下', {}, {}, { Range: documentRange });
    const paragraphRange = (api as {
      Application: {
        ActiveDocument: {
          Content: { Paragraphs: { Item: () => { Range: Record<string, unknown> } } };
        };
      };
    }).Application.ActiveDocument.Content.Paragraphs.Item().Range;
    delete paragraphRange.Font;
    delete paragraphRange.ParagraphFormat;

    const result = await runWith(api);

    expect(result).toMatchObject({ ok: true, applied: 1 });
    expect(documentRange).toHaveBeenCalledWith(0, '现将有关事项通知如下'.length);
    expect(font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
    expect(paragraphFormat.Alignment).toBe(1);
    expect(result.ok && result.performance?.fallbackPasses).toBe(1);
  });

  it('falls back to the resolved document Range when the live Range method throws', async () => {
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    let liveRangeCalls = 0;
    let snapshotRangeCalls = 0;
    const snapshotDocument: Record<string, unknown> = {
      Range: (start: number, end: number) => {
        snapshotRangeCalls += 1;
        return {
          Text: '现将有关事项通知如下',
          Start: start,
          End: end,
          Font: font,
          ParagraphFormat: paragraphFormat,
        };
      },
    };
    const liveDocument: Record<string, unknown> = {
      Content: {
        Paragraphs: {
          Count: 1,
          Item: () => ({
            Range: { Text: '现将有关事项通知如下', Start: 0, End: 10 },
          }),
        },
      },
      Range: () => {
        liveRangeCalls += 1;
        throw new Error('live Range rejected');
      },
    };
    Object.defineProperty(liveDocument, 'then', {
      value: (resolve: (value: unknown) => void) => {
        resolve(snapshotDocument);
      },
      enumerable: false,
    });

    const result = await runWith({
      Application: { ActiveDocument: liveDocument },
    });

    expect(result).toMatchObject({
      ok: true,
      applied: 1,
      counts: { font: { success: 1 } },
    });
    // live Range 抛错后仍尝试 resolved 文档；owner 只在真正构造出有效
    // Range 后缓存，同一段只调一次 snapshot Range。
    expect(liveRangeCalls).toBe(1);
    expect(snapshotRangeCalls).toBe(1);
    expect(font.NameFarEast).toBe('方正小标宋简体');
    expect(font.Size).toBe(22);
    expect(paragraphFormat.Alignment).toBe(1);
    expect(result.ok && result.performance?.fallbackPasses).toBe(1);
  });

  it('writes and verifies GB/T 9704 margins on the first section before paragraphs', async () => {
    const assignments: { property: keyof LayoutValues; value: unknown }[] = [];
    const api = createFakeWpsApi({
      sectionsPageSetup: {
        pageWidth: 793.7,
        topMargin: 20,
        bottomMargin: 20,
        leftMargin: 20,
        rightMargin: 20,
      },
      pageSetup: { pageWidth: 793.7, topMargin: 1, bottomMargin: 1, leftMargin: 1, rightMargin: 1 },
      pageSetupAssignments: assignments,
      paragraphs: [{ text: '一、总体要求' }],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      counts: { pageMargins: { success: 4, mismatch: 0, skipped: 0 } },
    });
    expect(assignments).toHaveLength(8);
    expect(assignments.map(({ property }) => property)).toEqual([
      'topMargin', 'topMargin', 'bottomMargin', 'bottomMargin',
      'leftMargin', 'leftMargin', 'rightMargin', 'rightMargin',
    ]);
    expect(result.ok && result.summary).toContain('页边:4/4');
  });

  it('reports margin read-back mismatches instead of claiming success', async () => {
    const api = createFakeWpsApi({
      pageSetup: {
        pageWidth: 793.7,
        topMargin: 20,
        bottomMargin: 20,
        leftMargin: 20,
        rightMargin: 20,
      },
      pageSetupReadback: {
        topMargin: 20,
        bottomMargin: 20,
        leftMargin: 20,
        rightMargin: 20,
      },
      paragraphs: [{ text: '一、总体要求' }],
    });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      counts: { pageMargins: { success: 0, mismatch: 4, skipped: 0 } },
    });
    expect(result.ok && result.summary).toContain('页边:0/4（偏差:4）');
  });

  it('marks page margins skipped when neither PageSetup path is exposed', async () => {
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [{ text: '一、总体要求' }] }),
    );

    expect(result).toMatchObject({
      ok: true,
      counts: { pageMargins: { success: 0, mismatch: 0, skipped: 4 } },
    });
    expect(result.ok && result.summary).toContain('页边:0/4（未检查:4）');
  });

  it('uses the first non-empty non-ordinal paragraph as the title', async () => {
    const empty = { text: '   \r' };
    const heading = {
      text: '一、总体要求',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
    };
    const title = {
      text: '关于印发工作方案的通知',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
    };
    const api = createFakeWpsApi({ paragraphs: [empty, heading, title] });

    const result = await runWith(api);

    expect(result).toMatchObject({
      ok: true,
      applied: 2,
      counts: { title: { detected: 1 } },
    });
    expect(heading.fontName).toBe('黑体');
    expect(title.fontName).toBe('方正小标宋简体');
    expect(title.size).toBe(22);
    expect(title.alignment).toBe(1);
  });

  it('keeps the addressee line flush left and still indents the body', async () => {
    const title = {
      text: '关于审议公司2025年度可持续发展报告事项的议题\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '公司董事会：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const body = {
      text: '为积极响应深圳市关于推动ESG体系建设的号召\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const notice = {
      text: '现将有关事项汇报如下：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, recipient, body, notice] }),
    );

    expect(result).toMatchObject({
      ok: true,
      applied: 4,
      counts: { title: { detected: 1 } },
    });
    expect(title.fontName).toBe('方正小标宋简体');
    expect(title.alignment).toBe(1);
    expect(title.firstLineIndent).toBe(0);
    expect(recipient.fontName).toBe('仿宋_GB2312');
    expect(recipient.alignment).toBe(3);
    expect(recipient.firstLineIndent).toBe(0);
    expect(body.firstLineIndent).toBe(2);
    expect(body.alignment).toBe(3);
    expect(notice.firstLineIndent).toBe(2);
    expect(notice.alignment).toBe(3);
  });

  it('treats other addressee lines the same as 公司董事会', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '市委办公室、市政府办公室：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const body = {
      text: '根据工作安排，现将有关事项通知如下。\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, recipient, body] }),
    );
    expect(result).toMatchObject({ ok: true, applied: 3 });
    expect(recipient.firstLineIndent).toBe(0);
    expect(recipient.alignment).toBe(3);
    expect(body.firstLineIndent).toBe(2);
  });

  it('still detects an addressee line when WPS appends a paragraph mark', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '各有关单位：\r\u0007',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const body = {
      text: '现将有关事项通知如下。\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, recipient, body] }),
    );
    expect(result).toMatchObject({ ok: true, applied: 3 });
    expect(recipient.firstLineIndent).toBe(0);
    expect(body.firstLineIndent).toBe(2);
  });

  it('formats a signature date line without calling alignment methods', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const date = {
      text: '2026年8月31日\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, date] }),
    );
    expect(result).toMatchObject({ ok: true, applied: 2 });
    expect(date.fontName).toBe('仿宋_GB2312');
    expect(date.firstLineIndent).toBe(0);
    expect(date.alignment).toBe(2);
  });

  it('still zeroes title and date indent via FirstLineIndent when the character-unit setter throws', async () => {
    // 回归基线：0 缩进目标（标题/日期）的 FirstLineIndent=0 补写不能放进
    // CharacterUnitFirstLineIndent 赋值成功的分支——字符缩进 setter 抛错
    // 但磅缩进可写时，标题/日期必须仍归零。
    let characterUnitAttempts = 0;
    const makeThrowingFormat = (): Record<string, unknown> => {
      let pointIndent = 32;
      const format: Record<string, unknown> = {};
      Object.defineProperty(format, 'CharacterUnitFirstLineIndent', {
        get: () => pointIndent,
        set: () => {
          characterUnitAttempts += 1;
          throw new Error('bridge rejects character-unit indent');
        },
      });
      Object.defineProperty(format, 'FirstLineIndent', {
        get: () => pointIndent,
        set: (value: unknown) => {
          if (value === 0) pointIndent = 0;
        },
      });
      return format;
    };
    const titleFormat = makeThrowingFormat();
    const dateFormat = makeThrowingFormat();
    const title = {
      Range: {
        Text: '关于做好年度工作的通知\r',
        Start: 0,
        End: 12,
        Font: {},
        ParagraphFormat: titleFormat,
      },
    };
    const date = {
      Range: {
        Text: '2026年8月31日\r',
        Start: 12,
        End: 22,
        Font: {},
        ParagraphFormat: dateFormat,
      },
    };
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 2,
              Item: (index: number) =>
                index === 1 ? title : index === 2 ? date : undefined,
            },
          },
        },
      },
    });
    expect(result).toMatchObject({ ok: true, applied: 2 });
    // setter 确实被调用并抛错（标题/日期各至少一次），磅缩进仍归零。
    expect(characterUnitAttempts).toBeGreaterThanOrEqual(2);
    expect(titleFormat.FirstLineIndent).toBe(0);
    expect(dateFormat.FirstLineIndent).toBe(0);
  });

  it('inserts one blank line between the title and the addressee', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '各有关单位：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, recipient] }),
    );
    expect(result).toMatchObject({ ok: true, applied: 2 });
    expect(title.text).toBe('关于做好年度工作的通知\r');
    expect(recipient.text.startsWith('\r')).toBe(true);
    expect(recipient.firstLineIndent).toBe(0);
  });

  it('does not insert a blank line when the title-addressee gap already exists', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const blank = { text: '\r' };
    const recipient = {
      text: '各有关单位：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, blank, recipient] }),
    );
    expect(result).toMatchObject({ ok: true, applied: 2 });
    expect(recipient.text).toBe('各有关单位：\r');
    expect(title.text).toBe('关于做好年度工作的通知\r');
  });

  it('preserves table paragraphs without guessing an unsupported table method', async () => {
    const autoFitCalls: unknown[] = [];
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const cell = {
      text: '表格内文字\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 12,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
      inTable: true,
    };
    const body = {
      text: '正文第一段内容较长一些。\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({
        paragraphs: [title, cell, body],
        tables: [{ autoFitCalls }],
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      applied: 2,
      counts: { total: 2, tables: { detected: 1, autofit: 0 } },
    });
    expect(cell.fontName).toBe('宋体');
    expect(cell.size).toBe(12);
    expect(cell.paragraphFormatAssignments).toEqual([]);
    expect(body.fontName).toBe('仿宋_GB2312');
    expect(autoFitCalls).toEqual([]);
    expect(result.ok && result.summary).toContain('表格:0/1');
  });

  it('deletes hidden leading spaces via Characters when Range.Text is trimmed', async () => {
    let stored = '　为积极响应号召\r';
    // Characters.Item(n): a live one-character range; deleting it removes that character.
    const character = (index: number) => ({
      get Text() {
        const char = stored.charAt(index - 1);
        return char === '\r' ? '' : char;
      },
      set Text(value: string) {
        if (value === '') stored = stored.slice(0, index - 1) + stored.slice(index);
      },
    });
    const font: Record<string, unknown> = {};
    const paragraphFormat: Record<string, unknown> = {};
    const range = {
      get Text() {
        return stored.replace(/^[\u3000 ]+/u, '');
      },
      Start: 0,
      End: 8,
      Font: font,
      ParagraphFormat: paragraphFormat,
      Characters: {
        Item: (index: number) => (index >= 1 && index <= stored.length ? character(index) : undefined),
      },
    };
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: { Count: 1, Item: () => ({ Range: range }) },
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 1, failed: 0 } },
    });
    expect(stored.startsWith('为')).toBe(true);
  });

  it('deletes guarded leading spaces before assigning indent', async () => {
    const writeLog: string[] = [];
    const paragraph = {
      text: '　 正文内容\r',
      writeLog,
      textWriteNoop: false,
      paragraphFormatAssignments: [],
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [paragraph] }),
    );
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 1, failed: 0 } },
    });
    expect(paragraph.text).toBe('正文内容\r');
    expect(writeLog.indexOf('Text')).toBeGreaterThanOrEqual(0);
    expect(writeLog.indexOf('Text')).toBeLessThan(
      writeLog.indexOf('CharacterUnitFirstLineIndent'),
    );
  });

  it('rewrites paragraph text to drop leading spaces when Start/End are unavailable', async () => {
    const paragraph = {
      text: '　　为积极响应号召\r',
      writeLog: [] as string[],
      textWriteNoop: false,
      paragraphFormatAssignments: [],
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [paragraph], omitRangeOffsets: true }),
    );
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 1, failed: 0 } },
    });
    expect(paragraph.text).toBe('为积极响应号召\r');
  });

  it('preserves host text changed inside the pre-write barrier (subrange path)', async () => {
    const body = {
      text: '　正文\r',
      writeLog: [] as string[],
      paragraphFormatAssignments: [],
    };
    const api = createFakeWpsApi({
      paragraphs: [{ text: '关于做好年度工作的通知\r' }, body],
    }) as { Application: Record<string, unknown> };
    api.Application.WhenStacksEmpty = vi.fn(async () => {
      body.text = '用户新增正文\r';
    });
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        counts: { leadingSpaces: { matched: 1, success: 0, failed: 1 } },
      });
      expect(body.text).toBe('用户新增正文\r');
      expect(body.writeLog).not.toContain('Text');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses the whole-paragraph rewrite when the text changes during the barrier', async () => {
    const body = {
      text: '　　为积极响应号召\r',
      writeLog: [] as string[],
      paragraphFormatAssignments: [],
    };
    const api = createFakeWpsApi({
      paragraphs: [{ text: '关于做好年度工作的通知\r' }, body],
      omitRangeOffsets: true,
    }) as { Application: Record<string, unknown> };
    api.Application.WhenStacksEmpty = vi.fn(async () => {
      body.text = '用户新增正文\r';
    });
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        counts: { leadingSpaces: { matched: 1, success: 0, failed: 1 } },
      });
      expect(body.text).toBe('用户新增正文\r');
      expect(body.writeLog).not.toContain('Text');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses the whole-paragraph rewrite when the post-barrier re-read is unreadable', async () => {
    let barrierSeen = false;
    let textWrites = 0;
    const title: Record<string, unknown> = {
      Text: '关于做好年度工作的通知\r',
      Start: 0,
      End: 11,
      Font: {},
      ParagraphFormat: {},
    };
    const body: Record<string, unknown> = {
      get Text() {
        if (barrierSeen) throw new Error('bridge detached after barrier');
        return '　　为积极响应号召\r';
      },
      set Text(_value: string) {
        textWrites += 1;
      },
      Start: 12,
      End: 22,
      Font: {},
      ParagraphFormat: {},
    };
    const api = {
      Application: {
        WhenStacksEmpty: () => {
          barrierSeen = true;
        },
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 2,
              Item: (index: number) => {
                const entry =
                  index === 1 ? title : index === 2 ? body : undefined;
                if (entry === undefined) {
                  throw new Error('paragraph index out of range');
                }
                return { Range: entry };
              },
            },
          },
        },
      },
    };
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        counts: { leadingSpaces: { matched: 1, success: 0, failed: 1 } },
      });
      expect(textWrites).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves host text changed inside the barrier during hidden-space deletion', async () => {
    let stored = '　为积极响应号召\r';
    let charWrites = 0;
    const first = {
      get Text() {
        const char = stored.charAt(0);
        return char === '\r' ? '' : char;
      },
      set Text(value: string) {
        charWrites += 1;
        if (value === '') stored = stored.slice(1);
      },
    };
    const title: Record<string, unknown> = {
      Text: '关于做好年度工作的通知\r',
      Start: 0,
      End: 11,
      Font: {},
      ParagraphFormat: {},
    };
    const body: Record<string, unknown> = {
      get Text() {
        return stored.replace(/^[\u3000 ]+/u, '');
      },
      Start: 12,
      End: 20,
      Font: {},
      ParagraphFormat: {},
      Characters: {
        Item: (index: number) => (index === 1 ? first : undefined),
      },
    };
    const api = {
      Application: {
        WhenStacksEmpty: () => {
          stored = '用户新增正文\r';
        },
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 2,
              Item: (index: number) => {
                const entry =
                  index === 1 ? title : index === 2 ? body : undefined;
                if (entry === undefined) {
                  throw new Error('paragraph index out of range');
                }
                return { Range: entry };
              },
            },
          },
        },
      },
    };
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        counts: { leadingSpaces: { matched: 0, success: 0, failed: 0 } },
      });
      expect(stored).toBe('用户新增正文\r');
      expect(charWrites).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not prepend the paragraph mark when the addressee text changes during the barrier', async () => {
    const recipient = {
      text: '各有关单位：\r',
      writeLog: [] as string[],
      paragraphFormatAssignments: [],
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
    };
    const api = createFakeWpsApi({
      paragraphs: [{ text: '关于做好年度工作的通知\r' }, recipient],
    }) as { Application: Record<string, unknown> };
    api.Application.WhenStacksEmpty = vi.fn(async () => {
      recipient.text = '各有关单位（变更）：\r';
    });
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        applied: 2,
        counts: { recipient: { detected: 1 } },
      });
      expect(recipient.text).toBe('各有关单位（变更）：\r');
      expect(recipient.writeLog).not.toContain('Text');
      // The new addressee was never selected for formatting.
      expect(recipient.firstLineIndent).toBe(2);
      expect(result).toMatchObject({ summary: expect.stringContaining('抬头空行:未调整') });
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes the pending format batch before every Text write (barrier)', async () => {
    const events: string[] = [];
    const api = createFakeWpsApi({
      paragraphs: [
        { text: '一、总体要求', writeLog: events, paragraphFormatAssignments: [] },
        { text: '　 正文内容\r', writeLog: events, paragraphFormatAssignments: [] },
        { text: '特此通知。', writeLog: events, paragraphFormatAssignments: [] },
      ],
    }) as { Application: Record<string, unknown> };
    api.Application.WhenStacksEmpty = vi.fn(() => void events.push('settle'));
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        counts: { leadingSpaces: { matched: 1, success: 1, failed: 0 } },
      });
      const textIndex = events.indexOf('Text');
      expect(textIndex).toBeGreaterThanOrEqual(0);
      // Barrier settle sits between the previous paragraph's format writes
      // and this paragraph's Text write; the post-write guard settle follows.
      expect(events.indexOf('settle')).toBeGreaterThan(-1);
      expect(events.indexOf('settle')).toBeLessThan(textIndex);
      expect(events[textIndex + 1]).toBe('settle');
      // End-of-walk flush is the last event; three settles in total.
      expect(events[events.length - 1]).toBe('settle');
      expect(events.filter((entry) => entry === 'settle')).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes the pending format batch at a skip boundary (empty paragraph)', async () => {
    const events: string[] = [];
    const api = createFakeWpsApi({
      paragraphs: [
        { text: '一、总体要求', writeLog: events, paragraphFormatAssignments: [] },
        { text: ' \r' },
        { text: '特此通知。', writeLog: events, paragraphFormatAssignments: [] },
      ],
    }) as { Application: Record<string, unknown> };
    api.Application.WhenStacksEmpty = vi.fn(() => void events.push('settle'));
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({ ok: true, applied: 2 });
      const firstIndent = events.indexOf('CharacterUnitFirstLineIndent');
      const lastIndent = events.lastIndexOf('CharacterUnitFirstLineIndent');
      const skipFlush = events.indexOf('settle');
      expect(firstIndent).toBeGreaterThan(-1);
      expect(lastIndent).toBeGreaterThan(firstIndent);
      // The skipped empty paragraph forces a flush before the next paragraph
      // writes, so no batch is carried across the skip boundary.
      expect(skipFlush).toBeGreaterThan(firstIndent);
      expect(skipFlush).toBeLessThan(lastIndent);
      expect(events[events.length - 1]).toBe('settle');
      expect(events.filter((entry) => entry === 'settle')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not construct the backup document range when the live range covers styles', async () => {
    const documentRange = vi.fn(() => ({
      Font: {},
      ParagraphFormat: {},
    }));
    const result = await runWith(
      makeApi('现将有关事项通知如下', {}, {}, { Range: documentRange }),
    );
    expect(result).toMatchObject({ ok: true, applied: 1 });
    // 活层覆盖样式时不做全量回退（stylePasses 仍为 1）；段距补写会探一次
    // 文档级 Range（与段落 Range 同偏移）并计入 fallbackPasses。
    expect(documentRange).toHaveBeenCalledTimes(1);
    expect(documentRange).toHaveBeenCalledWith(0, 10);
    expect(result.ok && result.performance?.fallbackPasses).toBe(1);
    expect(result.ok && result.performance?.stylePasses).toBe(1);
  });

  it('reports a bounded in-memory performance summary', async () => {
    const result = await runWith(makeApi('现将有关事项通知如下', {}, {}));
    expect(result.ok).toBe(true);
    if (result.ok && result.performance !== undefined) {
      for (const value of Object.values(result.performance)) {
        expect(Number.isSafeInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }
      expect(result.performance.totalMs).toBeGreaterThanOrEqual(
        result.performance.settleMs,
      );
      expect(result.performance.stylePasses).toBeGreaterThan(0);
      expect(result.performance.readMs).toBeGreaterThanOrEqual(0);
      expect(result.performance.writeMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('deletes more than four leading spaces and leading tabs', async () => {
    const tooLong = { text: '     正文\r' };
    const tabbed = { text: ' \t正文\r' };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [tooLong, tabbed], formatOnDocRange: true }),
    );

    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 2, success: 2, failed: 0 } },
    });
    expect(tooLong.text).toBe('正文\r');
    expect(tabbed.text).toBe('正文\r');
  });

  it('stops the apply when a leading-space write is accepted but cannot be confirmed', async () => {
    // Once a Text write is issued, an unchanged read-back is an unknown result:
    // no whole-paragraph rewrite and no further formatting (code review P1).
    const paragraph = {
      text: '  正文\r',
      textWriteNoop: true,
    };
    const next = { text: '下一段。\r', fontName: '宋体', nameFarEast: '宋体' };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [paragraph, next], formatOnDocRange: true }),
    );

    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'leading-spaces@1:s' });
    expect(paragraph.text).toBe('  正文\r');
    expect(next.nameFarEast).toBe('宋体');
  });

  it('counts a partly deleted hidden lead as not cleaned but still relocates before formatting', async () => {
    // Two hidden spaces: the first deletion is confirmed, then the bridge stops
    // answering for the first character, so the second pre-write check fails.
    let stored = '　　为积极响应号召\r';
    let version = 0;
    let deletions = 0;
    const character = (index: number) => ({
      get Text() {
        const char = stored.charAt(index - 1);
        return char === '\r' ? '' : char;
      },
      set Text(value: string) {
        if (value !== '') return;
        stored = stored.slice(0, index - 1) + stored.slice(index);
        deletions += 1;
        version += 1;
      },
    });
    // Each Range remembers the text version it was taken at; one taken before
    // the deletion must not receive the paragraph's style writes.
    const ranges: { version: number; font: Record<string, unknown> }[] = [];
    const makeRange = () => {
      const font: Record<string, unknown> = {};
      ranges.push({ version, font });
      return {
        get Text() { return stored.replace(/^[\u3000 ]+/u, ''); },
        Start: 0, End: 9, Font: font, ParagraphFormat: {},
        Characters: {
          Item: (index: number) => (index < 1 || index > stored.length || (index === 1 && deletions > 0)
            ? undefined : character(index)),
        },
      };
    };
    const result = await runWith({ Application: { ActiveDocument: {
      Content: { Paragraphs: { Count: 1, Item: () => ({ Range: makeRange() }) } },
    } } });
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 0, failed: 1 } },
    });
    expect(stored).toBe('　为积极响应号召\r');
    const styled = ranges.filter(range => Object.keys(range.font).length > 0);
    expect(styled.length).toBeGreaterThan(0);
    expect(styled.every(range => range.version === version)).toBe(true);
  });

  it('does not repeat a hidden leading space deletion that cannot be confirmed', async () => {
    const stored = '　为积极响应号召\r';
    let writes = 0;
    const character = (index: number) => ({
      get Text() { return stored.charAt(index - 1); },
      set Text(_value: string) { writes += 1; },
    });
    const range = {
      get Text() { return stored.replace(/^[\u3000 ]+/u, ''); },
      set Text(_value: string) { writes += 1; },
      Start: 0, End: 8, Font: {}, ParagraphFormat: {},
      Characters: { Item: (index: number) => (index >= 1 && index <= stored.length ? character(index) : undefined) },
    };
    const result = await runWith({ Application: { ActiveDocument: {
      Content: { Paragraphs: { Count: 1, Item: () => ({ Range: range }) } },
    } } });
    expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'leading-spaces@1:s' });
    expect(writes).toBe(1);
  });

  it('skips the whole-paragraph rewrite when the guard re-read throws', async () => {
    let textReads = 0;
    let textWrites = 0;
    const range: Record<string, unknown> = {
      get Text() {
        textReads += 1;
        if (textReads >= 2) throw new Error('bridge read failure');
        return '　　为积极响应号召\r';
      },
      set Text(_value: string) {
        textWrites += 1;
      },
      Font: {},
      ParagraphFormat: {},
    };
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: { Count: 1, Item: () => ({ Range: range }) },
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 0, failed: 1 } },
    });
    expect(textWrites).toBe(0);
  });

  it('still finds the addressee after 文号 and 公开属性 lines', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const docNumber = {
      text: '津政发〔2026〕12号\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const disclosure = {
      text: '（此件公开发布）\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '各有关单位：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const body = {
      text: '为落实通知要求\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({
        paragraphs: [title, docNumber, disclosure, recipient, body],
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      applied: 5,
      counts: { title: { detected: 1 }, recipient: { detected: 1 } },
    });
    expect(recipient.firstLineIndent).toBe(0);
    expect(recipient.alignment).toBe(3);
    expect(body.firstLineIndent).toBe(2);
    expect(body.alignment).toBe(3);
    expect(docNumber.firstLineIndent).toBe(2);
  });

  it('still formats colon body lines after the addressee is detected', async () => {
    const title = {
      text: '关于做好年度工作的通知\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const recipient = {
      text: '各有关单位：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 2,
      paragraphFormatAssignments: [],
    };
    const work = {
      text: '工作要求：\r',
      fontName: '宋体',
      nameFarEast: '宋体',
      size: 16,
      alignment: 0,
      firstLineIndent: 0,
      paragraphFormatAssignments: [],
    };
    const result = await runWith(
      createFakeWpsApi({ paragraphs: [title, recipient, work] }),
    );
    expect(result).toMatchObject({
      ok: true,
      applied: 3,
      counts: { recipient: { detected: 1 } },
    });
    expect(recipient.text.startsWith('\r')).toBe(true);
    expect(recipient.firstLineIndent).toBe(0);
    expect(work.fontName).toBe('仿宋_GB2312');
    expect(work.firstLineIndent).toBe(2);
  });

  it('skips only the reappeared addressee paragraph after the blank-line insert', async () => {
    const list: Array<Record<string, unknown>> = [];
    const title: Record<string, unknown> = {
      Text: '关于做好年度工作的通知\r',
      Start: 0,
      End: 11,
      Font: {},
      ParagraphFormat: {},
    };
    const oldRecipient: Record<string, unknown> = {
      Start: 12,
      End: 18,
      Font: {},
      ParagraphFormat: {},
    };
    let oldRecipientText = '各有关单位：\r';
    Object.defineProperty(oldRecipient, 'Text', {
      get: () => oldRecipientText,
      set: (value: string) => {
        oldRecipientText = value;
        if (value.startsWith('\r')) {
          // 真实 WPS 语义：段标插入后原主送段变空段，主送文字沉降为下一段。
          list.splice(
            1,
            1,
            { Text: '\r', Start: 12, End: 12, Font: {}, ParagraphFormat: {} },
            {
              Text: '各有关单位：\r',
              Start: 13,
              End: 19,
              Font: {},
              ParagraphFormat: {},
            },
          );
        }
      },
    });
    const work: Record<string, unknown> = {
      Text: '工作要求：\r',
      Start: 20,
      End: 25,
      Font: {},
      ParagraphFormat: {},
    };
    list.push(title, oldRecipient, work);
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 3,
              Item: (index: number) => {
                const entry = list[index - 1];
                if (entry === undefined) {
                  throw new Error('paragraph index out of range');
                }
                return { Range: entry };
              },
            },
          },
        },
      },
    });
    expect(result).toMatchObject({ ok: true, applied: 3 });
    const relocated = list[2] as Record<string, unknown>;
    const relocatedFont = relocated.Font as Record<string, unknown>;
    const relocatedFormat = relocated.ParagraphFormat as Record<string, unknown>;
    expect(relocatedFont.NameFarEast).toBe('仿宋_GB2312');
    expect(relocatedFormat.CharacterUnitFirstLineIndent).toBe(0);
    const oldFont = oldRecipient.Font as Record<string, unknown>;
    expect(Object.keys(oldFont)).toEqual([]);
    const workFont = work.Font as Record<string, unknown>;
    const workFormat = work.ParagraphFormat as Record<string, unknown>;
    expect(workFont.NameFarEast).toBe('仿宋_GB2312');
    expect(workFormat.CharacterUnitFirstLineIndent).toBe(2);
  });

  it('rebuilds the document-range fallback from the relocated addressee after insert', async () => {
    const list: Array<Record<string, unknown>> = [];
    const oldFont: Record<string, unknown> = {};
    const oldFormat: Record<string, unknown> = {};
    const newFont: Record<string, unknown> = {};
    const newFormat: Record<string, unknown> = {};
    let oldRecipientText = '各有关单位：\r';
    const title: Record<string, unknown> = {
      Text: '关于做好年度工作的通知\r',
      Start: 0,
      End: 11,
      Font: {},
      ParagraphFormat: {},
    };
    const oldRecipient: Record<string, unknown> = {
      get Text() {
        return oldRecipientText;
      },
      set Text(value: string) {
        oldRecipientText = value;
        if (value.startsWith('\r')) {
          // 真实 WPS 语义：段标插入后原主送段变空段，主送文字沉降为下一段；
          // 新主送段的 Range 不带样式，逼出文档级 Range 回退通道。
          list.splice(
            1,
            1,
            { Text: '\r', Start: 12, End: 12, Font: {}, ParagraphFormat: {} },
            { Text: '各有关单位：\r', Start: 13, End: 19 },
          );
        }
      },
      Start: 12,
      End: 18,
      get Font() {
        return oldFont;
      },
      get ParagraphFormat() {
        return oldFormat;
      },
    };
    const work: Record<string, unknown> = {
      Text: '工作要求：\r',
      Start: 20,
      End: 25,
      Font: {},
      ParagraphFormat: {},
    };
    list.push(title, oldRecipient, work);
    const documentRangeCalls: Array<[number, number]> = [];
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 3,
              Item: (index: number) => {
                const entry = list[index - 1];
                if (entry === undefined) {
                  throw new Error('paragraph index out of range');
                }
                return { Range: entry };
              },
            },
          },
          Range: (start: unknown, end: unknown) => {
            documentRangeCalls.push([start as number, end as number]);
            if (start === 13 && end === 19) {
              return { Font: newFont, ParagraphFormat: newFormat };
            }
            return undefined;
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: true,
      applied: 3,
      counts: { recipient: { detected: 1 } },
    });
    // 插入后读回目标与文档级回退来源必须切到重新定位后的 freshRange，
    // 回退只按新偏移重建，绝不写旧主送代理。首尾两次 (0,11)/(20,25) 是
    // 标题/后续段的段距补写探测：返回 undefined 即跳过，不产生任何写。
    expect(documentRangeCalls).toEqual([
      [0, 11],
      [13, 19],
      [20, 25],
    ]);
    expect(Object.keys(oldFont)).toEqual([]);
    expect(Object.keys(oldFormat)).toEqual([]);
    expect(newFont.NameFarEast).toBe('仿宋_GB2312');
    expect(newFormat.CharacterUnitFirstLineIndent).toBe(0);
    const relocatedWorkFont = work.Font as Record<string, unknown>;
    expect(relocatedWorkFont.NameFarEast).toBe('仿宋_GB2312');
  });

  it('relocates the range after deleting leading spaces before writing styles', async () => {
    const state = { text: '　　为积极响应号召\r' };
    let detached = false;
    const staleFont: Record<string, unknown> = {};
    const staleFormat: Record<string, unknown> = {};
    const freshFont: Record<string, unknown> = {};
    const freshFormat: Record<string, unknown> = {};
    const makeRange = (): Record<string, unknown> => ({
      get Text() {
        return state.text;
      },
      set Text(value: string) {
        state.text = value;
        detached = true;
      },
      get Start() {
        return 0;
      },
      get End() {
        return state.text.length;
      },
      get Font() {
        return detached ? freshFont : staleFont;
      },
      get ParagraphFormat() {
        return detached ? freshFormat : staleFormat;
      },
    });
    const result = await runWith({
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 1,
              Item: (index: number) =>
                index === 1 ? { Range: makeRange() } : undefined,
            },
          },
        },
      },
    });
    expect(result).toMatchObject({
      ok: true,
      counts: { leadingSpaces: { matched: 1, success: 1, failed: 0 } },
    });
    expect(state.text).toBe('为积极响应号召\r');
    expect(Object.keys(staleFont)).toEqual([]);
    expect(freshFont.NameFarEast).toBe('方正小标宋简体');
    expect(freshFormat.CharacterUnitFirstLineIndent).toBe(0);
  });

  // 主送/标题/正文缩进与独立同步对照宿主。delayed=true 时所有缩进/命令
  // 写进入共享延迟队列，只有 WhenStacksEmpty 屏障按 FIFO 落盘；每段
  // ParagraphFormat 提供 live + snapshot 两层（共享同一状态）。不模拟
  // 「行距命令把主送缩进重置为 2」——那不是真机证据。
  function makeIndentResettingHost(entries: readonly { text: string; tag: string }[], delayed = false) {
    const events: string[] = [];
    const order = new Map<string, string[]>();
    const state = new Map<string, { indent: number; alignment: number }>();
    const textReaders = new Map<string, () => string>();
    const queue: Array<() => void> = [];
    let settles = 0;
    const run = (work: () => void): void => {
      if (!delayed) {
        work();
        return;
      }
      queue.push(work);
    };
    const drain = (): void => {
      settles += 1;
      while (queue.length > 0) {
        const work = queue.shift();
        work?.();
      }
      events.push('settle');
    };
    const paragraphs = entries.map((entry) => {
      const range: Record<string, unknown> = {
        Text: entry.text,
        Start: 0,
        End: entry.text.length,
      };
      textReaders.set(entry.tag, () => range.Text as string);
      if (entry.tag === 'blank') return { Range: range };
      const paragraphState = { indent: 2, alignment: 0 };
      state.set(entry.tag, paragraphState);
      const makeFormat = (layer: 'live' | 'snapshot'): Record<string, unknown> => {
        const label = `${entry.tag}:${layer}`;
        const orderList: string[] = [];
        order.set(label, orderList);
        const format: Record<string, unknown> = {};
        Object.defineProperty(format, 'CharacterUnitFirstLineIndent', {
          get: () => paragraphState.indent,
          set: (value: unknown) => {
            run(() => {
              if (typeof value === 'number') paragraphState.indent = value;
              orderList.push(`indent(${String(value)})`);
              events.push(`${label}:indent(${String(value)})`);
            });
          },
        });
        Object.defineProperty(format, 'FirstLineIndent', {
          get: () => paragraphState.indent,
          set: (value: unknown) => {
            run(() => {
              if (value === 0) paragraphState.indent = 0;
              orderList.push(`firstLine(${String(value)})`);
            });
          },
        });
        Object.defineProperty(format, 'Alignment', {
          get: () => paragraphState.alignment,
          set: (value: unknown) => {
            run(() => {
              if (typeof value === 'number') paragraphState.alignment = value;
              orderList.push(`alignment(${String(value)})`);
              events.push(`${label}:alignment(${String(value)})`);
            });
          },
        });
        format.SetFixedLineSpacing = (): void => {
          run(() => {
            orderList.push('SetFixedLineSpacing');
            events.push(`${label}:SetFixedLineSpacing`);
          });
        };
        return format;
      };
      const snapshot = makeFormat('snapshot');
      const live = makeFormat('live');
      Object.defineProperty(live, 'then', {
        value: (resolve: (value: unknown) => void): void => {
          resolve(snapshot);
        },
        enumerable: false,
      });
      range.Font = {};
      range.ParagraphFormat = live;
      return { Range: range };
    });
    const api = {
      Application: {
        WhenStacksEmpty: (): void => {
          drain();
        },
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: paragraphs.length,
              Item: (index: number): unknown => {
                const entry = paragraphs[index - 1];
                if (entry === undefined) throw new Error('paragraph index out of range');
                return entry;
              },
            },
          },
        },
      },
    };
    return { api, events, order, state, textReaders, settleCount: (): number => settles };
  }

  it('writes the recipient indent on the same first-layer baseline as the title', async () => {
    const host = makeIndentResettingHost([
      { text: '关于做好年度工作的通知\r', tag: 'title' },
      { text: ' \r', tag: 'blank' },
      { text: '各有关单位：\r', tag: 'recipient' },
      { text: '正文第一段。\r', tag: 'body1' },
      { text: '正文第二段。\r', tag: 'body2' },
    ]);
    const result = await runWith(host.api);
    expect(result).toMatchObject({
      ok: true,
      applied: 4,
      counts: { recipient: { detected: 1 } },
    });
    expect(host.state.get('title')).toMatchObject({ indent: 0, alignment: 1 });
    expect(host.state.get('recipient')).toMatchObject({ indent: 0, alignment: 3 });
    expect(host.state.get('body1')).toMatchObject({ indent: 2, alignment: 3 });
    expect(host.state.get('body2')).toMatchObject({ indent: 2, alignment: 3 });
    // 主送与标题同一基线：缩进在行距之前、只写 live 首层，snapshot 不写。
    const recipientOrder = host.order.get('recipient:live') ?? [];
    const spacingIndex = recipientOrder.indexOf('SetFixedLineSpacing');
    const zeroIndex = recipientOrder.indexOf('indent(0)');
    expect(zeroIndex).toBeGreaterThanOrEqual(0);
    expect(spacingIndex).toBeGreaterThan(zeroIndex);
    expect(recipientOrder.lastIndexOf('alignment(3)')).toBeGreaterThan(spacingIndex);
    expect(host.order.get('recipient:snapshot') ?? []).not.toContain('indent(0)');
    const titleOrder = host.order.get('title:live') ?? [];
    expect(titleOrder.indexOf('indent(0)')).toBeGreaterThanOrEqual(0);
    expect(titleOrder.indexOf('indent(0)')).toBeLessThan(
      titleOrder.indexOf('SetFixedLineSpacing'),
    );
    expect(host.order.get('title:snapshot') ?? []).not.toContain('indent(0)');
    const bodyOrder = host.order.get('body1:live') ?? [];
    expect(bodyOrder.indexOf('indent(2)')).toBeGreaterThanOrEqual(0);
    expect(bodyOrder.indexOf('indent(2)')).toBeLessThan(bodyOrder.indexOf('SetFixedLineSpacing'));
    expect(host.order.get('body1:snapshot') ?? []).not.toContain('indent(2)');
  });

  it('settles the recipient format immediately before any later body write in a delayed host queue', async () => {
    const host = makeIndentResettingHost(
      [
        { text: '关于做好年度工作的通知\r', tag: 'title' },
        { text: ' \r', tag: 'blank' },
        { text: '各有关单位：\r', tag: 'recipient' },
        { text: '正文第一段。\r', tag: 'body1' },
        { text: '正文第二段。\r', tag: 'body2' },
        { text: '正文第三段。\r', tag: 'body3' },
      ],
      true,
    );
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(host.api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        applied: 5,
        counts: { recipient: { detected: 1 } },
      });
      // 延迟队列 FIFO 落盘后的最终状态与同步宿主一致。
      expect(host.state.get('title')).toMatchObject({ indent: 0 });
      expect(host.state.get('recipient')).toMatchObject({ indent: 0 });
      expect(host.state.get('body1')).toMatchObject({ indent: 2 });
      expect(host.state.get('body2')).toMatchObject({ indent: 2 });
      expect(host.state.get('body3')).toMatchObject({ indent: 2 });
      // 主送归零写之后、任何正文写之前必须有一次屏障落盘：主送不与正文
      // 共用在途批次，正文读取/写入前主送格式已完成同步。
      const recipientZero = host.events.lastIndexOf('recipient:live:indent(0)');
      const bodyFirst = host.events.indexOf('body1:live:indent(2)');
      expect(recipientZero).toBeGreaterThan(-1);
      expect(bodyFirst).toBeGreaterThan(recipientZero);
      const settleAfterRecipient = host.events.indexOf('settle', recipientZero);
      expect(settleAfterRecipient).toBeGreaterThan(-1);
      expect(settleAfterRecipient).toBeLessThan(bodyFirst);
      // 屏障：空段边界、主送计数后立即同步、正文第 3 段同步各一次；已同步
      // 的主送不把计数带入正文批次（主送后正文第 1、2 段不同步，第 3 段才
      // 同步），收尾时批次已空，总屏障 4 → 3。
      expect(host.settleCount()).toBe(3);
      const nextSettle = host.events.indexOf('settle', settleAfterRecipient + 1);
      const body3First = host.events.indexOf('body3:live:indent(2)');
      expect(body3First).toBeGreaterThan(-1);
      // 主送同步之后、正文第 3 段写入之前没有新屏障：正文第 1、2 段不触发
      // 同步，第 3 段才同步。
      expect(nextSettle).toBeGreaterThan(body3First);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the inserted-blank recipient flush left when the blank paragraph must be created', async () => {
    const host = makeIndentResettingHost(
      [
        { text: '关于做好年度工作的通知\r', tag: 'title' },
        { text: '各有关单位：\r', tag: 'recipient' },
      ],
      true,
    );
    vi.useFakeTimers();
    try {
      const resultPromise = runWith(host.api);
      await vi.runAllTimersAsync();
      const result = await resultPromise;
      expect(result).toMatchObject({
        ok: true,
        applied: 2,
        counts: { recipient: { detected: 1 } },
      });
      // 需要插空段：段标插入成功，主送文字沉降后重新定位并写样式。
      expect(host.textReaders.get('recipient')?.()).toBe('\r各有关单位：\r');
      expect(host.state.get('title')).toMatchObject({ indent: 0 });
      expect(host.state.get('recipient')).toMatchObject({ indent: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps walking when Item(i) throws and counts the throw as a miss', async () => {
    const paragraphs = [
      {
        Range: {
          Text: '关于印发工作方案的通知\r',
          Start: 0,
          End: 11,
          Font: {},
          ParagraphFormat: {},
        },
      },
      {
        Range: {
          Text: '第一章 总则\r',
          Start: 12,
          End: 17,
          Font: {},
          ParagraphFormat: {},
        },
      },
      {
        Range: {
          Text: '第二章 职责\r',
          Start: 18,
          End: 23,
          Font: {},
          ParagraphFormat: {},
        },
      },
    ];
    const api = {
      Application: {
        ActiveDocument: {
          Content: {
            Paragraphs: {
              Count: 1,
              Item: (index: number) => {
                if (index === 2) throw new Error('bridge hiccup');
                const entry = paragraphs[index - 1];
                if (entry === undefined) {
                  throw new Error('paragraph index out of range');
                }
                return entry;
              },
            },
          },
        },
      },
    };
    const result = await runWith(api);
    expect(result).toMatchObject({ ok: true, applied: 2 });
  });
});

describe('layout read-only preflight', () => {
  it('checks ReadOnly before page setup and paragraph writes', async () => {
    const font = {}, format = {}, setup = vi.fn();
    const api = makeApi('正文', font, format, { ReadOnly: Promise.resolve(true) });
    Object.defineProperty(api.Application.ActiveDocument, 'PageSetup', { get: setup });
    expect(await runWith(api)).toEqual({ ok: false, errorCode: 'read-only' });
    expect(setup).not.toHaveBeenCalled();
    expect([font, format]).toEqual([{}, {}]);
  });
  it('locks on a switch after preflight even when the public flag was false', async () => {
    const scripts = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
      'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
    const font = {}, format = {};
    vi.stubGlobal('performance', { getEntriesByType: () => scripts.map(name => ({ name: 'https://wps.example/' + name })) });
    vi.stubGlobal('APP', { isReadOnly: vi.fn().mockReturnValueOnce(false).mockReturnValue(true) });
    try {
      expect(await runWith(makeApi('正文', font, format, { ReadOnly: false }))).toMatchObject({ ok: false, errorCode: 'apply-failed' });
      expect([font, format]).toEqual([{}, {}]);
    } finally { vi.unstubAllGlobals(); }
  });
});
