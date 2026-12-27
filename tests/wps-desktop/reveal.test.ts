import { describe, expect, it } from 'vitest';

import { revealParagraph, revealTextSpan } from '../../wps-desktop/src/host/reveal';
import { FakeDocument, fakeRuntime } from './fake-wps';

const TABLE = '前文\r甲\r\u0007乙\r\u0007\r\u0007后文文挡。\r结尾。\r';

describe('revealTextSpan', () => {
  it('selects a span after a table at calibrated story positions', () => {
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    const at = TABLE.indexOf('文挡');
    const outcome = revealTextSpan(fakeRuntime(doc), { identity: '/x/a.docx', rawText: TABLE, rawStart: at, rawEnd: at + 2, expected: '文挡' });
    expect(outcome).toEqual({ ok: true });
    expect(doc.chunks.slice(...doc.selection!).join('')).toBe('文挡');
    expect(doc.writes).toBe(0);
  });

  it('refuses when the document or its text is not the one the target came from', () => {
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    const at = TABLE.indexOf('文挡');
    const input = { identity: '/x/a.docx', rawText: TABLE, rawStart: at, rawEnd: at + 2, expected: '文挡' };
    expect(revealTextSpan(fakeRuntime(doc), { ...input, identity: '/x/b.docx' })).toEqual({ ok: false, reason: 'document-changed' });
    expect(revealTextSpan(fakeRuntime(doc), { ...input, rawText: `${TABLE}x` })).toEqual({ ok: false, reason: 'document-changed' });
    expect(revealTextSpan(fakeRuntime(doc), { ...input, expected: '后文' })).toEqual({ ok: false, reason: 'range-mismatch' });
    expect(doc.selection).toBeNull();
  });
});

describe('revealParagraph', () => {
  it('selects the paragraph without its mark, counting table cells as paragraphs', () => {
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    const binding = { identity: '/x/a.docx', rawText: TABLE };
    expect(revealParagraph(fakeRuntime(doc), { ...binding, paragraph: 5 })).toEqual({ ok: true });
    expect(doc.chunks.slice(...doc.selection!).join('')).toBe('后文文挡。');
    expect(revealParagraph(fakeRuntime(doc), { ...binding, paragraph: 1 })).toEqual({ ok: true });
    expect(doc.chunks.slice(...doc.selection!).join('')).toBe('前文');
  });

  it('refuses out-of-range numbers and a document edited since the check', () => {
    const doc = new FakeDocument({ text: TABLE, fullName: '/x/a.docx' });
    expect(revealParagraph(fakeRuntime(doc), { identity: '/x/a.docx', rawText: TABLE, paragraph: 99 })).toEqual({ ok: false, reason: 'range-mismatch' });
    doc.text = `新增。\r${TABLE}`;
    expect(revealParagraph(fakeRuntime(doc), { identity: '/x/a.docx', rawText: TABLE, paragraph: 1 })).toEqual({ ok: false, reason: 'document-changed' });
    expect(doc.selection).toBeNull();
  });
});
