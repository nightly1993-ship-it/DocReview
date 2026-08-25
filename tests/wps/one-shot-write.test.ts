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

describe('executeOneShotWrite (injected MAIN one-shot)', () => {
  it('writes when the range matches the original text and returns the re-read', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('test');
    const result = await executeOneShotWrite(args());
    expect(result).toEqual({ ok: true, textAfter: 'testX' });
  });

  it('refuses to write when the range text differs (range-mismatch, no touch)', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('abcd');
    const result = await executeOneShotWrite(args());
    expect(result).toEqual({ ok: false, errorCode: 'range-mismatch' });
  });

  it('restores original text when the range currently equals the suggestion', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('testX');
    const result = await executeOneShotWrite(args({ phase: 'restore' }));
    expect(result).toEqual({ ok: true, textAfter: 'test' });
  });

  it('restore refuses when the range no longer equals the suggestion', async () => {
    (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = createFakeApi('other');
    const result = await executeOneShotWrite(args({ phase: 'restore' }));
    expect(result).toEqual({ ok: false, errorCode: 'range-mismatch' });
  });

  it('fails closed as no-wps-api when WPSOpenApi is missing', async () => {
    delete (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
    const result = await executeOneShotWrite(args());
    expect(result).toEqual({ ok: false, errorCode: 'no-wps-api' });
  });
});
