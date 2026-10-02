import { describe, expect, it } from 'vitest';

import { readActiveDocumentText } from '../../src/wps/wps-read';
import { MAX_TEXT_LENGTH } from '../../src/wps/read-protocol';
import { createFakeWpsApi } from '../../src/testing/wps/fake-wps-api';

describe('readActiveDocumentText (PoC-verified path)', () => {
  it('reads the PoC short document `test\\r`', async () => {
    const attempt = await readActiveDocumentText(createFakeWpsApi());
    expect(attempt).toEqual({ ok: true, text: 'test\r' });
  });

  it('handles fully thenable property chains', async () => {
    const attempt = await readActiveDocumentText(
      createFakeWpsApi({
        activeDocumentIsThenable: true,
        contentIsThenable: true,
        textIsThenable: true,
      }),
    );
    expect(attempt).toEqual({ ok: true, text: 'test\r' });
  });

  it('fails closed when the API or Application is missing', async () => {
    expect(
      await readActiveDocumentText(createFakeWpsApi({ missing: 'api' })),
    ).toEqual({ ok: false, errorCode: 'no-wps-api' });
    expect(
      await readActiveDocumentText(createFakeWpsApi({ missing: 'application' })),
    ).toEqual({ ok: false, errorCode: 'no-wps-api' });
    expect(await readActiveDocumentText(null)).toEqual({
      ok: false,
      errorCode: 'no-wps-api',
    });
    expect(await readActiveDocumentText('not-an-api')).toEqual({
      ok: false,
      errorCode: 'no-wps-api',
    });
  });

  it('fails closed when ActiveDocument or Content is missing', async () => {
    expect(
      await readActiveDocumentText(
        createFakeWpsApi({ missing: 'active-document' }),
      ),
    ).toEqual({ ok: false, errorCode: 'api-unsupported' });
    expect(
      await readActiveDocumentText(createFakeWpsApi({ missing: 'content' })),
    ).toEqual({ ok: false, errorCode: 'api-unsupported' });
  });

  it('rejects a non-string Text value', async () => {
    const attempt = await readActiveDocumentText(
      createFakeWpsApi({ textValue: 42 }),
    );
    expect(attempt).toEqual({ ok: false, errorCode: 'not-string' });
  });

  it('rejects text larger than the cap', async () => {
    const oversized = 'a'.repeat(MAX_TEXT_LENGTH + 1);
    const attempt = await readActiveDocumentText(
      createFakeWpsApi({ textValue: oversized }),
    );
    expect(attempt).toEqual({ ok: false, errorCode: 'text-too-large' });
  });

  it('respects a smaller caller-supplied cap', async () => {
    const attempt = await readActiveDocumentText(
      createFakeWpsApi({ textValue: 'abcdef' }),
      3,
    );
    expect(attempt).toEqual({ ok: false, errorCode: 'text-too-large' });
  });

  it('fails closed to unknown on a thrown read', async () => {
    const attempt = await readActiveDocumentText(
      createFakeWpsApi({ throwOnText: true }),
    );
    expect(attempt).toEqual({ ok: false, errorCode: 'unknown' });
  });
});
