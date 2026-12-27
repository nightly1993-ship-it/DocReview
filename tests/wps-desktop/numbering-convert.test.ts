import { describe, expect, it } from 'vitest';

import { readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { convertNumberingChange } from '../../wps-desktop/src/host/numbering-convert';
import { FakeDocument, fakeRuntime, type FakeDocumentOptions } from './fake-wps';

// Lines: 1 title, 2 一、总体要求 (A), 3 body, 4 二、组织部署 (A), 5 三、工作安排 (A), 6 一、附则要求 (B).
const TEXT = '关于通知\r总体要求\r正文。\r组织部署\r工作安排\r附则要求\r';
const LISTS = { 1: 'A', 3: 'A', 4: 'A', 5: 'B' };
const CHANGE = { line: 4, oldLabel: '二、', newLabel: '三、', rest: '组织部署' };

async function setup(options: Partial<FakeDocumentOptions> = {}) {
  const doc = new FakeDocument({ text: TEXT, fullName: '/x/a.docx', autoLists: LISTS, ...options });
  const runtime = fakeRuntime(doc);
  const read = await readActiveDocument(runtime);
  if (!read.ok) throw new Error('unreadable');
  return { doc, runtime, snapshot: read.snapshot };
}
const labels = (doc: FakeDocument) => [0, 1, 2, 3, 4, 5].map((p) => doc.listFormatOf(p).ListString);

describe('convertNumberingChange', () => {
  it('freezes the later items of the same list and writes the new number, keeping every other number', async () => {
    const { doc, runtime, snapshot } = await setup();
    const outcome = convertNumberingChange(runtime, snapshot, CHANGE);
    expect(outcome).toEqual({ ok: true, rawTextAfter: '关于通知\r总体要求\r正文。\r三、组织部署\r三、工作安排\r附则要求\r', frozen: 1 });
    expect(doc.text).toBe('关于通知\r总体要求\r正文。\r三、组织部署\r三、工作安排\r附则要求\r');
    // The first item keeps its automatic 一、; the other list keeps its own 一、.
    expect(labels(doc)).toEqual(['', '一、', '', '', '', '一、']);
  });

  it('removes the number when the new label is empty', async () => {
    const { doc, runtime, snapshot } = await setup();
    expect(convertNumberingChange(runtime, snapshot, { ...CHANGE, newLabel: '' })).toMatchObject({ ok: true, frozen: 1 });
    expect(doc.text).toBe('关于通知\r总体要求\r正文。\r组织部署\r三、工作安排\r附则要求\r');
  });

  it('hands a line that already carries the typed number back as a text edit', async () => {
    const { runtime, snapshot } = await setup({ text: TEXT.replace('组织部署', '二、组织部署'), autoLists: { 1: 'A', 4: 'A', 5: 'B' } });
    expect(convertNumberingChange(runtime, snapshot, CHANGE)).toEqual({ ok: false, kind: 'typed', line: 4 });
  });

  it('refuses before writing: revisions, a different number, track changes', async () => {
    for (const [options, change, reason] of [
      [{ revisions: 1 }, CHANGE, 'revisions'],
      [{ trackRevisions: true }, CHANGE, 'track-changes'],
      [{}, { ...CHANGE, oldLabel: '五、' }, 'not-found'],
    ] as const) {
      const { doc, runtime, snapshot } = await setup(options);
      expect(convertNumberingChange(runtime, snapshot, change)).toEqual({ ok: false, kind: 'refused', reason });
      expect(doc.text).toBe(TEXT);
      expect(doc.removed.size).toBe(0);
    }
  });

  it('stops as uncertain when the host does not remove the number', async () => {
    const { runtime, snapshot } = await setup({ removeIgnored: true });
    expect(convertNumberingChange(runtime, snapshot, CHANGE)).toEqual({ ok: false, kind: 'uncertain' });
  });

  it('appends space when TrailingCharacter is 1 and refuses invalid newLabel', async () => {
    const { doc, runtime, snapshot } = await setup({ trailingCharacter: 1 });
    const outcome = convertNumberingChange(runtime, snapshot, CHANGE);
    expect(outcome).toEqual({ ok: true, rawTextAfter: '关于通知\r总体要求\r正文。\r三、 组织部署\r三、 工作安排\r附则要求\r', frozen: 1 });
    expect(doc.text).toBe('关于通知\r总体要求\r正文。\r三、 组织部署\r三、 工作安排\r附则要求\r');

    const bad = await setup();
    expect(convertNumberingChange(bad.runtime, bad.snapshot, { ...CHANGE, newLabel: '二、' })).toEqual({ ok: false, kind: 'refused', reason: 'unsupported' });
    expect(convertNumberingChange(bad.runtime, bad.snapshot, { ...CHANGE, newLabel: '三、 bad' })).toEqual({ ok: false, kind: 'refused', reason: 'unsupported' });
  });
});
