import { describe, expect, it, vi } from 'vitest';

import {
  executeOneShotWebOfficeRead,
  type WebOfficeParagraphSpan,
} from '../../src/wps/one-shot-weboffice-read';

async function runWithGlobals(
  globals: Record<string, unknown>,
  spans: readonly WebOfficeParagraphSpan[],
) {
  const runtime = globalThis as Record<string, unknown>;
  const keys = [
    'WebOfficeSDK',
    'webOfficeSDK',
    'wpsInstance',
    'webOfficeInstance',
    'officeInstance',
    '__wpsInstance__',
    'jssdk',
    'doccenter',
    'wpsPreview',
    'wpsOffice',
    'officeSdk',
    'wpsDoc',
    'wwo',
    'iWebOffice',
    'ecology',
    'weaver',
    'docCenter',
    'wpsClient',
    'WpsClient',
    'wps_opendoc',
    'weaverWps',
    'fooWpsBar',
  ];
  const previous = new Map(
    keys.map((key) => [key, runtime[key]] as const),
  );
  for (const key of keys) {
    if (key in globals) runtime[key] = globals[key];
    else delete runtime[key];
  }
  try {
    return await executeOneShotWebOfficeRead(spans);
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete runtime[key];
      else runtime[key] = value;
    }
  }
}

describe('executeOneShotWebOfficeRead', () => {
  it('reads Font and ParagraphFormat from an existing SDK instance without init', async () => {
    const init = vi.fn();
    const instance = {
      ready: vi.fn(async () => undefined),
      Application: {
        ActiveDocument: {
          Range: vi.fn(() => ({
            Font: {
              Name: 'Times New Roman',
              NameFarEast: '仿宋_GB2312',
              Size: 16,
              Spacing: 0,
              Scaling: 100,
            },
            ParagraphFormat: {
              CharacterUnitFirstLineIndent: 2,
              LineSpacingRule: 4,
              LineSpacing: 28,
              Alignment: 3,
              SpaceBefore: 0,
              SpaceAfter: 0,
              WidowControl: false,
            },
          })),
        },
      },
    };
    const result = await runWithGlobals(
      {
        WebOfficeSDK: { init, instances: [instance] },
      },
      [{ start: 0, end: 25 }],
    );

    expect(init).not.toHaveBeenCalled();
    expect(instance.ready).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      sdkPresent: true,
      instanceAvailable: true,
      hit: 'WebOfficeSDK',
      paragraphs: [
        {
          start: 0,
          end: 25,
          fontName: '仿宋_GB2312',
          size: 16,
          spacing: 0,
          scaling: 100,
          firstLineIndent: 2,
          lineSpacingRule: 4,
          lineSpacing: 28,
          alignment: 3,
          spaceBefore: 0,
          spaceAfter: 0,
          widowControl: false,
        },
      ],
    });
  });

  it('reads Font from the literal jssdk global without calling init', async () => {
    const init = vi.fn();
    const result = await runWithGlobals(
      {
        jssdk: {
          init,
          Application: {
            ActiveDocument: {
              Range: vi.fn(() => ({ Font: { Name: '仿宋_GB2312', Size: 16 } })),
            },
          },
        },
      },
      [{ start: 0, end: 25 }],
    );

    expect(init).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      sdkPresent: false,
      instanceAvailable: true,
      hit: 'jssdk',
      paragraphs: [{ fontName: '仿宋_GB2312', size: 16 }],
    });
  });

  it('finds Application on a bounded matching global name', async () => {
    const init = vi.fn();
    const result = await runWithGlobals(
      {
        fooWpsBar: {
          init,
          Application: {
            ActiveDocument: {
              Range: vi.fn(() => ({ Font: { Name: '黑体', Size: 16 } })),
            },
          },
        },
      },
      [{ start: 0, end: 8 }],
    );

    expect(init).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      sdkPresent: false,
      instanceAvailable: true,
      hit: 'fooWpsBar',
      paragraphs: [{ fontName: '黑体', size: 16 }],
    });
  });

  it('returns sdk=0 equivalent state without throwing when WebOfficeSDK is absent', async () => {
    await expect(
      runWithGlobals({}, [{ start: 0, end: 4 }]),
    ).resolves.toMatchObject({
      ok: true,
      sdkPresent: false,
      instanceAvailable: false,
      paragraphs: [{ start: 0, end: 4 }],
    });
  });

  it('bounds and rejects invalid spans before touching the instance', async () => {
    const range = vi.fn();
    const result = await runWithGlobals(
      {
        WebOfficeSDK: {
          instances: [
            {
              Application: { ActiveDocument: { Range: range } },
            },
          ],
        },
      },
      [
        { start: -1, end: 2 },
        { start: 4, end: 2 },
        { start: 0.5, end: 2 },
        ...Array.from({ length: 9 }, (_, index) => ({
          start: index,
          end: index + 1,
        })),
      ],
    );

    expect(range).toHaveBeenCalledTimes(8);
    expect(result.paragraphs).toHaveLength(8);
  });
});
