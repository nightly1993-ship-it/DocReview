import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { executeOneShotReveal } from '../../src/wps/one-shot-reveal';

describe('executeOneShotReveal', () => {
  afterEach(() => {
    delete (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  });

  it('A-28: never selects when the verified range resolves past the deadline', async () => {
    const select = vi.fn();
    let calls = 0;
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = { Application: { ActiveDocument: {
        Range: async () => {
          if (++calls === 4) now.mockReturnValue(301);
          return { Text: '原文', Select: select, SetRange: select };
        },
      } } };
      const result = await executeOneShotReveal({ rawStart: 0, rawEnd: 2, originalText: '原文', deadlineAt: 300 });
      expect(calls).toBeGreaterThanOrEqual(4);
      expect(select).not.toHaveBeenCalled();
      expect(result.ok).toBe(false);
    } finally { now.mockRestore(); }
  });

  it('calls Select and never assigns Text', async () => {
    const assigns: unknown[] = [];
    const select = vi.fn();
    const range: Record<string, unknown> = {
      Select: select,
    };
    Object.defineProperty(range, 'Text', {
      get: () => '各有关单位',
      set: (value: unknown) => {
        assigns.push(value);
      },
    });
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Range: (): unknown => range,
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 5,
      originalText: '各有关单位',
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
    expect(assigns).toEqual([]);
  });

  it('does not select when Range.Text does not match', async () => {
    const select = vi.fn();
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Range: (): unknown => ({
            Text: '其他文字',
            Select: select,
          }),
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 4,
      originalText: '原文',
    });
    expect(result).toEqual({
      ok: false,
      errorCode: 'range-mismatch',
      stage: 'range',
      rangeLength: 4,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it('relocates when the bridge read and Content.Text disagree on EOL encoding', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const content = '第一段\r\n第二段需要核对\r\n结尾';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            return {
              Text: content.slice(start, end),
              Select: select,
            };
          },
        },
      },
    };
    // Bridge raw used single CR marks; the sent offsets no longer line up.
    const result = await executeOneShotReveal({
      rawStart: 4,
      rawEnd: 14,
      originalText: '第二段需要核对\r结尾',
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
    expect(rangeArgs).toEqual([5, 16]);
  });

  it('calibrates past table cell markers that Range coordinates skip', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const content = '表头\u0007各单位\u0007正文第一段需要核对。';
    const rangeSpace = content.replaceAll('\u0007', '');
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            return {
              Text: rangeSpace.slice(start, end),
              Select: select,
            };
          },
        },
      },
    };
    const needle = '正文第一段需要核对';
    const at = content.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
      originalText: needle,
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
    expect(rangeArgs).toEqual([at - 2, at - 2 + needle.length]);
  });

  it('calibrates past CRLF pairs that Range coordinates count once', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const content = '第一行\r\n第二行\r\n目标句需要核对';
    const rangeSpace = content.replaceAll('\r\n', '\r');
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            return {
              Text: rangeSpace.slice(start, end),
              Select: select,
            };
          },
        },
      },
    };
    const needle = '目标句需要核对';
    const at = content.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
      originalText: needle,
    });
    expect(result).toEqual({ ok: true });
    expect(rangeArgs).toEqual([at - 2, at - 2 + needle.length]);
  });

  it('jumps when extra Range-only characters split the needle', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const content = '报告前奏。目标句子需要核对。后文结束。';
    const rangeFull = '报告前奏。目标〔批〕句子需要核对。后文结束。';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            return {
              Text: rangeFull.slice(start, end),
              Select: select,
            };
          },
        },
      },
    };
    const needle = '目标句子需要核对';
    const at = content.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
      originalText: needle,
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
    // The selected span starts at the needle head and now covers the extra
    // characters that only the Range view contains.
    expect(rangeArgs).toEqual([5, 16]);
  });

  it('sweeps around the anchor when full and sub Range reads disagree', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const trueText = '开头段落。各部门应当依法履职尽责。结尾段。';
    // Range(0,N) reports 7 extra characters before the needle.
    const fullText = '开头段落。〔七字插入〕各部门应当依法履职尽责。结尾段。';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: trueText },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            const source = start === 0 ? fullText : trueText;
            return {
              Text: source.slice(start, end),
              Select: select,
            };
          },
        },
      },
    };
    const needle = '各部门应当依法履职尽责';
    const at = trueText.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
    // originalText is the raw (true) text; pass it through args
      originalText: needle,
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
    // The verified span uses true Range coordinates, not the shifted full view.
    expect(rangeArgs).toEqual([at, at + needle.length]);
  });

  it('survives a throwing ActiveWindow and uses Application.Selection', async () => {
    const setRange = vi.fn();
    const content = '各单位应当依法履职。';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        get ActiveWindow(): unknown {
          throw new Error('bridge refuses ActiveWindow');
        },
        get Selection(): unknown {
          return { SetRange: setRange };
        },
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => ({
            Text: content.slice(start, end),
            Select: (): void => {
              throw new Error('Select rejected');
            },
          }),
        },
      },
    };
    const needle = '依法履职';
    const at = content.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
      originalText: needle,
    });
    expect(result).toEqual({ ok: true });
    expect(setRange).toHaveBeenCalledWith(at, at + needle.length);
  });

  it('still fails closed when the divergence exceeds the tolerated gap', async () => {
    const content = '前奏。目标句子。结束。';
    const rangeFull = `前奏。目标＋${'甲'.repeat(20)}＋句子。结束。`;
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (): unknown => ({ Text: rangeFull }),
        },
      },
    };
    const needle = '目标句子';
    const at = content.indexOf(needle);
    const result = await executeOneShotReveal({
      rawStart: at,
      rawEnd: at + needle.length,
      originalText: needle,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('range-mismatch');
      expect(result.stage).toBe('range');
      expect(result.contentLength).toBe(content.length);
      expect(result.rangeLength).toBe(rangeFull.length);
      expect(result.divergenceIndex).toBe(5);
    }
  });

  it('reports the content stage when the needle is absent from Content.Text', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: '完全不同的正文。' },
          Range: (): unknown => ({ Text: '', Select: vi.fn() }),
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 2,
      originalText: '原文',
    });
    expect(result).toEqual({ ok: false, errorCode: 'range-mismatch', stage: 'content' });
  });

  it('does not trust hinted offsets that only align after EOL stripping', async () => {
    const select = vi.fn();
    let rangeArgs: [number, number] | null = null;
    const content = '标题\r\r正文';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeArgs = [start, end];
            return { Text: content.slice(start, end), Select: select };
          },
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 3,
      originalText: '标题',
    });
    expect(result).toEqual({ ok: true });
    expect(rangeArgs).toEqual([0, 2]);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('falls back to Selection.SetRange when Select is missing', async () => {
    const setRange = vi.fn();
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveWindow: {
          Selection: {
            SetRange: setRange,
          },
        },
        ActiveDocument: {
          Range: (): unknown => ({ Text: '事项' }),
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 2,
      rawEnd: 4,
      originalText: '事项',
    });
    expect(result).toEqual({ ok: true });
    expect(setRange).toHaveBeenCalledWith(2, 4);
  });

  it('accepts Range.Text with a WPS paragraph bell mark', async () => {
    const select = vi.fn();
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Range: (): unknown => ({
            Text: '事项\u0007',
            Select: select,
          }),
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 2,
      originalText: '事项',
    });
    expect(result).toEqual({ ok: true });
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('relocates from Content.Text when Isolated offsets do not match', async () => {
    const select = vi.fn();
    const rangeCalls: Array<[number, number]> = [];
    const content = '前缀事项后缀';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Content: { Text: content },
          Range: (start: number, end: number): unknown => {
            rangeCalls.push([start, end]);
            return {
              Text: `${content.slice(start, end)}\u0007`,
              Select: select,
            };
          },
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 99,
      rawEnd: 101,
      originalText: '事项',
    });
    expect(result).toEqual({ ok: true });
    // The verified span is the only span ever requested.
    expect(rangeCalls.length).toBeGreaterThan(0);
    for (const call of rangeCalls) {
      expect(call).toEqual([2, 4]);
    }
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('returns api-unsupported when no select channel exists', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: {
        ActiveDocument: {
          Range: (): unknown => ({ Text: '事项' }),
        },
      },
    };
    const result = await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 2,
      originalText: '事项',
    });
    expect(result).toEqual({ ok: false, errorCode: 'api-unsupported' });
  });
});

