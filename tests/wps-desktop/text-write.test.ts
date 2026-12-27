import { describe, expect, it } from 'vitest';

import { readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { writeTextRange, type DesktopWriteInput } from '../../wps-desktop/src/host/text-write';
import { FakeDocument, fakeRuntime, type FakeDocumentOptions } from './fake-wps';

const TEXT = '关于通知\r这是一份合成测试文档，用于验证原文甲能否被修改。\r特此通知。\r';
const start = TEXT.indexOf('原文甲');

function setup(options: Partial<FakeDocumentOptions> = {}) {
  const doc = new FakeDocument({ text: TEXT, fullName: '/x/a.docx', ...options });
  const runtime = fakeRuntime(doc);
  const input = (patch: Partial<DesktopWriteInput> = {}): DesktopWriteInput => ({
    identity: '/x/a.docx',
    rawStart: start,
    rawEnd: start + 3,
    originalText: '原文甲',
    replacement: '改文乙',
    expectedRawAfter: TEXT.replace('原文甲', '改文乙'),
    rawBefore: TEXT,
    ...patch,
  });
  return { doc, runtime, input };
}

describe('writeTextRange', () => {
  it('writes the span and verifies the whole document', () => {
    const { doc, runtime, input } = setup();
    expect(writeTextRange(runtime, input())).toEqual({ ok: true, rawTextAfter: TEXT.replace('原文甲', '改文乙') });
    expect(doc.writes).toBe(1);
    // The new text is selected so WPS repaints it at once.
    expect(doc.selection).toEqual([start, start + 3]);
  });

  it('writes with track changes on: WPS keeps the replaced text as hidden deleted revision text', () => {
    const { doc, runtime, input } = setup({ trackRevisions: true, revisions: 2, hiddenCodes: [{ at: start - 2, count: 4 }] });
    expect(writeTextRange(runtime, input())).toEqual({ ok: true, rawTextAfter: TEXT.replace('原文甲', '改文乙') });
    expect(doc.text).toBe(TEXT.replace('原文甲', '改文乙'));
    // Story positions now hold the earlier deletion, the insertion and the new deletion.
    expect(doc.chunks.length).toBe(TEXT.length + 4 + 3);
    expect(doc.selection).toEqual([start + 4, start + 7]);
  });

  it.each([
    ['another document', { fullName: '/x/b.docx' }, {}, 'document-changed'],
    ['unknown identity', {}, { identity: null }, 'document-changed'],
    ['text changed since the read', {}, { rawBefore: `${TEXT}x` }, 'document-changed'],
    ['deleted revision text inside the span', { hiddenCodes: [{ at: start + 1, count: 2 }] }, {}, 'deleted-revision'],
    ['range text differs', {}, { originalText: '原文乙' }, 'range-mismatch'],
    ['inside a table', { tables: [[start - 2, start + 5]] as [number, number][] }, {}, 'complex-structure'],
    ['inside a field', { fields: [[start, start + 1]] as [number, number][] }, {}, 'complex-structure'],
    ['inside a content control', { contentControls: [[0, TEXT.length]] as [number, number][] }, {}, 'complex-structure'],
    ['mixed fonts', { otherFont: [[start + 1, start + 2]] as [number, number][] }, {}, 'mixed-format'],
  ] as const)('refuses without writing: %s', (_name, options, patch, reason) => {
    const { doc, runtime, input } = setup(options as Partial<FakeDocumentOptions>);
    expect(writeTextRange(runtime, input(patch as Partial<DesktopWriteInput>))).toEqual({ ok: false, kind: 'refused', reason });
    expect(doc.writes).toBe(0);
    expect(doc.text).toBe(TEXT);
  });

  it('allows an insertion inside a table-free paragraph without a format check', () => {
    const { runtime, input } = setup({ otherFont: [[0, TEXT.length]] });
    const at = TEXT.indexOf('特此');
    expect(writeTextRange(runtime, input({
      rawStart: at, rawEnd: at, originalText: '', replacement: '现', expectedRawAfter: `${TEXT.slice(0, at)}现${TEXT.slice(at)}`,
    })).ok).toBe(true);
  });

  it('guards a typed paragraph number against an automatic number', () => {
    const at = TEXT.indexOf('这是');
    const insert = (labels: Record<number, string>) => {
      const { runtime, input } = setup({ listLabels: labels });
      return writeTextRange(runtime, input({
        rawStart: at, rawEnd: at, originalText: '', replacement: '一、', expectedRawAfter: `${TEXT.slice(0, at)}一、${TEXT.slice(at)}`,
        numberingGuard: true,
      }));
    };
    expect(insert({ 1: '一、' })).toEqual({ ok: false, kind: 'refused', reason: 'numbering' });
    expect(insert({}).ok).toBe(true);
  });

  it('reports a throwing assignment that changed nothing as refused, otherwise uncertain', () => {
    const blocked = setup({ writeThrows: 'before-change' });
    expect(writeTextRange(blocked.runtime, blocked.input())).toEqual({ ok: false, kind: 'refused', reason: 'write-failed' });
    const late = setup({ writeThrows: 'after-change' });
    expect(writeTextRange(late.runtime, late.input())).toEqual({ ok: false, kind: 'uncertain' });
  });

  it('is uncertain when the re-read does not match the expected text', () => {
    const { runtime, input } = setup({ corruptWrite: '改文丙' });
    expect(writeTextRange(runtime, input())).toEqual({ ok: false, kind: 'uncertain' });
  });
});

describe('probeWriteSupport', () => {
  it('reports readable guard properties as booleans and counts only', async () => {
    const { probeWriteSupport } = await import('../../wps-desktop/src/host/text-write');
    const { runtime } = setup({ revisions: 0 });
    expect(probeWriteSupport(runtime)).toEqual({
      document: true, trackRevisions: false, revisions: 0, rangeApi: true,
      fields: true, tables: true, contentControls: true, font: true, listString: true,
    });
    expect(probeWriteSupport(null)).toMatchObject({ document: false, rangeApi: false });
    expect(probeWriteSupport(fakeRuntime(null)).document).toBe(false);
  });
});

describe('position calibration (Content.Text offsets ≠ story positions)', () => {
  const TABLE = '前文\r甲\r\u0007乙\r\u0007\r\u0007后文文挡。\r';
  const after = TABLE.indexOf('挡');

  it('writes after a table at the calibrated position', async () => {
    const { positionForTextOffset } = await import('../../wps-desktop/src/host/text-write');
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    const position = positionForTextOffset(doc.asWps(), after, doc.chunks.length, 'start');
    expect(position).toBe(after - 3);
    const outcome = writeTextRange(fakeRuntime(doc), {
      identity: '/x/a.docx', rawStart: after, rawEnd: after + 1, originalText: '挡', replacement: '档',
      expectedRawAfter: TABLE.replace('文挡', '文档'), rawBefore: TABLE,
    });
    expect(outcome.ok).toBe(true);
    expect(doc.text).toBe(TABLE.replace('文挡', '文档'));
  });

  it('keeps hidden field codes outside spans and insertions', () => {
    const text = '测试文挡已于2026年印发。\r';
    const at = text.indexOf('2026');
    const doc = new FakeDocument({ text, fullName: '/x/a.docx', hiddenCodes: [{ at, count: 5 }] });
    const runtime = fakeRuntime(doc);
    const insert = text.indexOf('印发');
    expect(writeTextRange(runtime, {
      identity: '/x/a.docx', rawStart: insert, rawEnd: insert, originalText: '', replacement: '正式',
      expectedRawAfter: `${text.slice(0, insert)}正式${text.slice(insert)}`, rawBefore: text,
    }).ok).toBe(true);
    expect(doc.text).toBe('测试文挡已于2026年正式印发。\r');
    expect(doc.chunks.filter((chunk) => chunk === '')).toHaveLength(5);
  });

  it('refuses when no story position reproduces the offset', () => {
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    // Offset between \r and \u0007 of a cell mark cannot be addressed.
    const inside = TABLE.indexOf('\u0007');
    expect(writeTextRange(fakeRuntime(doc), {
      identity: '/x/a.docx', rawStart: inside, rawEnd: inside, originalText: '', replacement: 'x',
      expectedRawAfter: `${TABLE.slice(0, inside)}x${TABLE.slice(inside)}`, rawBefore: TABLE,
    })).toEqual({ ok: false, kind: 'refused', reason: 'range-mismatch' });
    expect(doc.writes).toBe(0);
  });
});

describe('writeTextRange surrogate & multi-hunk guards', () => {
  it('refuses malformed surrogates and split surrogate pair boundaries', async () => {
    const doc = new FakeDocument({ text: '前缀𠮷后缀\r', fullName: '/x/s.docx' });
    const runtime = fakeRuntime(doc);
    const read = await readActiveDocument(runtime);
    if (!read.ok) throw new Error('unreadable');
    expect(writeTextRange(runtime, {
      identity: read.snapshot.identity, rawStart: 2, rawEnd: 3, originalText: '\uD842',
      replacement: 'X', expectedRawAfter: '前缀X\uDFB7后缀\r', rawBefore: read.snapshot.rawText,
    })).toEqual({ ok: false, kind: 'refused', reason: 'write-failed' });
    expect(writeTextRange(runtime, {
      identity: read.snapshot.identity, rawStart: 2, rawEnd: 3, originalText: 'a',
      replacement: 'b', expectedRawAfter: 'x', rawBefore: read.snapshot.rawText,
    })).toEqual({ ok: false, kind: 'refused', reason: 'range-mismatch' });
  });

  it('splits separated changes inside a mixed-format paragraph into back-to-front hunks', async () => {
    const doc = new FakeDocument({ text: '甲处错字，中间保持不变，乙处错字。\r', fullName: '/x/m.docx', otherFont: [[0, 17]] });
    const runtime = fakeRuntime(doc);
    const read = await readActiveDocument(runtime);
    if (!read.ok) throw new Error('unreadable');
    const after = '甲处正字，中间保持不变，乙处正字。\r';
    const outcome = writeTextRange(runtime, {
      identity: read.snapshot.identity, rawStart: 0, rawEnd: 17, originalText: '甲处错字，中间保持不变，乙处错字。',
      replacement: '甲处正字，中间保持不变，乙处正字。', expectedRawAfter: after, rawBefore: read.snapshot.rawText,
    });
    expect(outcome).toEqual({ ok: true, rawTextAfter: after });
    expect(doc.writes).toBe(2);
  });
});
