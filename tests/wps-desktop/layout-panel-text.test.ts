import { describe, expect, it } from 'vitest';

import { applyDetails, applySummary } from '../../wps-desktop/src/taskpane/LayoutPanel';
import type { ApplyResult } from '../../wps-desktop/src/layout/layout-apply';

const base: ApplyResult = { status: 'applied', paragraphs: 10, blanks: 3, sections: 1, skipped: { table: 0, unknownNumber: 0 }, ms: 120 };
const summary = { titleBlanks: 2, titleGapInserted: 1, titleGapRemoved: 0, closingBlanks: 0, signatureBlanksRemoved: 0, signatureMarksInserted: 0,
  signatureBlocks: { found: 1, compliant: 1, skipped: 0 }, attachmentBlanksRemoved: 1, attachmentLeadJoined: 1, widthFixes: 3, trimmedLines: 0, leadingCleared: 3 };

describe('format apply wording', () => {
  it('summarizes a successful apply in one short line and lists the rest as details', () => {
    const result: ApplyResult = { ...base, numberFonts: { written: 2, failed: 0 }, text: { status: 'done', summary }, skipped: { table: 4, unknownNumber: 0 } };
    expect(applySummary(result)).toEqual({ ok: true, text: '格式已规范，共调整 13 段。可在 WPS 中撤销。' });
    expect(applyDetails(result)).toEqual([
      '自动编号的字体字号已改为标准', '删除标题上方 2 个空行', '标题与正文之间空出 1 行',
      '删除附件说明之间 1 个空行', '已将首个附件名称接在「附件：」后', '规范全角/半角标点与数字 3 处',
      '删除 3 段段首的空格', '表格内 4 段保持不变',
    ]);
  });

  it('explains refusals and stops in plain words', () => {
    expect(applySummary({ ...base, status: 'refused', reason: 'too-many', paragraphs: 0, blanks: 0 }).text).toContain('段落太多');
    expect(applySummary({ ...base, status: 'failed', reason: 'write-error', paragraphs: 0, blanks: 0 }).text).toBe('WPS 拒绝了格式修改，已停止。请在文档中检查（可撤销）。');
    expect(applySummary({ ...base, status: 'failed', reason: 'write-error', paragraphs: 4, blanks: 1 }).text).toContain('前面 5 段已调整');
  });
});
