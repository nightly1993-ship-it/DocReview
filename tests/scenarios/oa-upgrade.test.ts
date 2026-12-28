import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeLineEndings } from '../../src/document/normalizer';
import { resolveIssues } from '../../src/review/core/local-resolver';
import { createOfficialRuleCatalog } from '../../src/review/core/official-rule-catalog';
import { executeOneShotNumberingConvert } from '../../src/wps/one-shot-numbering-convert';
import { executeOneShotNumberingRead } from '../../src/wps/one-shot-numbering-read';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';
import { readActiveDocumentText } from '../../src/wps/wps-read';
import { CHINESE_LIST, numberingEditor, VERIFIED_SCRIPTS } from '../fixtures/native-numbering-editor';
import { officialDocuments } from '../fixtures/official-documents';
import { OA_20261228 } from '../fixtures/wps-build';

const catalog = createOfficialRuleCatalog();
const originalText = '请复核登记信悉。';
const suggestedText = '请复核登记信息。';
function locate(text: string) {
  const snapshot = normalizeLineEndings(text);
  return resolveIssues({
    normalizedText: snapshot.normalizedText, boundaryMap: snapshot.normalizedBoundaryToRawBoundary, catalog,
    candidates: [{ originalText, suggestedText, explanation: '合成错字', ruleId: 'typo-correction' }],
  });
}
afterEach(() => vi.unstubAllGlobals());

describe.each([
  { version: 'upgraded', scripts: OA_20261228 },
  { version: 'original', scripts: VERIFIED_SCRIPTS },
])('$version WPS: locate, edit and re-read', ({ scripts }) => {
  it.each(officialDocuments)('$kind with a hidden duplicate, table and mixed numbering', async ({ opening, ending }) => {
    const first = opening.length;
    const body = ['工作范围', '资料收集', originalText, '表1：登记情况', '待核验', '任务分工', '三、补充说明'];
    const lines = [...opening, ...body, ...ending, ''];
    const expected = lines.join('\r');
    // A deleted copy of exactly the same sentence precedes the one still visible.
    const hidden = expected.indexOf(originalText);
    const raw = expected.slice(0, hidden) + originalText + expected.slice(hidden);
    const editor = numberingEditor(raw, {
      scripts, tracked: true, nativeAck: true, deleted: [[hidden, hidden + originalText.length]],
      lists: { 7: CHINESE_LIST },
      paragraph: i => {
        if (i === first || i === first + 5) return { list: 7, level: 0 };
        if (i === first + 1) return { list: 7, level: 1 };
        return i === first + 4 ? { table: true } : {};
      },
    });
    const read = await readActiveDocumentText(editor.api);
    if (!read.ok) throw new Error(read.errorCode);
    expect(read.text).toBe(expected);
    expect(locate(raw).rejected).toEqual([{ candidateIndex: 0, reason: 'source-ambiguous' }]);
    const { resolved, rejected } = locate(read.text);
    expect(rejected).toEqual([]);
    expect(resolved).toHaveLength(1);
    const range = resolved[0]!.rawRange;
    expect(range.start).toBe(hidden);
    const snapshot = editor.visible();
    expect(await executeOneShotNumberingRead({ text: snapshot })).toMatchObject({
      ok: true, tableLines: [first + 5], paragraphs: [
        { line: first + 1, label: '一、', level: 0 },
        { line: first + 2, label: '（一）', level: 1 },
        { line: first + 6, label: '二、', level: 0 },
      ],
    });
    expect(editor.state.writes).toHaveLength(0);
    const write = await executeOneShotWrite({
      phase: 'write', originalText, suggestedText, rawStart: range.start, rawEnd: range.end,
    });
    expect(write).toMatchObject({ ok: true });
    const corrected = expected.replace(originalText, suggestedText);
    expect(await readActiveDocumentText(editor.api)).toEqual({ ok: true, text: corrected });
    const offset = raw.lastIndexOf('悉');
    expect(editor.state.writes).toEqual([{ start: offset, end: offset + 1, text: '息' }]);
    expect(editor.raw()).toBe(raw.slice(0, offset + 1) + '息' + raw.slice(offset + 1));
    expect(locate(corrected).rejected).toEqual([{ candidateIndex: 0, reason: 'source-not-found' }]);
    expect(await executeOneShotNumberingRead({ text: snapshot })).toEqual({ ok: false, errorCode: 'text-mismatch' });

    // Change one nested label only. The later sibling keeps its number as text,
    // while the earlier parent remains automatic and the manually typed third item is untouched.
    expect(await executeOneShotNumberingConvert({
      text: editor.visible(), line: first + 2, oldLabel: '（一）', newLabel: '（1）',
    })).toMatchObject({ ok: true, converted: [{ line: first + 2, label: '（1）' }, { line: first + 6, label: '二、' }] });
    expect(editor.labels()).toEqual(['一、']);
    expect(editor.state.unacknowledged).toBe(0);
    const final = corrected.replace('\r资料收集\r', '\r（1）资料收集\r').replace('\r任务分工\r', '\r二、任务分工\r');
    expect(await readActiveDocumentText(editor.api)).toEqual({ ok: true, text: final });
  });
});
