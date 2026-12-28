/**
 * The visible result of 套用标准格式: how many paragraphs were applied and
 * only what did not succeed or still needs the user. What was changed
 * successfully is not listed (用户 2026-11-03 要求); counts, the technical
 * summary and timings go to diagnostics.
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
  // 2026-11-06 起写明是第几段（最多 5 段），便于核对。
  const numberingSkippedAt = /编号未确认:第([0-9、]+)段/u.exec(summary)?.[1];
  const signatureSpacing = /落款空行:(已调整|未调整)/u.exec(summary)?.[1];
  const signatureWhitespace = /落款空格:(已删除|未删除)/u.exec(summary)?.[1];
  const titleBlanks = /标题空行:(已删除\d+行|未删除)/u.exec(summary)?.[1];
  const widthLeft = Number(/全角半角:已改\d+处\/未改(\d+)处/u.exec(summary)?.[1] ?? 0);
  const headingBold = Number(/标题加粗:未完成(\d+)段/u.exec(summary)?.[1] ?? 0);
  const characterLeft = Number(/字距缩放:未完成(\d+)段/u.exec(summary)?.[1] ?? 0);
  const colorLeft = Number(/字体颜色:未完成(\d+)段/u.exec(summary)?.[1] ?? 0);
  const headingSpans = Number(/标题分段:未完成(\d+)段/u.exec(summary)?.[1] ?? 0);
  const objects = Number(/图文跳过:(\d+)段/u.exec(summary)?.[1] ?? 0);
  const unread = Number(/段落读取:未完成(\d+)段/u.exec(summary)?.[1] ?? 0);
  // 编辑器在套用中途重新载入了公文（2026-11-06 真机）：从该段起没有套用。
  const reloaded = /编辑器重载:(第(\d+)段|收尾)/u.exec(summary);
  const attachmentLeft = /附件说明:未合并/u.test(summary);
  const attachmentAlignLeft = Number(/附件对齐:未完成(\d+)行/u.exec(summary)?.[1] ?? 0);
  const attachmentBlanksLeft = /附件空行:未删除/u.test(summary);
  // 空公文、只有表格等没有可套用的正文段落时，不说“已套用（0 段）”（2026-11-06 S8a 实测）。
  return `${result.applied > 0 ? `已套用标准格式（${result.applied} 段）。` : '公文中没有可套用标准格式的正文段落。'}${
    reloaded === null ? ''
      : reloaded[2] !== undefined ? `编辑器在套用过程中重新载入了公文，第 ${reloaded[2]} 段起未套用完，请再点一次「套用标准格式」。`
        : '编辑器在套用过程中重新载入了公文，附件说明、表格等收尾调整未完成，请再点一次「套用标准格式」。'
  }${
    objects > 0 ? `已跳过 ${objects} 个含图片或其他对象的段落，请手动检查图片、公式、嵌入对象和同行文字。` : ''
  }${
    unread > 0 ? `另有 ${unread} 段读取不到，未套用，请稍后再点「套用标准格式」。` : ''
  }${
    titleBlanks === '未删除' ? '标题上方的空行未能自动删除，请手动处理。' : ''
  }${
    summary.includes('抬头空行:未调整') ? '标题与抬头之间的空行未能自动调整，请手动保留 1 行。' : ''
  }${
    signatureSpacing === '未调整' ? '落款前后的空行未能自动调整，请手动处理：落款单位与正文之间空 3 行，落款单位、日期、联系人之间不空行。' : ''
  }${
    signatureWhitespace === '未删除' ? '落款单位、成文日期或联系人行首尾有空格未能自动删除，请手动删除，否则落款单位无法按成文日期居中。' : ''
  }${
    widthLeft > 0 ? `${widthLeft} 处标点或数字的全角/半角未能自动修改，请在「格式检查」的“全角半角”项中定位后手动修改。` : ''
  }${
    headingBold > 0 ? `${headingBold} 段标题的加粗未能自动调整，请手动设置：一级、二级标题不加粗，三级标题加粗。` : ''
  }${
    characterLeft > 0 ? `${characterLeft} 段的字距或缩放未能自动调整，请手动设置：字符间距标准（0 磅）、缩放 100%。` : ''
  }${
    colorLeft > 0 ? `${colorLeft} 段的字体颜色未能自动改为黑色，请在「格式检查」的“字体颜色”项中定位后手动设为黑色。` : ''
  }${
    headingSpans > 0 ? `${headingSpans} 段标题与正文同段，未能只把标题部分设为标题字体，请手动设置：标题到第一个句号用标题字体，其后用仿宋_GB2312。` : ''
  }${
    attachmentLeft ? '附件说明未能自动调整，请把第一个附件名称接在“附件：”后面。' : ''
  }${
    attachmentBlanksLeft ? '附件之间的空行未能自动删除，请手动删除。' : ''
  }${
    attachmentAlignLeft > 0 ? `${attachmentAlignLeft} 行附件说明含修订内容，未能自动对齐，请手动设置：序号与“1.”对齐，回行与附件名称首字对齐。` : ''
  }${
    tablesLeft > 0 ? `${tablesLeft} 个表格未能自动调整宽度，请在 WPS 中手动调整。` : ''
  }${
    numberingSkipped > 0 ? `${numberingSkippedAt !== undefined && numberingSkippedAt.split('、').length === numberingSkipped
      ? `第 ${numberingSkippedAt} 段` : `${numberingSkipped} 段`}自动编号无法确认层级，已跳过，请手动核对。` : ''
  }`;
}

/**
 * 套用后自动复查的结论：仍需处理的项目直接点名，不只报项数（2026-11-11 用户同意；S7 实测：
 * Letter 纸套用后只说“复查后仍有 1 项”）。套用不改纸张大小（用户 2026-11-06 决定，附件可能
 * 用 A3），纸张不是 A4 时写明。`current` 是侧栏“纸张与页边距”项的读数文字。
 */
export function describeLayoutRecheck(left: readonly { key: string; label: string; current: string | null }[]): string {
  if (left.length === 0) return '';
  const names = [...new Set(left.map(item => item.label))];
  const listed = names.length > 4 ? `${names.slice(0, 4).join('、')}等` : names.join('、');
  const paper = /(\d{1,4}(?:\.\d)?) × (\d{1,4}(?:\.\d)?) 毫米/u.exec(left.find(item => item.key === 'page')?.current ?? '');
  const notA4 = paper !== null && (Math.abs(Number(paper[1]) - 210) > 1 || Math.abs(Number(paper[2]) - 297) > 1);
  return `复查后仍有 ${left.length} 项需要处理：${listed}，见上方。${
    notA4 ? '纸张大小不会自动调整，需要时请在 WPS「页面」中设置。' : ''}`;
}
