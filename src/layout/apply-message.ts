/**
 * The visible result of 套用标准格式. Only what the user may need to act on is
 * said here; counts, the technical summary and timings go to diagnostics.
 * The summary is the apply function's own fixed-label string, never page text.
 */
export function describeLayoutApplyResult(result: {
  applied: number;
  counts?: { tables: { detected: number; autofit: number } };
  summary?: string;
}): string {
  const summary = result.summary ?? '';
  const tablesLeft = result.counts === undefined
    ? 0 : Math.max(0, result.counts.tables.detected - result.counts.tables.autofit);
  const numberingSkipped = Number(/自动编号:识别\d+段\/未能确认(\d+)段/u.exec(summary)?.[1] ?? 0);
  const signatureSpacing = /落款空行:(已调整|未调整)/u.exec(summary)?.[1];
  return `已套用标准格式（${result.applied} 段）。${
    signatureSpacing === '已调整' ? '落款前后的空行已调整：与正文之间空 3 行，落款各行之间不空行。' : ''
  }${
    signatureSpacing === '未调整' ? '落款前后的空行未能自动调整，请手动处理：落款单位与正文之间空 3 行，落款单位、日期、联系人之间不空行。' : ''
  }${
    tablesLeft > 0 ? `${tablesLeft} 个表格未能自动调整宽度，请在 WPS 中手动调整。` : ''
  }${
    numberingSkipped > 0 ? `${numberingSkipped} 段自动编号无法确认层级，已跳过，请手动核对。` : ''
  }`;
}
