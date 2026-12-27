import { describe, expect, it } from 'vitest';
import {
  detectNumberingChange, locateNumberingChange, numberingPreview, numberingReadingView, numberingWritePlan, numberingWriteReason,
  parseReviewNumbering, protectNumberingSuggestions,
} from '../../../src/review/core/numbering-context';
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
    expect(body).toContain('编号遗漏、跳号、重号、层级和格式不一致');
    expect(body).toContain('要修改或删除自动编号时');
    expect(body).toContain('转为文字编号后再修改');
    expect(body).not.toContain('未能读取自动编号');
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

  it.each(['（一）', '(1) ', '一、', '1. ', '1.2. ', '①', 'A) ', '• '])('blocks new %s on a numbered line; elsewhere it needs the live check', (prefix) => {
    const issue = { originalText, suggestedText: prefix + originalText };
    expect(numberingWriteReason(issue, text, numbering)).toContain('已有自动编号');
    expect(numberingWritePlan(issue, text)).toEqual({ kind: 'guard' });
    expect(numberingWriteReason(issue, text)).toBeNull();
  });

  it('keeps a doubled paragraph-start number manual even without numbering data', () => {
    expect(numberingWritePlan({ originalText: '二、存在问题', suggestedText: '二、二、存在问题' }, '二、存在问题'))
      .toEqual({ kind: 'manual', reason: expect.stringContaining('两个序号') });
  });

  it('detects insertions at later paragraph starts in a multi-paragraph excerpt', () => {
    expect(numberingWriteReason({ originalText: text, suggestedText: text.replace(originalText, '（一）' + originalText) }, text, numbering)).toContain('已有自动编号');
  });

  it('keeps ordinary text corrections and existing manual numbering corrections writable', () => {
    expect(numberingWriteReason({ originalText, suggestedText: originalText.replace('抓好', '做好') }, text, numbering)).toBeNull();
    expect(numberingWriteReason({ originalText: '（二）正文', suggestedText: '（三）正文' }, '（二）正文')).toBeNull();
    expect(numberingWriteReason({ originalText: '正文', suggestedText: '（一）正文' }, '这是正文')).toBeNull();
  });

  it('marks a typed number on an unnumbered line as guarded, not manual', () => {
    const issue = { originalText: '普通正文', suggestedText: '（二）普通正文', candidateIndex: 1, title: '编号', ruleId: 'official-format', basis: '', explanation: '补序号' };
    expect(protectNumberingSuggestions([issue], text, numbering)[0]).toEqual({ ...issue, numberingGuard: true });
    expect(protectNumberingSuggestions([issue], text, null)[0]).toEqual({ ...issue, numberingGuard: true });
  });

  it('keeps source/suggestion unchanged and puts the warning on the actual candidate', () => {
    const issue = { originalText, suggestedText: '（一）' + originalText, candidateIndex: 0, title: '错字', ruleId: 'typo-correction', basis: '', explanation: '漏字' };
    const protectedIssues = protectNumberingSuggestions([issue], text, numbering);
    expect(protectedIssues[0]).toMatchObject({ ...issue, manualReason: expect.stringContaining('已有自动编号') });
    expect(issue).not.toHaveProperty('manualReason');
  });
});

