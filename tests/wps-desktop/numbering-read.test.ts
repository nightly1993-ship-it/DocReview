import { describe, expect, it } from 'vitest';

import { readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { readLiveNumbering } from '../../wps-desktop/src/host/numbering-read';
import { FakeDocument, fakeRuntime } from './fake-wps';

const TEXT = '关于通知\r各部门：\r总体要求\r工作目标\r正文。\r组织部署\r';

async function numberingOf(doc: FakeDocument) {
  const runtime = fakeRuntime(doc);
  const read = await readActiveDocument(runtime);
  if (!read.ok) throw new Error('unreadable');
  return readLiveNumbering(runtime, read.snapshot);
}

describe('readLiveNumbering', () => {
  it('maps list labels and levels to lines of the review text', async () => {
    const result = await numberingOf(new FakeDocument({ text: TEXT, fullName: '/x/a.docx', listLabels: { 2: '一、', 3: '（一）', 5: '二、' } }));
    expect(result?.numbering).toEqual({ source: 'live-editor', paragraphs: [
      { line: 3, level: 0, label: '一、' }, { line: 4, level: 1, label: '（一）' }, { line: 6, level: 0, label: '二、' },
    ] });
    expect([...result!.paragraphOfLine]).toEqual([[3, 3], [4, 4], [6, 6]]);
  });

  it('reports a document without automatic numbers as an empty list', async () => {
    expect((await numberingOf(new FakeDocument({ text: TEXT, fullName: '/x/a.docx' })))?.numbering.paragraphs).toEqual([]);
  });

  it('counts table cells as lines and leaves numbered cells out', async () => {
    const table = '前文\r甲\r\u0007乙\r\u0007\r\u0007总体要求\r';
    const result = await numberingOf(new FakeDocument({ text: table, fullName: '/x/a.docx', tables: [[3, 11]], listLabels: { 1: '1.', 4: '一、' } }));
    expect(result?.numbering.paragraphs).toEqual([{ line: 5, level: 0, label: '一、' }]);
  });

  it('gives up when the text changed since the snapshot', async () => {
    const doc = new FakeDocument({ text: TEXT, fullName: '/x/a.docx', listLabels: { 2: '一、' } });
    const runtime = fakeRuntime(doc);
    const read = await readActiveDocument(runtime);
    if (!read.ok) throw new Error('unreadable');
    doc.text = `${TEXT}新增。\r`;
    expect(readLiveNumbering(runtime, read.snapshot)).toBeNull();
  });

  it('skips deleted tracked paragraphs and returns tableLines', async () => {
    const doc = new FakeDocument({
      text: '关于通知\r甲\r\u0007总体要求\r',
      fullName: '/x/del.docx',
      deletedMarks: [5],
      tables: [[5, 8]],
      listLabels: { 2: '一、' },
    });
    const result = await numberingOf(doc);
    expect(result?.tableLines).toEqual([2]);
    expect(result?.numbering.paragraphs).toEqual([{ line: 3, level: 0, label: '一、' }]);
  });
});
