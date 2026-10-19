import { describe, expect, it } from 'vitest';

import { fingerprintRawText } from '../../src/document/fingerprint';
import { getHostStatus, readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { resolveWpsRuntime, type WpsDocument, type WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

function fakeRuntime(document: WpsDocument | null, build = '12.1.28496.28496'): WpsRuntime {
  return {
    WpsApplication: () => ({ Build: build, ActiveDocument: document }),
    CreateTaskPane: () => { throw new Error('not used'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
  };
}

const document = (text: string, paragraphs: number): WpsDocument => ({
  Content: { Text: text },
  Paragraphs: { Count: paragraphs },
});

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
  it('reads raw text, normalizes line endings and fingerprints the raw text', async () => {
    const raw = '关于通知\r各部门：\r特此通知。\r';
    const result = await readActiveDocument(fakeRuntime(document(raw, 3)));
    expect(result).toEqual({
      ok: true,
      snapshot: {
        rawText: raw,
        normalizedText: '关于通知\n各部门：\n特此通知。\n',
        fingerprint: await fingerprintRawText(raw),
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
      Paragraphs: { Count: 1 },
    } as WpsDocument;
    expect(await readActiveDocument(fakeRuntime(broken))).toEqual({ ok: false, code: 'read_failed' });
  });
});
