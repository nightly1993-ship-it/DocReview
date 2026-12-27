import { describe, expect, it } from 'vitest';

import { fingerprintRawText } from '../../src/document/fingerprint';
import { getHostStatus, readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { resolveWpsRuntime, type WpsDocument } from '../../wps-desktop/src/host/wps-runtime';
import { FakeDocument, fakeRuntime } from './fake-wps';

describe('wps-desktop host runtime', () => {
  it('resolves only an object exposing WpsApplication', () => {
    const runtime = fakeRuntime(null);
    expect(resolveWpsRuntime({ wps: runtime })).toBe(runtime);
    expect(resolveWpsRuntime({})).toBeNull();
    expect(resolveWpsRuntime({ wps: { WpsApplication: 1 } })).toBeNull();
    expect(resolveWpsRuntime(undefined)).toBeNull();
  });

  it('reports the WPS build, or unavailable outside WPS or when the app throws', () => {
    expect(getHostStatus(fakeRuntime(null))).toEqual({ kind: 'ready', build: '12.1.28496.28496' });
    expect(getHostStatus(null)).toEqual({ kind: 'unavailable' });
    const throwing = { ...fakeRuntime(null), WpsApplication: () => { throw new Error('gone'); } };
    expect(getHostStatus(throwing)).toEqual({ kind: 'unavailable' });
  });
});

describe('readActiveDocument', () => {
  it('reads raw text, normalizes line endings, maps boundaries and fingerprints the raw text', async () => {
    const raw = '关于通知\r各部门：\r特此通知。\r';
    const result = await readActiveDocument(fakeRuntime(new FakeDocument({ text: raw, fullName: '/x/a.docx' })));
    expect(result).toEqual({
      ok: true,
      snapshot: {
        rawText: raw,
        normalizedText: '关于通知\n各部门：\n特此通知。\n',
        boundaryMap: Array.from({ length: raw.length + 1 }, (_, index) => index),
        fingerprint: await fingerprintRawText(raw),
        identity: '/x/a.docx',
        paragraphCount: 3,
        characterCount: 13,
      },
    });
  });

  it('fails closed with a code and no text when the host, document or read is missing', async () => {
    expect(await readActiveDocument(null)).toEqual({ ok: false, code: 'host_unavailable' });
    expect(await readActiveDocument(fakeRuntime(null))).toEqual({ ok: false, code: 'no_active_document' });
    const broken = {
      get Content(): never { throw new Error('busy'); },
      Paragraphs: { Count: 1, Item: () => { throw new Error('unused'); } },
    } as unknown as WpsDocument;
    const runtime = { ...fakeRuntime(null), WpsApplication: () => ({ Build: '1', ActiveDocument: broken }) };
    expect(await readActiveDocument(runtime)).toEqual({ ok: false, code: 'read_failed' });
  });

  it('reports a null identity when WPS exposes no document name', async () => {
    const doc = new FakeDocument({ text: '正文\r', fullName: '' });
    const result = await readActiveDocument(fakeRuntime(doc));
    expect(result.ok && result.snapshot.identity).toBeNull();
  });

  it('rejects non-string Content.Text and excludes U+0007 from characterCount', async () => {
    const nonString = {
      Content: { Text: undefined },
      Paragraphs: { Count: 0, Item: () => { throw new Error('unused'); } },
    } as unknown as WpsDocument;
    const runtime = { ...fakeRuntime(null), WpsApplication: () => ({ Build: '1', ActiveDocument: nonString }) };
    expect(await readActiveDocument(runtime)).toEqual({ ok: false, code: 'read_failed' });

    const tableDoc = new FakeDocument({ text: '甲\r\u0007乙\r\u0007', fullName: '/x/t.docx' });
    const tableRead = await readActiveDocument(fakeRuntime(tableDoc));
    expect(tableRead.ok && tableRead.snapshot.characterCount).toBe(2);
  });
});
