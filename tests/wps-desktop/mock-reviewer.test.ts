import { describe, expect, it } from 'vitest';

import type { GatewayReviewRequest } from '../../src/review/gateway/gateway-contract';
import { createMockReviewer, isMockDocument, mockIssues } from '../../wps-desktop/src/model/mock-reviewer';

describe('mock reviewer (test documents only)', () => {
  it('recognizes only docreview-test-* file names', () => {
    expect(isMockDocument('/tmp/x/docreview-test-1-plain.docx')).toBe(true);
    expect(isMockDocument('C:\\docs\\docreview-test-2.docx')).toBe(true);
    expect(isMockDocument('/tmp/x/关于审议公司议案.docx')).toBe(false);
    expect(isMockDocument('/tmp/docreview-test-dir/real.docx')).toBe(false);
    expect(isMockDocument(null)).toBe(false);
  });

  it('builds quoted typo suggestions per segment and one reminder', () => {
    const issues = mockIssues('标题\n请认真学习贯切文件精神，按排专人。\n办公室\u0007按排\u0007\n特此通知。\n');
    expect(issues.map((issue) => [issue.originalText, issue.suggestedText])).toEqual([
      ['请认真学习贯切文件精神，按', '请认真学习贯彻文件精神，按'],
      ['切文件精神，按排专人。', '切文件精神，安排专人。'],
      ['按排', '安排'],
      ['特此通知。', '特此通知。'],
    ]);
  });

  it('refuses to answer when the active document is not a test document', async () => {
    const request = { requestId: 'r1', text: '贯切\n' } as GatewayReviewRequest;
    expect(await createMockReviewer(() => '/x/real.docx').review(request)).toEqual({ ok: false, error: 'no-key' });
    const ok = await createMockReviewer(() => '/x/docreview-test-1.docx').review(request);
    expect(ok.ok && ok.value.issues).toHaveLength(1);
  });

  it('asks an automatic 二、 to become 三、 when numbers are known', () => {
    const issues = mockIssues('标题\n总体要求\n组织部署', { source: 'live-editor', paragraphs: [{ line: 2, level: 0, label: '一、' }, { line: 3, level: 0, label: '二、' }] });
    expect(issues).toContainEqual(expect.objectContaining({ originalText: '二、组织', suggestedText: '三、组织' }));
  });
});

