import { describe, expect, it, vi } from 'vitest';

import { createFakeWpsApi } from '../../src/testing/wps/fake-wps-api';
import { executeOneShotLayoutRead } from '../../src/wps/one-shot-layout-read';

async function runWith(
  api: unknown,
): Promise<Awaited<ReturnType<typeof executeOneShotLayoutRead>>> {
  const runtime = globalThis as { WPSOpenApi?: unknown };
  const previous = runtime.WPSOpenApi;
  runtime.WPSOpenApi = api;
  try {
    return await executeOneShotLayoutRead();
  } finally {
    if (previous === undefined) delete runtime.WPSOpenApi;
    else runtime.WPSOpenApi = previous;
  }
}

describe('executeOneShotLayoutRead', () => {
  it('reads only the six fixed PageSetup fields from Sections.Item(1)', async () => {
    const item = vi.fn(() => ({
      PageSetup: {
        PageWidth: Promise.resolve(210),
        PageHeight: Promise.resolve(297),
        TopMargin: Promise.resolve(37),
        BottomMargin: Promise.resolve(35),
        LeftMargin: Promise.resolve(28),
        RightMargin: Promise.resolve(26),
      },
    }));
    const result = await runWith({
      Application: { ActiveDocument: { Sections: { Item: item } } },
    });
    expect(item).toHaveBeenCalledOnce();
    expect(item).toHaveBeenCalledWith(1);
    expect(result).toEqual({
      ok: true,
      values: {
        pageWidth: 210,
        pageHeight: 297,
        topMargin: 37,
        bottomMargin: 35,
        leftMargin: 28,
        rightMargin: 26,
      },
    });
  });

  it('falls back to ActiveDocument.PageSetup when the section path is absent', async () => {
    const api = createFakeWpsApi({
      pageSetup: { pageWidth: 595.3, pageHeight: 841.9, topMargin: 104.9 },
    });
    expect(await runWith(api)).toEqual({
      ok: true,
      values: { pageWidth: 595.3, pageHeight: 841.9, topMargin: 104.9 },
    });
  });

  it('omits missing, throwing, and non-finite fields independently', async () => {
    const pageSetup: Record<string, unknown> = {
      PageWidth: 210,
      PageHeight: Number.POSITIVE_INFINITY,
      LeftMargin: { Value: '28' },
    };
    Object.defineProperty(pageSetup, 'TopMargin', {
      get: () => {
        throw new Error('unsupported');
      },
    });
    const result = await runWith({
      Application: { ActiveDocument: { PageSetup: pageSetup } },
    });
    expect(result).toEqual({
      ok: true,
      values: { pageWidth: 210, leftMargin: 28 },
    });
  });

  it('calls a function-valued fixed field with PageSetup as this', async () => {
    const pageSetup: Record<string, unknown> = {};
    const pageWidth = vi.fn(function (this: unknown) {
      expect(this).toBe(pageSetup);
      return Promise.resolve(210);
    });
    pageSetup.PageWidth = pageWidth;
    expect(
      await runWith({ Application: { ActiveDocument: { PageSetup: pageSetup } } }),
    ).toEqual({ ok: true, values: { pageWidth: 210 } });
    expect(pageWidth).toHaveBeenCalledOnce();
  });

  it('never assigns a PageSetup property', async () => {
    const assigned = vi.fn();
    const pageSetup: Record<string, unknown> = {};
    Object.defineProperty(pageSetup, 'PageWidth', {
      get: () => Promise.resolve(210),
      set: assigned,
    });
    expect(
      await runWith({ Application: { ActiveDocument: { PageSetup: pageSetup } } }),
    ).toEqual({ ok: true, values: { pageWidth: 210 } });
    expect(assigned).not.toHaveBeenCalled();
  });

  it('fails closed when WPSOpenApi or PageSetup is unavailable', async () => {
    expect(await runWith(undefined)).toEqual({
      ok: false,
      errorCode: 'no-wps-api',
    });
    expect(await runWith({ Application: {} })).toEqual({
      ok: false,
      errorCode: 'api-unsupported',
    });
    expect(
      await runWith({ Application: { ActiveDocument: {} } }),
    ).toEqual({ ok: false, errorCode: 'api-unsupported' });
  });

  it('stays self-contained and excludes every historical paragraph probe', () => {
    const source = executeOneShotLayoutRead.toString();
    expect(source).toContain('PageSetup');
    expect(source).not.toContain('Paragraphs');
    expect(source).not.toContain('ParagraphFormat');
    expect(source).not.toContain('Selection');
    expect(source).not.toContain('WebOfficeSDK');
    expect(source).not.toContain('fetch(');
  });
});
