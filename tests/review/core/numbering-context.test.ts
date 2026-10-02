import { describe, expect, it } from 'vitest';
import { numberingReadingView, numberingWriteReason, parseReviewNumbering, protectNumberingSuggestions } from '../../../src/review/core/numbering-context';
import { parseReviewRequest } from '../../../src/review/messages';
import { API_ADAPTERS, reviewUserPrompt } from '../../../src/review/provider/api-adapters';
import { createDeepSeekPreset } from '../../../src/review/provider/provider-profile';

const text = '财务任务\n全面预算管理：抓好预算编制\n普通正文';
const numbering = { source: 'saved-docx' as const, paragraphs: [{ line: 2, level: 0, pattern: '（%1）', label: '（一）' }] };
const request = { requestId: 'numbering-test', text, profile: 'official-v1', locale: 'zh-CN', numbering };
const originalText = '全面预算管理：抓好预算编制';

describe('numbering request and independent write protection', () => {
  it('strictly roundtrips metadata while preserving source text', () => {
    const parsed = parseReviewRequest(request);
    expect(parsed).toEqual({ ok: true, value: request });
    if (parsed.ok) expect(parsed.value.numbering).not.toBe(numbering);
  });

  it('rejects unknown identifiers, wrong bounds, duplicates, sparse arrays and getters without invoking them', () => {
    const bad: unknown[] = [
      { ...numbering, fileid: 'secret' }, { ...numbering, source: 'live' },
      { ...numbering, paragraphs: [{ line: 0, level: 0 }] },
      { ...numbering, paragraphs: [{ line: 4, level: 0 }] },
      { ...numbering, paragraphs: [{ line: 2, level: 9 }] },
      { ...numbering, paragraphs: [{ line: 2, level: 0, offset: 1 }] },
      { ...numbering, paragraphs: [{ line: 2, level: 0, pattern: '\nx' }] },
      ...['', 'x'.repeat(65), '一\n二', '一\t二', '\u007f', undefined].map((label) => ({ ...numbering, paragraphs: [{ line: 2, level: 0, label }] })),
      { ...numbering, paragraphs: [...numbering.paragraphs, ...numbering.paragraphs] },
      { ...numbering, paragraphs: Array.from({ length: 2001 }, (_, i) => ({ line: i + 1, level: 0 })) },
      { ...numbering, paragraphs: new Array<unknown>(1) },
      { ...numbering, get paragraphs() { throw new Error('must not invoke'); } },
      { ...numbering, paragraphs: [{ get line() { throw new Error('must not invoke'); }, level: 0 }] },
      { ...numbering, paragraphs: Object.defineProperty([], '0', { get() { throw new Error('must not invoke'); } }) },
    ];
    for (const metadata of bad) {
      expect(parseReviewNumbering(metadata, text)).toBeNull();
      expect(parseReviewRequest({ ...request, numbering: metadata }).ok).toBe(false);
    }
    expect(parseReviewRequest({ ...request, numbering: undefined }).ok).toBe(false);
  });

  it.each(Object.keys(API_ADAPTERS) as (keyof typeof API_ADAPTERS)[])('includes metadata and numbering instructions with %s', (api) => {
    const adapter = API_ADAPTERS[api];
    const body = adapter.buildReviewBody({ ...createDeepSeekPreset(), api }, 'none', request);
    expect(body).toContain('已有自动编号的段落不得再添加文字编号');
    expect(body).toContain('编号遗漏、跳号、重号和层级不一致');
    expect(body).toContain('编号未知或读取失败不等于停止检查');
    expect(body).toContain('将新增段首序号转为手动处理');
    expect(body).not.toContain('（%1）');
    expect(body).toContain('（一）');
    expect(body).toContain('唯一依据');
    expect(body).not.toContain('numId');
    expect(body).not.toContain('fileid');
    expect(body.split(originalText)).toHaveLength(2);
  });

  it('sends a single lossless source with labels separate from editable text', () => {
    const source = '标题\n 含"引号"\\路径\t及空格 \n\n末段';
    const prompt = reviewUserPrompt({ ...request, text: source });
    const rows = prompt.split('正文数据：\n')[1]!.split('\n').map((line) => JSON.parse(line) as { text: string; automaticNumber?: string });
    expect(rows.map((row) => row.text).join('\n')).toBe(source);
    expect(rows[1]?.automaticNumber).toBe('（一）');
    expect(rows[0]).not.toHaveProperty('automaticNumber');
    const unknown = reviewUserPrompt({ ...request, numbering: { source: 'saved-docx', paragraphs: [{ line: 2, level: 0 }] } });
    expect(unknown).toContain('已有自动编号，具体序号未确认');
    expect(unknown).not.toContain('（一）');
    const plain = reviewUserPrompt({ ...request, numbering: undefined });
    expect(plain.endsWith(text)).toBe(true);
    expect(plain.split(originalText)).toHaveLength(2);
  });

  it('renders known labels inline and marks unsupported labels without inventing a number', () => {
    expect(numberingReadingView(text, numbering)).toBe('财务任务\n（一） 全面预算管理：抓好预算编制\n普通正文');
    expect(numberingReadingView(text, { source: 'saved-docx', paragraphs: [{ line: 2, level: 0 }] })).toContain('〔已有自动编号，具体序号未确认〕 全面预算管理');
    expect(request.text).toBe(text);
    expect(reviewUserPrompt({ ...request, numbering: undefined })).not.toContain('编号阅读视图（文档数据');
  });

  it.each(['（一）', '(1) ', '一、', '1. ', '1.2. ', '①', 'A) ', '• '])('blocks new %s regardless of model rule/explanation', (prefix) => {
    const issue = { originalText, suggestedText: prefix + originalText };
    expect(numberingWriteReason(issue, text, numbering)).toContain('已有自动编号');
    expect(numberingWriteReason(issue, text)).toContain('无法确认');
  });

  it('detects insertions at later paragraph starts in a multi-paragraph excerpt', () => {
    expect(numberingWriteReason({ originalText: text, suggestedText: text.replace(originalText, '（一）' + originalText) }, text, numbering)).toContain('已有自动编号');
  });

  it('keeps ordinary text corrections and existing manual numbering corrections writable', () => {
    expect(numberingWriteReason({ originalText, suggestedText: originalText.replace('抓好', '做好') }, text, numbering)).toBeNull();
    expect(numberingWriteReason({ originalText: '（二）正文', suggestedText: '（三）正文' }, '（二）正文')).toBeNull();
    expect(numberingWriteReason({ originalText: '正文', suggestedText: '（一）正文' }, '这是正文')).toBeNull();
  });

  it('keeps source/suggestion unchanged and puts the warning on the actual candidate', () => {
    const issue = { originalText, suggestedText: '（一）' + originalText, candidateIndex: 0, title: '错字', ruleId: 'typo-correction', basis: '', explanation: '漏字' };
    const protectedIssues = protectNumberingSuggestions([issue], text, numbering);
    expect(protectedIssues[0]).toMatchObject({ ...issue, manualReason: expect.stringContaining('已有自动编号') });
    expect(issue).not.toHaveProperty('manualReason');
  });
});