describe('executeOneShotReveal across hidden revisions', () => {
  const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
    'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  // The date, a blank line that still holds a passage deleted under track
  // changes, and the contact line: the reviewed body omits the deleted text.
  function revisionHost(verified = true) {
    const deleted = '已删除的历史内容'.repeat(9);
    const parts = [['正文一。\r', false], ['2026年9月 日\r', false], [deleted, true], ['\r', false], ['（联系人：张三）\r', false]] as const;
    const raw = parts.map(([text]) => text).join('');
    let offset = 0;
    const runs = parts.map(([text, hidden]) => { const run = { pos: offset, len: text.length, prop: { hidden } }; offset += text.length; return run; });
    const hiddenRun = runs[2]!;
    const project = (start: number, end: number) => Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i)
      .filter(i => i < hiddenRun.pos || i >= hiddenRun.pos + hiddenRun.len).map(i => raw[i]).join('');
    const selected: [number, number][] = [];
    vi.stubGlobal('APP', { data: { doc: {
      getMainTextLength: () => raw.length,
      getDataLogic: () => ({
        collectChpxs: () => runs,
        specHidden: {
          prime: { getText: (start: number, length: number) => raw.slice(start, start + length) },
          getText: (start: number, length: number) => ({ text: project(start, start + length) }),
          hiddens: { forEachHintInRange: (_start: number, _end: number, visit: (hint: { pos: number; end: number }) => void) =>
            visit({ pos: hiddenRun.pos, end: hiddenRun.pos + hiddenRun.len }) },
        },
      }),
      viewSettings: { utils: { isRevisionHiddenChp: (prop: { hidden: boolean }) => prop.hidden } },
    } } });
    vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
      Content: { Text: project(0, raw.length) },
      Range: (start: number, end: number) => ({ Text: project(start, end), Select: () => { selected.push([start, end]); } }),
    } } });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      (verified ? buildFiles : []).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
    const visible = project(0, raw.length);
    const originalText = '2026年9月 日\r\r（联系人：张三）';
    const at = visible.indexOf(originalText);
    return { raw, hiddenRun, selected, request: { rawStart: at, rawEnd: at + originalText.length, originalText } };
  }

  it.each([['original', buildFiles], ['upgraded', OA_20261228]] as const)('maps a span across deleted text and selects it on %s', async (_version, files) => {
    const host = revisionHost();
    vi.mocked(performance.getEntriesByType).mockReturnValue(files.map(name => ({ name: `https://wps.example/${name}` })) as PerformanceEntry[]);
    expect(await executeOneShotReveal(host.request)).toEqual({ ok: true });
    const start = host.raw.indexOf('2026');
    expect(host.selected).toEqual([[start, host.raw.indexOf('）') + 1]]);
    expect(host.selected[0]![1] - start).toBe(host.request.originalText.length + host.hiddenRun.len);
  });

  it('cannot place such a span without the native model', async () => {
    const host = revisionHost(false);
    expect(await executeOneShotReveal(host.request)).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(host.selected).toEqual([]);
  });

  it('A-17: locates target when Content.Text omits an uncached hidden deletion', async () => {
    const host = revisionHost();
    const doc = (globalThis as unknown as {
      WPSOpenApi: { Application: { ActiveDocument: { Content: { Text: string } } } };
    }).WPSOpenApi.Application.ActiveDocument;
    // Simulate Content.Text differing from the naive literal search due to hidden deletion.
    expect(doc.Content.Text).toContain('2026年9月 日\r\r（联系人：张三）');
    expect(await executeOneShotReveal({
      rawStart: 0,
      rawEnd: 2,
      originalText: '2026年9月 日\r\r（联系人：张三）',
    })).toEqual({ ok: true });
    expect(host.selected).toHaveLength(1);
  });
});