describe('changing an automatic number (2.1.59)', () => {
  const doc = '投资后评价工作总体情况\n国风投项目由\n存在问题\n三、下一步工作安排';
  const live = { source: 'live-editor' as const, paragraphs: [
    { line: 1, level: 0, label: '一、', pattern: '%1、' }, { line: 3, level: 0, label: '二、', pattern: '%1、' },
  ] };
  const base = { candidateIndex: 0, title: '格式', ruleId: 'official-format', basis: '', explanation: '编号' };

  it('reads the number quoted before the line start as a change of that number', () => {
    expect(detectNumberingChange({ originalText: '一、投资后评价', suggestedText: '（一）投资后评价' }, doc, live))
      .toEqual({ change: { line: 1, oldLabel: '一、', newLabel: '（一）', rest: '投资后评价', lineText: '投资后评价工作总体情况' } });
    expect(detectNumberingChange({ originalText: '二、存在问题', suggestedText: '存在问题' }, doc, live))
      .toEqual({ change: { line: 3, oldLabel: '二、', newLabel: '', rest: '存在问题' } });
    const [card] = protectNumberingSuggestions([{ ...base, originalText: '一、投资后评价', suggestedText: '（一）投资后评价' }], doc, live);
    expect(card).toMatchObject({ numberingChange: { line: 1, newLabel: '（一）' } });
    expect(card).not.toHaveProperty('manualReason');
  });

  it('leaves ordinary quotes alone and keeps unknown numbering out of it', () => {
    expect(detectNumberingChange({ originalText: '投资后评价', suggestedText: '投资后的评价' }, doc, live)).toBeNull();
    expect(detectNumberingChange({ originalText: '一、投资后评价', suggestedText: '（一）投资后评价' }, doc, null)).toBeNull();
    // A typed number in the text is an ordinary edit.
    expect(detectNumberingChange({ originalText: '三、下一步', suggestedText: '（三）下一步' }, doc, live)).toBeNull();
  });

  it.each([
    ['changes text and number at once', '一、投资后评价', '（一）投资后的评价', '同时修改了自动编号和文字'],
    ['proposes something that is not a number', '一、投资后评价', '第一部分投资后评价', '无法识别'],
    ['quotes text that also exists as typed text', '一、投资后评价', '（一）投资后评价', '无法唯一确定'],
  ])('keeps it manual when the model %s', (_name, originalText, suggestedText, reason) => {
    const textWithTyped = reason === '无法唯一确定' ? doc + '\n一、投资后评价' : doc;
    expect(detectNumberingChange({ originalText, suggestedText }, textWithTyped, live))
      .toEqual({ manualReason: expect.stringContaining(reason) });
  });

  it('finds the line again on a fresh read, including after the number was frozen as text', () => {
    const change = { line: 3, oldLabel: '二、', newLabel: '（二）', rest: '存在问题' };
    expect(locateNumberingChange(change, doc)).toEqual({ line: 3, typed: false });
    expect(locateNumberingChange(change, doc.replace('存在问题', '二、存在问题'))).toEqual({ line: 3, typed: true });
    expect(locateNumberingChange(change, '新增一段\n' + doc)).toEqual({ line: 4, typed: false });
    expect(locateNumberingChange(change, doc.replace('存在问题', '问题'))).toBeNull();
    // Ambiguous candidates fail closed rather than guessing by the old line number.
    // If the whole reviewed line was the quote, a new heading extending it is a different target.
    expect(locateNumberingChange(change, doc.replace('存在问题', '存在问题整改方案'))).toBeNull();
    expect(locateNumberingChange(change, doc.replace('存在问题', '二、存在问题整改方案'))).toBeNull();
    expect(locateNumberingChange(change, doc + '\n存在问题')).toBeNull();
    expect(locateNumberingChange({ ...change, line: 2 }, doc + '\n存在问题')).toBeNull();
    // Prefix inserted above moves the target; duplicate prefix fails closed.
    const prefixChange = detectNumberingChange(
      { originalText: '一、工作安排', suggestedText: '（一）工作安排' },
      '工作安排甲\n',
      { source: 'live-editor', paragraphs: [{ line: 1, level: 0, label: '一、' }] },
    );
    expect(prefixChange && 'change' in prefixChange).toBe(true);
    if (prefixChange && 'change' in prefixChange) {
      expect(locateNumberingChange(prefixChange.change, '工作安排乙\n工作安排甲\n')).toBeNull();
      expect(locateNumberingChange(prefixChange.change, '新增说明\n工作安排甲\n')).toEqual({ line: 2, typed: false });
      expect(locateNumberingChange(prefixChange.change, '工作安排甲已改\n')).toBeNull();
    }
    // Two independent lists restarting at 一、 with identical text fail closed.
    expect(detectNumberingChange(
      { originalText: '一、工作安排', suggestedText: '（一）工作安排' },
      '工作安排\n正文\n工作安排\n',
      { source: 'live-editor', paragraphs: [{ line: 1, level: 0, label: '一、' }, { line: 3, level: 0, label: '一、' }] },
    )).toEqual({ manualReason: expect.stringContaining('无法唯一确定') });
  });

  it('tells the model whether numbering is known, absent or unreadable', () => {
    const base = { requestId: 'n', text: doc, profile: 'official-v1', locale: 'zh-CN' };
    expect(reviewUserPrompt({ ...base, numbering: live })).toContain('"automaticNumber":"一、"');
    expect(reviewUserPrompt({ ...base, numbering: { source: 'live-editor', paragraphs: [] } })).toContain('本文没有自动编号');
    const unknown = reviewUserPrompt(base);
    expect(unknown).toContain('未能读取自动编号');
    expect(unknown).toContain('先确认该段没有自动编号');
  });
});

