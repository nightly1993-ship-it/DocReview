import { afterEach, describe, expect, it } from 'vitest';

import {
  executeOneShotWrite,
  type OneShotWriteArgs,
} from '../../src/wps/one-shot-write';

/**
 * Minimal fake of the WPS promise-returning proxy. Range(start,end).Text is a
 * mutable value; Content.Text reflects the full stored text.
 */
function createFakeApi(text: string): unknown {
  let fullText = text;
  const makeThenable = <T,>(value: T): T | PromiseLike<T> => Promise.resolve(value);

  const format = {
    fontName: 'FangSong',
    fontSize: 16,
    firstLineIndent: 32,
  };
  const makeRange = (start: number, end: number): unknown => {
    const proxy = {
      getText(): PromiseLike<string> {
        return Promise.resolve(fullText.slice(start, end));
      },
      setText(value: string): void {
        fullText = fullText.slice(0, start) + value + fullText.slice(end);
        format.fontName = 'Calibri';
        format.fontSize = 10.5;
        format.firstLineIndent = 0;
      },
    };
    const rangeObject = {
      get Text(): string {
        return proxy.getText() as unknown as string;
      },
      set Text(value: string) {
        proxy.setText(value);
      },
      Delete(): PromiseLike<void> {
        fullText = fullText.slice(0, start) + fullText.slice(end);
        end = start;
        return Promise.resolve();
      },
      InsertAfter(value: string): PromiseLike<void> {
        fullText = fullText.slice(0, start) + value + fullText.slice(start);
        end = start + value.length;
        return Promise.resolve();
      },
      Font: {
        get Name() {
          return format.fontName;
        },
        set Name(value: string) {
          format.fontName = value;
        },
        get Size() {
          return format.fontSize;
        },
        set Size(value: number) {
          format.fontSize = value;
        },
      },
      ParagraphFormat: {
        get FirstLineIndent() {
          return format.firstLineIndent;
        },
        set FirstLineIndent(value: number) {
          format.firstLineIndent = value;
        },
      },
    };
    return makeThenable(rangeObject);
  };

  const documentProxy = {
    Range: (start: number, end: number) => makeRange(start, end),
    Content: makeThenable({
      get Text() {
        return Promise.resolve(fullText);
      },
    }),
  };

  return {
    Application: makeThenable({ ActiveDocument: makeThenable(documentProxy) }),
    __format: format,
  };
}

function args(overrides: Partial<OneShotWriteArgs> = {}): OneShotWriteArgs {
  return {
    phase: 'write',
    rawStart: 0,
    rawEnd: 4,
    originalText: 'test',
    suggestedText: 'testX',
    ...overrides,
  };
}

const PREV = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;

