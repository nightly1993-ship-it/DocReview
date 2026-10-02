import { describe, expect, it } from 'vitest';
import { buildLayoutReport, mergeDocxParagraphMetrics } from '../../src/layout/report';
import { parseDocxParagraphMetrics } from '../../src/layout/docx-paragraph-metrics';
import { buildDocxZip, compliantDocumentXml } from '../fixtures/docx-fixtures';
import type { ParagraphMetrics } from '../../src/layout/values';

const valid: ParagraphMetrics = { prefix: '合成正文', fontName: '仿宋_GB2312', size: 16,
  spacing: 0, scaling: 100, firstLineIndent: 2, lineSpacing: 28,
  alignment: 3, spaceBefore: 0, spaceAfter: 0, widowControl: false };
const body = (paragraphs: ParagraphMetrics[]) =>
  mergeDocxParagraphMetrics(buildLayoutReport({}), paragraphs).items.find(item => item.id === 'body');

describe('saved DOCX evidence completeness', () => {
  it('does not discard an unread paragraph', () => {
    expect(body([valid])?.status).toBe('match');
    expect(body([valid, { prefix: '另一段' }])?.status).toBe('unchecked');
    expect(body([valid, { ...valid, size: undefined }])?.status).toBe('unchecked');
    expect(body([{ prefix: '另一段' }])?.status).toBe('unchecked');
  });
  it('keeps a proven mismatch when other paragraphs are unknown', () => {
    expect(body([{ ...valid, size: 12 }, { prefix: '另一段' }])?.status).toBe('mismatch');
  });
  it.each([{ size: 21.5 }, { lineSpacing: 37.35 }])('compares saved points without pixel guessing: %j', fields => {
    expect(body([{ ...valid, ...fields }])?.status).toBe('mismatch');
  });
  it.each([
    ['<w:r><w:rPr><w:rFonts w:eastAsia="宋体"/><w:sz w:val="24"/><w:spacing w:val="0"/><w:w w:val="100"/></w:rPr><w:t>不同格式</w:t></w:r>', 'mismatch'],
    ['<w:r><w:t>未知继承</w:t></w:r>', 'unchecked'],
    ['<w:r><w:rPr><w:rFonts w:eastAsia="宋体"/><w:sz w:val="24"/></w:rPr></w:r>', 'match'],
  ])('checks later visible runs and excludes empty runs', async (run, status) => {
    const xml = compliantDocumentXml().replace('</w:p>', `${run}</w:p>`);
    const parsed = await parseDocxParagraphMetrics(buildDocxZip([{ name: 'word/document.xml', content: xml }]));
    if ('error' in parsed) throw new Error(parsed.error);
    expect(body(parsed.paragraphs)?.status).toBe(status);
  });
});