describe('numbered preview of the read text (2026-11-11)', () => {
  it('puts each automatic number in front of its line and keeps the cap', () => {
    const text = '总体要求\n正文\n主要任务\n没读到序号';
    const numbering = { source: 'live-editor' as const, paragraphs: [
      { line: 1, level: 0, label: '一、' }, { line: 3, level: 0, label: '二、' }, { line: 4, level: 1 }] };
    expect(numberingPreview(text, numbering, 200)).toBe('一、总体要求\n正文\n二、主要任务\n〔自动编号〕没读到序号');
    expect(numberingPreview(text, numbering, 8)).toBe('一、总体要求\n正');
    expect(numberingPreview('', numbering, 8)).toBe('一、');
  });
});

describe('review prompt: no purely stylistic suggestions (2026-11-11)', () => {
  it('asks for concrete faults and still asks for a thorough check', () => {
    const prompt = reviewUserPrompt({ schemaVersion: 1, text: '正文。' } as unknown as Parameters<typeof reviewUserPrompt>[0]);
    expect(prompt).toContain('不要只为换一种说法、调整语气或个人用词偏好而提出修改');
    expect(prompt).toContain('充分提出你认为有用的修改建议');
    expect(prompt).toContain('正文：\n正文。');
  });
});

describe('repeated phrase with standalone context expansion (W04)', () => {
  const repeatedDoc = '工作安排。\nA工作安排B';
  const repeatedNumbering = {
    source: 'live-editor' as const,
    paragraphs: [{ line: 1, level: 0, label: '一、', pattern: '%1、' }],
  };

  it('blocks adding a typed number when a repeated phrase resolves to a unique standalone hit on a numbered line', () => {
    const issue = { originalText: '工作安排', suggestedText: '一、工作安排' };
    expect(numberingWritePlan(issue, repeatedDoc, repeatedNumbering))
      .toEqual({ kind: 'manual', reason: expect.stringContaining('已有自动编号') });
    expect(numberingWritePlan(issue, repeatedDoc, null)).toEqual({ kind: 'guard' });
    // Ordinary text correction on the same standalone hit does not require numbering guard.
    expect(numberingWritePlan({ originalText: '工作安排', suggestedText: '工作部署' }, repeatedDoc, repeatedNumbering))
      .toEqual({ kind: 'none' });
  });

  it('preserves numbering guard across explicit resolved ranges and card protection', () => {
    const issue = {
      candidateIndex: 0,
      title: '编号',
      ruleId: 'official-format',
      basis: '',
      explanation: '补号',
      originalText: '工作安排',
      suggestedText: '一、工作安排',
    };
    const withKnown = protectNumberingSuggestions([issue], repeatedDoc, repeatedNumbering)[0]!;
    expect(withKnown.manualReason).toContain('已有自动编号');
    const withoutKnown = protectNumberingSuggestions([issue], repeatedDoc, null)[0]!;
    expect(withoutKnown.numberingGuard).toBe(true);
    // Explicit expanded range from LocalResolver produces the same guard.
    expect(numberingWritePlan(
      { originalText: '工作安排。', suggestedText: '一、工作安排。' },
      repeatedDoc,
      null,
      undefined,
      { start: 0, end: 5 },
    )).toEqual({ kind: 'guard' });
  });
});
it('A-29: a split introducing a label does not borrow automatic numbering from the following line', () => {
  const change = { originalText: '财务任务', suggestedText: '财务\n一、任务' };
  expect(numberingWritePlan(change, text, numbering)).toEqual({ kind: 'guard' });
  expect(numberingWritePlan(change, text, numbering, new Set([2]))).toEqual({ kind: 'guard' });
});