afterEach(() => {
  if (PREV === undefined) {
    delete (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  } else {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = PREV;
  }
});

/**
 * Dual-view fake: Content.Text injects cell markers the Range coordinate
 * space does not count, mirroring the real OA drift.
 */
function createDriftingApi(doc: string, markerAfter: readonly number[]): unknown {
  let text = doc;
  const writes: { start: number; end: number; value: string }[] = [];
  const withMarkers = (): string => {
    let out = '';
    for (let index = 0; index < text.length; index += 1) {
      out += text[index];
      if (markerAfter.includes(index)) out += '\u0007';
    }
    return out;
  };
  const makeThenable = <T,>(value: T): T | PromiseLike<T> => Promise.resolve(value);
  const makeRange = (start: number, end: number): unknown => {
    const rangeObject = {
      get Text(): string {
        return makeThenable(text.slice(start, end)) as unknown as string;
      },
      set Text(value: string) {
        writes.push({ start, end, value });
        text = text.slice(0, start) + value + text.slice(end);
      },
    };
    return makeThenable(rangeObject);
  };
  const documentProxy = {
    Range: (start: number, end: number) => makeRange(start, end),
    Content: makeThenable({
      get Text() {
        return makeThenable(withMarkers());
      },
    }),
  };
  return {
    Application: makeThenable({ ActiveDocument: makeThenable(documentProxy) }),
    __text: (): string => text,
    __writes: writes,
  };
}

describe('executeOneShotWrite (injected MAIN one-shot)', () => {
  it('writes only the heading prefix using a unique cross-paragraph anchor', async () => {
    const source = '相关背景\r第一段正文。';
    const doc = `${source}\r相关背景\r第二段正文。`;
    const api = createDriftingApi(doc, []) as {
      __text: () => string;
      __writes: { start: number; end: number; value: string }[];
    };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    const result = await executeOneShotWrite(args({
      rawStart: 0, rawEnd: source.length,
      originalText: source, suggestedText: `一、${source.replace('\r', '\n')}`,
    }));
    expect(result.ok).toBe(true);
    expect(api.__text()).toBe(`一、${doc}`);
    expect(api.__writes).toEqual([{ start: 0, end: 1, value: '一、相' }]);
  });
  it('calibrates the complete date before replacing its space, leaving title spaces intact', async () => {
    const doc = '通知标题\r \r公司 各单位\r特此通知。\r某某公司\r2026年8月 日';
    const originalText = '2026年8月 日';
    const api = createDriftingApi(doc, [0, 1]) as {
      __text: () => string;
      __writes: { start: number; end: number; value: string }[];
    };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    const at = doc.indexOf(originalText);
    const written = await executeOneShotWrite(args({
      rawStart: at + 2, rawEnd: at + 2 + originalText.length,
      originalText, suggestedText: '2026年8月×日',
    }));
    expect(written.ok).toBe(true);
    expect(api.__text()).toBe(doc.replace(originalText, '2026年8月×日'));
    expect(api.__writes).toEqual([{ start: at + 7, end: at + 8, value: '×' }]);
    if (!written.ok) throw new Error('write failed');
    expect(written.restoreRange).toEqual({ start: at, end: at + originalText.length });
    const restored = await executeOneShotWrite(args({
      phase: 'restore', rawStart: written.restoreRange!.start, rawEnd: written.restoreRange!.end,
      originalText, suggestedText: '2026年8月×日',
    }));
    expect(restored.ok).toBe(true);
    expect(api.__text()).toBe(doc);
    expect(api.__writes[1]).toEqual({ start: at + 7, end: at + 8, value: ' ' });
  });

  it('rejects a bare repeated space even when the hinted range also contains a space', async () => {
    const api = createDriftingApi('标题 空格\r2026年8月 日', []) as { __text: () => string };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    const result = await executeOneShotWrite(args({
      rawStart: 2, rawEnd: 3, originalText: ' ', suggestedText: '×',
    }));
    expect(result).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(api.__text()).toBe('标题 空格\r2026年8月 日');
  });

  it('does not relocate a restore to another matching suggestion', async () => {
    const doc = '日期已变动。\r另一处2026年8月×日';
    const api = createDriftingApi(doc, []) as { __text: () => string };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    expect(await executeOneShotWrite(args({
      phase: 'restore', rawStart: 0, rawEnd: 9,
      originalText: '2026年8月 日', suggestedText: '2026年8月×日',
    }))).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(api.__text()).toBe(doc);
  });

  it.each([
    ['2026年8月日', '2026年8月×日', '月×'],
    ['特此 通知。', '特此通知。', '此'],
    ['甲😀乙', '甲😃乙', '😃'],
  ])('keeps a minimal non-empty range for %s → %s', async (originalText, suggestedText, value) => {
    const api = createDriftingApi(originalText, []) as {
      __text: () => string; __writes: { value: string }[];
    };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    expect((await executeOneShotWrite(args({ rawEnd: originalText.length, originalText, suggestedText }))).ok).toBe(true);
    expect(api.__text()).toBe(suggestedText);
    expect(api.__writes).toHaveLength(1);
    expect(api.__writes[0]!.value).toBe(value);
  });

  it('rejects changed context even if the differing space is still present', async () => {
    const api = createDriftingApi('标题 空格\r2026年9月 日', []) as { __text: () => string };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    expect(await executeOneShotWrite(args({
      rawStart: 6, rawEnd: 15, originalText: '2026年8月 日', suggestedText: '2026年8月×日',
    }))).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(api.__text()).toBe('标题 空格\r2026年9月 日');
  });

  it('does not retarget a shared live Range proxy after constructing the edit range', async () => {
    let text = '标题 空格\r2026年8月 日';
    let start = 0;
    let end = 0;
    const writes: string[] = [];
    const shared = {
      get Text() { return text.slice(start, end); },
      set Text(value: string) {
        writes.push(value);
        text = text.slice(0, start) + value + text.slice(end);
      },
    };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = { Application: { ActiveDocument: {
      Content: { get Text() { return text; } },
      Range: (s: number, e: number) => { start = s; end = e; return shared; },
    } } };
    const result = await executeOneShotWrite(args({
      rawStart: text.indexOf('2026'), rawEnd: text.length,
      originalText: '2026年8月 日', suggestedText: '2026年8月×日',
    }));
    expect(result.ok).toBe(true);
    expect(writes).toEqual(['×']);
    expect(text).toBe('标题 空格\r2026年8月×日');
  });

  it('writes at calibrated offsets when Range space skips cell markers', async () => {
    const api = createDriftingApi('AB目标句子在这里CD', [0, 1]) as {
      __text: () => string;
    };
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = api;
    const content = 'A\u0007B\u0007目标句子在这里CD';
    const at = content.indexOf('目标句子在这里');
    const result = await executeOneShotWrite(
      args({
        rawStart: at,
        rawEnd: at + '目标句子在这里'.length,
        originalText: '目标句子在这里',
        suggestedText: '改后的句子',
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.textAfter).toContain('改后的句子');
      expect(result.textAfter).toContain('\u0007');
    }
    expect(api.__text()).toBe('AB改后的句子CD');
  });

  it('refuses to write when only an insertion-split tolerant match exists', async () => {
    // Range view carries extra characters INSIDE the needle; no strict span
    // exists, so the write must fail closed and leave the text untouched.
    let text = 'AB目标句子在这里CD';
    const makeThenable = <T,>(value: T): T | PromiseLike<T> => Promise.resolve(value);
    const rangeText = 'AB目标〔插入〕句子在这里CD';
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
      Application: makeThenable({
        ActiveDocument: makeThenable({
          Content: makeThenable({ Text: makeThenable('AB目标句子在这里CD') }),
          Range: (start: number, end: number) =>
            makeThenable({
              get Text() {
                return makeThenable(
                  (start === 0 ? rangeText : 'xy').slice(
                    Math.min(start, (start === 0 ? rangeText : 'xy').length),
                    Math.min(end, (start === 0 ? rangeText : 'xy').length),
                  ),
                ) as unknown as string;
              },
              set Text(value: string) {
                text = 'MUTATED';
              },
            }),
        }),
      }),
    };
    const at = 'AB目标句子在这里CD'.indexOf('目标句子在这里');
    const result = await executeOneShotWrite(
      args({
        rawStart: at,
        rawEnd: at + '目标句子在这里'.length,
        originalText: '目标句子在这里',
        suggestedText: '改后的句子',
      }),
    );
    expect(result).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(text).toBe('AB目标句子在这里CD');
  });

  it('writes when the range matches the original text and returns the re-read', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('test');
    const result = await executeOneShotWrite(args());
    expect(result).toEqual({ ok: true, textAfter: 'testX', restoreRange: { start: 0, end: 5 } });
  });

  it('refuses to write when the range text differs (range-mismatch, no touch)', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('abcd');
    const result = await executeOneShotWrite(args());
    expect(result).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
  });

  it('restores original text when the range currently equals the suggestion', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('testX');
    const result = await executeOneShotWrite(args({ phase: 'restore', rawEnd: 5 }));
    expect(result).toEqual({ ok: true, textAfter: 'test', restoreRange: { start: 0, end: 4 } });
  });

  it('restore refuses when the range no longer equals the suggestion', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('other');
    const result = await executeOneShotWrite(args({ phase: 'restore' }));
    expect(result).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
  });

  it('fails closed as no-wps-api when WPSOpenApi is missing', async () => {
    delete (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
    const result = await executeOneShotWrite(args());
    expect(result).toEqual({ ok: false, errorCode: 'no-wps-api' });
  });
});
