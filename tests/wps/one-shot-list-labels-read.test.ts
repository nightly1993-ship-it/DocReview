import { afterEach, describe, expect, it } from 'vitest';
import { executeOneShotListLabelsRead } from '../../src/wps/one-shot-list-labels-read';

function paragraph(listString: unknown) {
  return {
    Range: {
      ListFormat: { ListString: listString },
    },
  };
}

function installApi(paragraphs: unknown[] | null, count?: number): void {
  const collection =
    paragraphs === null
      ? {}
      : {
          Count: count ?? paragraphs.length,
          Item(index: number) {
            return paragraphs[index - 1];
          },
        };
  (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi = {
    Application: {
      ActiveDocument: {
        Paragraphs: collection,
      },
    },
  };
}

describe('executeOneShotListLabelsRead', () => {
  afterEach(() => {
    delete (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  });

  it('returns bounded labels when ListString is readable', async () => {
    installApi([
      paragraph(''),
      paragraph('（一）\t'),
      paragraph('（二）'),
      paragraph('   '),
    ]);
    const outcome = await executeOneShotListLabelsRead();
    expect(outcome).toEqual({
      ok: true,
      scanned: 4,
      labeled: 2,
      samples: ['（一）', '（二）'],
    });
  });

  it('skips labels that are too long or contain CR but keeps the API readable', async () => {
    installApi([paragraph('（一）'.repeat(20)), paragraph('一\r二')]);
    await expect(executeOneShotListLabelsRead()).resolves.toEqual({
      ok: true,
      scanned: 2,
      labeled: 0,
      samples: [],
    });
  });

  it('fails closed without ListFormat', async () => {
    installApi([{ Range: {} }]);
    await expect(executeOneShotListLabelsRead()).resolves.toEqual({
      ok: false,
      errorCode: 'api-unsupported',
    });
  });

  it('fails closed without WPS', async () => {
    await expect(executeOneShotListLabelsRead()).resolves.toEqual({
      ok: false,
      errorCode: 'no-wps-api',
    });
  });
});
