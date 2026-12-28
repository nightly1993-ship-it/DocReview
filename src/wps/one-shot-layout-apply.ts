/**
 * M9 one-shot MAIN-world WPS layout applier.
 *
 * The function is injected into exactly one approved WPS frame after an
 * explicit user click. It reads only bounded paragraph text and PageSetup,
 * then applies the local GB/T targets. It never initializes WPS, saves the OA
 * document, submits it, or calls TypesetToPage.
 */

export interface OneShotLayoutApplyCounts {
  /** Number of non-empty paragraph ranges targeted by this apply. */
  total: number;
  pageMargins: {
    /** Number of margin fields whose read-back is within one pixel. */
    success: number;
    /** Number of margin fields whose read-back is missing or differs. */
    mismatch: number;
    /** Number of margin fields skipped because PageSetup was unavailable. */
    skipped: number;
  };
  title: { detected: number };
  recipient: { detected: number };
  tables: {
    /** Number of document tables found (bounded by the document safety cap). */
    detected: number;
    /** Tables acknowledged by the engine and verified against their page width. */
    autofit: number;
  };
  leadingSpaces: {
    /** Number of targeted paragraphs containing removable leading spaces. */
    matched: number;
    /** Number of matched leading-space spans removed and verified. */
    success: number;
    /** Number of matched spans skipped after a guard or verification failure. */
    failed: number;
  };
  alignment: {
    success: number;
    propLive: number;
    propSnap: number;
    propBoth: number;
    selProp: number;
  };
  lineSpacing: {
    success: number;
    spacingObj: number;
    spacingRule: number;
    spacingPositional: number;
  };
  /** 段前与段后在至少一层被接受（任一 Range 通道）的段落数。 */
  spacing: {
    success: number;
    /** 保留的PF对象读到0/0的次数；不证明引擎生效或保存结果。 */
    readBackZero: number;
    /** 保留的PF对象读到非0的次数；可能为缓存，不证明引擎状态。 */
    readBackNonZero: number;
    /** 桥上不可读（undefined/抛错）的探测次数。 */
    readBackUnavailable: number;
  };
  /** Legacy response shape; all counters remain zero since 2.1.24. */
  styleSpacing: {
    attempted: number;
    /** 成功定位到样式对象的次数（区分「找不到样式」与「写入失败」）。 */
    resolved: number;
    accepted: number;
  };
  firstLineIndent: { success: number };
  font: { success: number };
}

/**
 * Bounded in-memory timing summary for one apply run. `totalMs` is the whole
 * wall-clock duration. `readMs`/`writeMs`/`settleMs` are three mutually
 * exclusive, independently accumulated subsets of `totalMs` (bridge property
 * reads, style/command writes, engine-barrier waits) — they never overlap each
 * other but do NOT add up to `totalMs`; classification and walk time is not
 * timed. All values are non-negative safe integers clamped to bounded caps.
 */
export interface OneShotLayoutApplyPerformance {
  totalMs: number;
  readMs: number;
  writeMs: number;
  settleMs: number;
  settleCalls: number;
  settleTimeouts: number;
  /** Number of style-write passes (primary targets plus fallback layers). */
  stylePasses: number;
  /** Style-write passes that needed the document-level backup Range. */
  fallbackPasses: number;
  barrierMs?: number;
  settleDelayMs?: number;
  readySamples?: number;
  skippedWrites?: number;
}

export interface OneShotLayoutApplyOutcome {
  ok: true;
  /** Number of non-empty paragraph ranges for which an apply was attempted. */
  applied: number;
  /** Bounded per-field write counters for the user-visible apply diagnostic. */
  counts?: OneShotLayoutApplyCounts;
  /** Bounded, CR/LF-free rendering of `counts` (at most 120 characters). */
  summary?: string;
  /** Optional bounded timing summary of this in-memory run. */
  performance?: OneShotLayoutApplyPerformance;
}

export type OneShotLayoutApplyErrorCode =
  | 'no-wps-api'
  | 'read-only'
  | 'api-unsupported'
  | 'apply-failed'
  | 'target-ambiguous'
  // Background only: the editor now holds another document; nothing was injected.
  | 'target-changed'
  | 'inject-failed'
  | 'unknown';

/** Where an apply-failed run stopped; carried only as a diagnostic. */
export type LayoutApplyFailStage =
  | 'margins'
  | 'title-blanks'
  | 'signature-spacing'
  | 'signature-whitespace'
  | 'attachment'
  | 'width'
  | 'paragraph'
  | 'leading-spaces'
  | 'recipient-blank'
  | 'group-write'
  | 'finish'
  | 'numbered-line'
  | 'table-fit';

export type LayoutApplyOutcome =
  | OneShotLayoutApplyOutcome
  | { ok: false; errorCode: OneShotLayoutApplyErrorCode; stage?: string };

export interface OneShotLayoutApplyOptions {
  /** Background-issued epoch deadline (ms): refuse new commands once reached (W03). */
  deadlineAt?: number;
}

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotLayoutApply(
  options: OneShotLayoutApplyOptions = {},
): Promise<LayoutApplyOutcome> {
  // Chrome serializes each one-shot in isolation. Match a whole deployment, never a mix.
  const matchesVerifiedBuild = (resources: ReadonlySet<string | undefined>): boolean => [
    [
      'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
      'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
    ],
    [
      'index-pc.217f3671.chunk.zh-CN.js', 'doc_application_pc.566f24f7.chunk.zh-CN.js',
      'doc_rc_handler_pc.843453cc.chunk.zh-CN.js', 'uilManager_pc.d50b276c.chunk.zh-CN.js',
      'app-ready-common.5036283c.chunk.zh-CN.js', 'app-ready-common-writer_core.53da242c.chunk.zh-CN.js',
      'pc.72d6c1eb.chunk.zh-CN.js', 'openapi.ccc77c06.chunk.zh-CN.js',
    ],
  ].some(build => build.every(name => resources.has(name)));
  // 2.1.60: tables are identified only from the current editor. On the
  // verified builds the native paragraph model says definitively whether a
  // range is in a table (including tables not yet saved); elsewhere the
  // bridge Information/Tables probes decide, and an unknown signal never
  // allows a paragraph to join a merged write.
  const api = (globalThis as { WPSOpenApi?: unknown }).WPSOpenApi;
  if (api === null || typeof api !== 'object') {
    return { ok: false, errorCode: 'no-wps-api' };
  }

  // 性能汇总（第一轮）：本次内存计时，仅随 ok:true 结果返回。三个耗时桶各自
  // 独立累计、互不重叠，但相加不等于 totalMs（分类与遍历开销不单独计时）。
  const PERF_MS_CAP = 3_600_000;
  const PERF_EVENT_CAP = 1_000_000;
  const perf = {
    readMs: 0,
    writeMs: 0,
    settleMs: 0,
    settleCalls: 0,
    settleTimeouts: 0,
    stylePasses: 0,
    fallbackPasses: 0,
    barrierMs: 0, settleDelayMs: 0, readySamples: 0, skippedWrites: 0,
  };
  const applyStartedAt = Date.now();
  // Cross-context deadline (W03): epoch ms from Background with local monotonic
  // fallback so MAIN stops issuing new writes before Background times out.
  const deadlineAt =
    typeof options?.deadlineAt === 'number' && Number.isFinite(options.deadlineAt)
      ? options.deadlineAt
      : undefined;
  const deadlineStartPerf =
    deadlineAt !== undefined && typeof performance?.now === 'function'
      ? performance.now()
      : undefined;
  const deadlineBudgetMs =
    deadlineAt !== undefined ? Math.max(0, deadlineAt - applyStartedAt) : undefined;
  const isExpired = (): boolean => {
    if (deadlineAt === undefined) return false;
    if (Date.now() >= deadlineAt) return true;
    if (deadlineStartPerf !== undefined && deadlineBudgetMs !== undefined) {
      return performance.now() - deadlineStartPerf >= deadlineBudgetMs;
    }
    return false;
  };
  const DEADLINE_ERROR = { deadlineExceeded: true };
  let stoppedForReadOnly = false;
  let becameReadOnly: (() => boolean) | undefined;
  const assertBeforeDeadline = (): void => {
    if (isExpired()) throw DEADLINE_ERROR;
  };
  // A successful WPS command may temporarily report read-only while it
  // settles. Polling must still wait for it, without sending a second command.
  const assertBeforeMutation = (): void => {
    assertBeforeDeadline();
    // Past preflight even a read-only transition may follow partial writes.
    if (stoppedForReadOnly || becameReadOnly?.()) {
      stoppedForReadOnly = true;
      throw GROUP_STRICT_ERROR;
    }
  };
  // 组写必要字段/命令失败时的唯一控制流标记：已开始组写后不逐段重放，
  // 由遍历按既有 apply-failed 失败关闭（页面锁定）。必须在函数内声明，
  // 保持注入函数 self-contained。
  const GROUP_STRICT_ERROR = { groupStrictFailure: true };
  // apply-failed 的诊断位置：固定阶段名、序号（段落阶段为 Item 序号，表格
  // 适配为表格序号，文首/落款/页边阶段为 0）、严格失败(s)或意外异常(e)，
  // 不含正文。
  let failStage: LayoutApplyFailStage = 'margins';
  let failParagraph = 0;
  const applyFailed = (error: unknown): LayoutApplyOutcome => ({
    ok: false,
    errorCode: 'apply-failed',
    stage: `${failStage}@${String(failParagraph)}:${error === GROUP_STRICT_ERROR || error === DEADLINE_ERROR ? 's' : 'e'}`,
  });
  if (isExpired()) return applyFailed(DEADLINE_ERROR);
  const clampMs = (value: number): number =>
    Math.min(Math.max(Math.floor(value), 0), PERF_MS_CAP);
  const bumpCount = (current: number): number =>
    Math.min(current + 1, PERF_EVENT_CAP);
  const timed = async <T>(
    bucket: 'readMs' | 'writeMs',
    work: () => T | Promise<T>,
  ): Promise<T> => {
    const startedAt = Date.now();
    try {
      return await work();
    } finally {
      perf[bucket] = clampMs(perf[bucket] + (Date.now() - startedAt));
    }
  };
  const performanceSummary = (): OneShotLayoutApplyPerformance => ({
    totalMs: clampMs(Date.now() - applyStartedAt),
    readMs: perf.readMs,
    writeMs: perf.writeMs,
    settleMs: perf.settleMs,
    settleCalls: perf.settleCalls,
    settleTimeouts: perf.settleTimeouts,
    stylePasses: perf.stylePasses,
    fallbackPasses: perf.fallbackPasses,
    barrierMs: perf.barrierMs, settleDelayMs: perf.settleDelayMs,
    readySamples: perf.readySamples, skippedWrites: perf.skippedWrites,
  });

  const maybeAwait = async (value: unknown): Promise<unknown> => {
    if (
      value !== null &&
      (typeof value === 'object' || typeof value === 'function') &&
      typeof (value as { then?: unknown }).then === 'function'
    ) {
      return await (value as PromiseLike<unknown>);
    }
    return value;
  };

  const isObjectLike = (value: unknown): boolean =>
    value !== null &&
    (typeof value === 'object' || typeof value === 'function');

  const readLive = (holder: unknown, property: string): unknown => {
    if (!isObjectLike(holder)) return undefined;
    try {
      return (holder as Record<string, unknown>)[property];
    } catch {
      return undefined;
    }
  };

  const parseNumber = (value: unknown): number | undefined => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 32) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const parseString = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 64 || /[\r\n]/u.test(trimmed)) {
      return undefined;
    }
    return trimmed;
  };

  const readNumber = async (
    holder: unknown,
    property: string,
  ): Promise<number | undefined> =>
    timed('readMs', async (): Promise<number | undefined> => {
      const live = readLive(holder, property);
      try {
        const resolved = await maybeAwait(live);
        const direct = parseNumber(resolved);
        if (direct !== undefined) return direct;
        if (resolved !== null && typeof resolved === 'object' && !Array.isArray(resolved)) {
          const wrapped = await maybeAwait(
            (resolved as { Value?: unknown; value?: unknown }).Value ??
              (resolved as { Value?: unknown; value?: unknown }).value,
          );
          return parseNumber(wrapped);
        }
      } catch {
        return undefined;
      }
      return undefined;
    });

  const readString = async (
    holder: unknown,
    property: string,
  ): Promise<string | undefined> =>
    timed('readMs', async (): Promise<string | undefined> => {
      const live = readLive(holder, property);
      try {
        const resolved = await maybeAwait(live);
        const direct = parseString(resolved);
        if (direct !== undefined) return direct;
        if (resolved !== null && typeof resolved === 'object' && !Array.isArray(resolved)) {
          const wrapped = await maybeAwait(
            (resolved as { Name?: unknown; name?: unknown }).Name ??
              (resolved as { Name?: unknown; name?: unknown }).name,
          );
          return parseString(wrapped);
        }
      } catch {
        return undefined;
      }
      return undefined;
    });

  const readText = async (holder: unknown): Promise<string> =>
    timed('readMs', async (): Promise<string> => {
      try {
        const value = await maybeAwait(readLive(holder, 'Text'));
        return typeof value === 'string' ? value : '';
      } catch {
        return '';
      }
    });

  /**
   * Strict read for guarded writes: `undefined` means the read itself failed
   * or returned a non-string, so callers must never treat the holder as
   * unchanged text (M8: leading spaces are deleted only after a confirmed
   * re-read; an unreadable re-read must skip, not rewrite).
   */
  const readTextStrict = async (
    holder: unknown,
  ): Promise<string | undefined> =>
    timed('readMs', async (): Promise<string | undefined> => {
      try {
        const value = await maybeAwait(readLive(holder, 'Text'));
        return typeof value === 'string' ? value : undefined;
      } catch {
        return undefined;
      }
    });

  const readPrefix = (value: string): string =>
    value.replace(/\r/gu, '').trim().slice(0, 24);

  // U+000F 在已核对的 WPS 中可以独占一段。保留原文与坐标，不当作可删除的空行。
  const markerOnly = (value: string): boolean =>
    value.includes('\u000f') && /^[ \t\u3000]*\r$/u.test(value.replaceAll('\u000f', ''));

  // 序号标题：与实时检查、已保存检查同一组规则（全角/半角括号与数字，
  // 含百千零〇；“1.5亿元”这类小数开头不算三级标题）。
  const headingKindOf = (value: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined => {
    // 分页后的手打序号仍按四级标题识别。分段、格式范围和复读保留原始偏移。
    let start = 0;
    while (start < value.length && '\u000f \t\u3000'.includes(value[start]!)) start++;
    const label = value.slice(start);
    return /^[零〇一二三四五六七八九十百千]+、/u.test(label) ? 'h1'
      : /^[（(][零〇一二三四五六七八九十百千]+[）)]/u.test(label) ? 'h2'
        : /^[0-9０-９]+[.．](?![0-9０-９])/u.test(label) ? 'h3'
          : /^[（(][0-9０-９]+[）)]/u.test(label) ? 'h4' : undefined;
  };
  const isOrdinalPrefix = (value: string): boolean => headingKindOf(value) !== undefined;

  // WPS 在 Range.Text 尾部附加 \u0007 段落标记。用 replaceAll 剥离，
  // 避免控制字符进入正则字面量（no-control-regex）。
  const stripBell = (value: string): string => value.replaceAll('\u0007', '');

  // 段首可见空白前缀。主循环用它判断是否需要读取 Start 并解析文档级 Range
  // owner（清除可见空格的子范围删除路径需要）；普通完整覆盖段不读。
  const LEADING_SPACE_SPAN = /^([\u3000\u00a0\u2000-\u200A\u202F\u205F \t]+)(?=\S)/u;
  const hasLeadingVisibleSpaces = (paragraphText: string): boolean =>
    LEADING_SPACE_SPAN.test(stripBell(paragraphText).replace(/\r+$/u, ''));

  // 主送机关：标题下第一行、以冒号结尾的称谓行（不写死「董事会」等具体名称）。
  // 必须用整段文本判断，不能用 24 字 prefix，否则长主送会被截断、看不到末尾冒号。
  const normalizeRecipientLineText = (value: string): string =>
    stripBell(value).replace(/[\r\n]+/gu, ' ').replace(/\s+$/u, '').trim();
  const isRecipientLine = (value: string): boolean => {
    const trimmed = normalizeRecipientLineText(value);
    if (trimmed.length < 2 || trimmed.length > 120) return false;
    if (!/[:：]$/u.test(trimmed)) return false;
    if (/[。！？；]/u.test(trimmed)) return false;
    if (/如下[:：]$/u.test(trimmed) || /下列[:：]$/u.test(trimmed)) return false;
    return true;
  };

  // 成文日期、发文机关署名、联系人（附注）与标题续行：只看本段及相邻段的
  // 文字。与实时检查、已保存检查使用同一组规则。表格单元格（含 \u0007）不参与。
  // WPS inline drawing mark and the Unicode object replacement character.
  // WPS stores native fractions with hidden U+001A / U+001B markers.
  const hasInlineObject = (value: string): boolean => value.includes('\u0001') || value.includes('\ufffc')
    || value.includes('\u001a') || value.includes('\u001b');
  const roleLine = (value: string): string | undefined =>
    value.includes('\u0007') || hasInlineObject(value) ? undefined : value.replace(/[\r\n]+/gu, ' ').trim();
  // 整段只有日期：阿拉伯数字或汉字数字，月、日可留空待填（如“2026年9月  日”）；
  // 正文中含日期的句子不算。
  const isSignatureDateLine = (value: string): boolean => {
    const line = roleLine(value);
    return line !== undefined && line.length <= 24 &&
      /^(?:[0-9０-９]{4}|[〇零一二三四五六七八九]{4})\s*年\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*月\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*日\s*。?$/u.test(line);
  };
  const isNoteLine = (value: string): boolean => {
    const line = roleLine(value);
    return line !== undefined && line.length <= 80 && /^[（(]?\s*(?:联系人|联系电话|联系方式)/u.test(line);
  };
  const isSignatureCandidate = (value: string): boolean => {
    const line = roleLine(value);
    return line !== undefined && line.length >= 2 && line.length <= 30 &&
      !/[。！？；：:，,]/u.test(line) && !isOrdinalPrefix(line) && !isSignatureDateLine(line) && !isNoteLine(line) &&
      !/^(?:特此|此复|此致|专此|谨此|妥否|当否|以上|附件|附：|抄送|印发)/u.test(line);
  };
  // 结束语（特此函复、此复、妥否请批示等）：紧接正文，与正文之间不空行（2.1.61）。
  const isClosingLine = (value: string): boolean => {
    const line = roleLine(value);
    return line !== undefined && line.length <= 20 && /^(?:特此|此复|专此|谨此|妥否|当否)/u.test(line);
  };
  // 标题回行分段：上一行未以文种词结尾时，紧随的短行可能是续行。续行的
  // 最后一行必须以文种词结尾（见 continuesTitle），避免把标题后的短句当标题。
  const endsWithDocumentType = (value: string): boolean =>
    /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|议题|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事|月报|周报|旬报|季报|年报|日报|快报|专报|汇报)$/u
      .test(roleLine(value) ?? '');
  const isTitleContinuation = (previous: string, value: string): boolean => {
    const before = roleLine(previous);
    const line = roleLine(value);
    return before !== undefined && line !== undefined && before.length <= 40 &&
      !/[。！？；：:，,、]$/u.test(before) && !endsWithDocumentType(before) &&
      line.length >= 2 && line.length <= 25 && !/[。！？；：:，,]/u.test(line) && !/^[（(—–-]/u.test(line) &&
      !isOrdinalPrefix(line) && !isSignatureDateLine(line) && !isNoteLine(line) && !isRecipientLine(line);
  };
  // 全角字符 1 字、半角 0.5 字；署名以成文日期为准居中：右缩进 4+(日期宽−署名宽)/2。
  const lineWidth = (line: string): number => Array.from(line).reduce((total, char) => {
    const code = char.codePointAt(0) ?? 0;
    return total + (code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 0.5 : 1);
  }, 0);
  // 附件说明（GB/T 9704-2012 7.3.5，用户 2026-11-03 要求）：“附件：1.×××”首行
  // 左空二字，多个附件的序号与“1.”上下对齐，回行与附件名称首字对齐。返回该段
  // 的左缩进与首行缩进（字，按 16 磅正文字宽）；“附件：”单独成行时不返回。
  // 与实时检查同一规则。
  const attachmentIndent = (text: string, lead: boolean): { left: number; first: number } | undefined => {
    const line = text.replace(/[\r\n]+/gu, ' ').trim();
    const body = lead ? line.replace(/^附件[:：]\s*/u, '') : line;
    if (body === '') return undefined;
    const ordinal = /^[0-9０-９]+[.．]/u.exec(body)?.[0] ?? '';
    const name = 5 + lineWidth(ordinal);
    return { left: name, first: (lead ? 2 : 5) - name };
  };
  const signatureRightIndent = (signature: string, date: string): number =>
    Math.max(0, Math.round((4 + (lineWidth(roleLine(date) ?? '') - lineWidth(roleLine(signature) ?? '')) / 2) * 100) / 100);

  // attachment：“附件：”之后紧接的“1.”“2.”附件名称行，不是三级标题（2.1.67）。
  type ParagraphKind = 'h1' | 'h2' | 'h3' | 'h4' | 'title' | 'recipient' | 'date' | 'signature' | 'note' | 'attachment' | 'caption' | 'body';
  // 表题（2.1.67，用户 2026-11-04 决定）：“表1：×××”居中、不缩进，仿宋三号；
  // 以“表+数字”开头，后接冒号或空格与标题文字，不含句内标点，最多 60 字。与实时检查同一规则。
  const isTableCaption = (value: string): boolean => {
    const text = value.replace(/\r$/u, '').trim();
    return text.length <= 60 && !/[，。；！？,;!?]/u.test(text)
      && /^(?:续)?表\s*[0-9０-９]+(?:[-－.．][0-9０-９]+)?(?:\s*[：:]\s*|\s+)\S/u.test(text);
  };

  const nestedCandidates = async (
    holder: unknown,
    parentProperty: string,
  ): Promise<unknown[]> => {
    const parent = readLive(holder, parentProperty);
    const candidates: unknown[] = [];
    if (isObjectLike(parent)) candidates.push(parent);
    try {
      if (typeof parent === 'function') {
        const called = await maybeAwait(
          (parent as () => unknown).call(holder),
        );
        if (isObjectLike(called) && !candidates.includes(called)) {
          candidates.push(called);
        }
      }
      const resolvedParent = await maybeAwait(parent);
      if (isObjectLike(resolvedParent) && !candidates.includes(resolvedParent)) {
        candidates.push(resolvedParent);
      }
    } catch {
      // The direct live parent was already retained.
    }
    return candidates;
  };

  const readNestedNumber = async (
    holder: unknown,
    parentProperty: string,
    property: string,
  ): Promise<number | undefined> => {
    for (const parent of await nestedCandidates(holder, parentProperty)) {
      const value = await readNumber(parent, property);
      if (value !== undefined) return value;
    }
    return undefined;
  };

  const readNestedString = async (
    holder: unknown,
    parentProperty: string,
    property: string,
  ): Promise<string | undefined> => {
    for (const parent of await nestedCandidates(holder, parentProperty)) {
      const value = await readString(parent, property);
      if (value !== undefined) return value;
    }
    return undefined;
  };

  const classify = async (
    prefix: string,
    holder: unknown,
    allowFormatTitleFallback = true,
  ): Promise<ParagraphKind> => {
    const trimmed = prefix.trim();
    const heading = headingKindOf(trimmed);
    if (heading !== undefined) return heading;
    if (!allowFormatTitleFallback) return 'body';

    // This is only a fallback for hosts that expose existing read-only format
    // hints. The apply path primarily uses the first non-ordinal paragraph
    // heuristic because this bridge does not reliably marshal these fields.
    const alignment = await readNestedNumber(
      holder,
      'ParagraphFormat',
      'Alignment',
    );
    if (alignment !== 1) return 'body';
    const size = await readNestedNumber(holder, 'Font', 'Size');
    const fontName =
      (await readNestedString(holder, 'Font', 'NameFarEast')) ??
      (await readNestedString(holder, 'Font', 'Name')) ??
      (await readNestedString(holder, 'Font', 'EastAsian')) ??
      (await readNestedString(holder, 'Font', 'FontName'));
    const titleSized = size !== undefined && Math.abs(size - 22) < 0.6;
    const titleFont = fontName !== undefined && fontName.includes('小标宋');
    return titleSized || titleFont ? 'title' : 'body';
  };

  type AlignmentKind = 'left' | 'center' | 'right' | 'justify';
  const PROPERTY_ALIGNMENT: Record<AlignmentKind, number> = {
    left: 0,
    center: 1,
    right: 2,
    justify: 3,
  };
  const SET_ALIGNMENT_FALLBACK: Record<AlignmentKind, number> = {
    left: 1,
    center: 2,
    right: 3,
    justify: 4,
  };
  let cachedSetAlignmentValues: Record<AlignmentKind, number> | undefined;
  const resolveSetAlignmentValue = async (
    alignment: AlignmentKind,
  ): Promise<number> => {
    if (cachedSetAlignmentValues !== undefined) {
      return cachedSetAlignmentValues[alignment];
    }
    cachedSetAlignmentValues = { ...SET_ALIGNMENT_FALLBACK };
    try {
      const appLive = readLive(api, 'Application');
      let enumerated: unknown = readLive(appLive, 'Enum');
      if (enumerated === undefined) {
        enumerated = readLive(await maybeAwait(appLive), 'Enum');
      }
      enumerated = await maybeAwait(enumerated);
      const mode = isObjectLike(enumerated)
        ? await maybeAwait(readLive(enumerated, 'WdAlignmentMode'))
        : undefined;
      if (isObjectLike(mode)) {
        const readMode = async (key: string): Promise<number | undefined> => {
          const value = await maybeAwait(readLive(mode, key));
          return typeof value === 'number' && Number.isFinite(value)
            ? value
            : undefined;
        };
        cachedSetAlignmentValues = {
          left: (await readMode('wdLeft')) ?? 1,
          center: (await readMode('wdCenter')) ?? 2,
          right: (await readMode('wdRight')) ?? 3,
          justify: (await readMode('wdAdjustify')) ?? 4,
        };
      }
    } catch {
      // Keep WdAlignmentMode fallbacks 1/2/3/4.
    }
    return cachedSetAlignmentValues[alignment];
  };

  const styleFor = (kind: ParagraphKind): {
    font: string;
    size: number;
    alignment: AlignmentKind;
    firstLineIndent: number;
    /** 三级标题加粗、一二级标题不加粗（用户 2026-11-03 要求）；其余段不改加粗。 */
    bold?: boolean;
  } => {
    if (kind === 'title') {
      return {
        font: '方正小标宋简体',
        size: 22,
        alignment: 'center',
        firstLineIndent: 0,
      };
    }
    if (kind === 'h1') {
      return { font: '黑体', size: 16, alignment: 'justify', firstLineIndent: 2, bold: false };
    }
    if (kind === 'h2') {
      return {
        font: '楷体_GB2312',
        size: 16,
        alignment: 'justify',
        firstLineIndent: 2,
        bold: false,
      };
    }
    if (kind === 'recipient') {
      return {
        font: '仿宋_GB2312',
        size: 16,
        alignment: 'justify',
        firstLineIndent: 0,
      };
    }
    if (kind === 'date' || kind === 'signature') {
      // 右缩进（成文日期 4 字、署名居中）只经已核对构建的原生段落命令写入。
      return {
        font: '仿宋_GB2312',
        size: 16,
        alignment: 'right',
        firstLineIndent: 0,
      };
    }
    if (kind === 'caption') {
      return { font: '仿宋_GB2312', size: 16, alignment: 'center', firstLineIndent: 0 };
    }
    if (kind === 'note') {
      // 附注（联系人）：两端对齐、首行空二字（用户 2026-12-02 决定）。
      return { font: '仿宋_GB2312', size: 16, alignment: 'justify', firstLineIndent: 2 };
    }
    return {
      font: '仿宋_GB2312',
      size: 16,
      alignment: 'justify',
      firstLineIndent: 2,
      ...(kind === 'h3' ? { bold: true } : {}),
    };
  };

  // 标题与正文同段（2.1.66）：一、二、三级标题只把开头到第一个句号（含）
  // 设为标题字体，其后按正文。没有句号或句号后没有文字时整段按标题。
  // 返回句号之后的偏移（相对段落原文）；整段按标题时返回 undefined。
  const headingSplitAt = (kind: ParagraphKind, rawText: string): number | undefined => {
    if (kind !== 'h1' && kind !== 'h2' && kind !== 'h3') return undefined;
    const at = rawText.indexOf('。');
    if (at < 0 || stripBell(rawText.slice(at + 1)).trim() === '') return undefined;
    return at + 1;
  };

  // 全角/半角（2.1.67，用户 2026-11-03 要求）：GB/T 15834-2011 第5章中文标点
  // 各占一个字位置（全角）；GB/T 15835-2011 5.1.7.1 阿拉伯数字占半个字位置
  // （半角），5.1.1、5.1.2 千分撇与小数点随数字用半角；GB/T 15834 附录 B.3.3
  // 不带括号的阿拉伯数字序次语后用下脚点（外文标点，半角）；4.13.3.2 数值范围
  // 用浪纹线“～”。只改能确定的：半角标点须紧邻汉字或中文标点，数字之间的
  // “,”“:”保持半角，括号与引号须在段内成对，网址和邮箱整体不动。与套用、
  // 实时检查同一规则。返回需改的位置（相对段落可见文字，不含段落标记）。
  const widthFixes = (text: string): { at: number; to: string }[] => {
    const n = text.length;
    if (n === 0) return [];
    const fixes = new Map<number, string>();
    const isHanCode = (code: number): boolean =>
      (code >= 0x3400 && code <= 0x4dbf) || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff);
    const han = (c: string | undefined): boolean => c !== undefined && isHanCode(c.charCodeAt(0));
    const isZhPunctCode = (code: number): boolean =>
      code === 0xff0c || code === 0x3002 || code === 0x3001 || code === 0xff1b || code === 0xff1a
      || code === 0xff1f || code === 0xff01 || code === 0x201c || code === 0x201d || code === 0x2018
      || code === 0x2019 || code === 0xff08 || code === 0xff09 || code === 0x300a || code === 0x300b
      || code === 0x3008 || code === 0x3009 || code === 0x3010 || code === 0x3011 || code === 0x3014
      || code === 0x3015 || code === 0x2026 || code === 0x2014 || code === 0xff5e;
    const zh = (c: string | undefined): boolean => {
      if (c === undefined) return false;
      const code = c.charCodeAt(0);
      return isHanCode(code) || isZhPunctCode(code);
    };
    const isDigitCode = (code: number): boolean =>
      (code >= 48 && code <= 57) || (code >= 0xff10 && code <= 0xff19);
    const digit = (c: string | undefined): boolean => c !== undefined && isDigitCode(c.charCodeAt(0));
    const isAsciiAlpha = (code: number): boolean => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isAsciiAlnum = (code: number): boolean => isAsciiAlpha(code) || (code >= 48 && code <= 57);
    const latin = (c: string | undefined): boolean => c !== undefined && isAsciiAlpha(c.charCodeAt(0));
    const isSpaceCode = (code: number): boolean =>
      code <= 32 || code === 0x00a0 || code === 0x3000 || (code >= 0x2000 && code <= 0x200a)
      || code === 0x202f || code === 0x205f || code === 0xfeff;
    const isUrlStopCode = (code: number): boolean =>
      isSpaceCode(code) || code === 127 || code === 60 || code === 62 || code === 34
      || code === 96 || code === 123 || code === 125 || code === 124 || code === 94 || code === 92
      || isZhPunctCode(code) || code === 0x300c || code === 0x300d || code === 0x300e || code === 0x300f;
    const isHostLabelAscii = (code: number): boolean => isAsciiAlnum(code) || code === 45;
    const isNonAsciiIdn = (code: number): boolean =>
      code >= 0x80 && !(code >= 0xff01 && code <= 0xff5e) && !isUrlStopCode(code);
    const isMildZhSep = (code: number): boolean =>
      code === 0xff0c || code === 0x3001 || code === 0xff1b || code === 0xff1a;
    const isEmailLocal = (code: number): boolean =>
      isAsciiAlnum(code) || code === 46 || code === 95 || code === 37 || code === 43 || code === 45;
    const isTrailingPunct = (code: number): boolean =>
      code === 34 || code === 39 || code === 44 || code === 46 || code === 59 || code === 58 || code === 63 || code === 33;
    let kept: Uint8Array | null = null;
    const markKept = (from: number, to: number): void => {
      if (to <= from) return;
      if (kept === null) kept = new Uint8Array(n);
      kept.fill(1, from, to);
    };
    const isKept = (at: number): boolean => kept !== null && kept[at] === 1;
    // Linear O(n) scan of URLs (including non-ASCII domains/paths/queries/fragments & %xx)
    // and emails anchored at "@" (W06 + F01).
    const scanUrlFrom = (urlStart: number, hostStart: number): number => {
      let at = hostStart;
      let hostValid = false;
      if (at < n && text.charCodeAt(at) === 91) {
        // Stop malformed IPv6 literals locally. Repeated unclosed '[' must
        // not search through the remainder of the paragraph each time.
        let close = at + 1;
        while (close < n && /[0-9a-f:.]/iu.test(text[close]!)) close += 1;
        if (close > at + 1 && text[close] === ']') { at = close + 1; hostValid = true; }
      } else {
        while (at < n) {
          const labelStart = at;
          while (at < n && isHostLabelAscii(text.charCodeAt(at))) at += 1;
          const asciiEnd = at;
          while (at < n && (isNonAsciiIdn(text.charCodeAt(at)) || isHostLabelAscii(text.charCodeAt(at)))) at += 1;
          if (at === labelStart) break;
          hostValid = true;
          // A following label, port or path establishes a mixed IDN label.
          // Otherwise keep prose following an ASCII TLD outside the URL.
          if (asciiEnd > labelStart && at > asciiEnd && !'.:/?#'.includes(text[at] ?? ' ')) at = asciiEnd;
          if (text[at] !== '.' || at + 1 >= n) break;
          const next = text.charCodeAt(at + 1);
          if (!isHostLabelAscii(next) && !isNonAsciiIdn(next)) break;
          at += 1;
        }
      }
      if (!hostValid) return urlStart;
      if (at < n && text.charCodeAt(at) === 58) {
        let portEnd = at + 1;
        while (portEnd < n && text.charCodeAt(portEnd) >= 48 && text.charCodeAt(portEnd) <= 57) portEnd += 1;
        if (portEnd > at + 1) at = portEnd;
      }
      const wrappedInSingleQuote = urlStart > 0 && text.charCodeAt(urlStart - 1) === 39;
      if (text[at] === '/' || text[at] === '?' || text[at] === '#') {
        const brackets: string[] = [];
        const opening = '([（【《〔', closing = ')]）】》〕';
        let section: 'path' | 'query' | 'fragment' = text[at] === '/' ? 'path' : text[at] === '?' ? 'query' : 'fragment';
        let lastCommitted = at;
        let tentative = false;
        let tentativeStart = -1;
        while (at < n) {
          const c = text[at]!;
          const code = text.charCodeAt(at);
          // Bound uncommitted lookahead even inside unclosed brackets or separator runs.
          if (tentative && at - tentativeStart > 64) break;
          if (tentative && (text.startsWith('://', at) || text.slice(at, at + 4).toLowerCase() === 'www.')) break;
          const open = opening.indexOf(c);
          if (open >= 0) brackets.push(closing[open]!);
          else if (closing.includes(c)) {
            if (brackets.pop() !== c) break;
          } else {
            if (brackets.length === 0 && isMildZhSep(code) && section !== 'fragment') {
              if (!tentative) { tentative = true; tentativeStart = at; }
              at += 1;
              continue;
            }
            if (tentative && brackets.length === 0
              && (c === ':' || (section === 'query' && (c === '?' || c === '/')))) break;
            if ((wrappedInSingleQuote && c === "'")
              || (isUrlStopCode(code) && !(brackets.length > 0 && isZhPunctCode(code)))) break;
            if (brackets.length === 0) {
              // Balanced brackets inside a pending path are still part of that path.
              if ((section === 'path' && (c === '/' || c === '?' || c === '#'))
                || (section === 'query' && (c === '&' || c === '#'))) tentative = false;
              if (c === '?' && section === 'path') section = 'query';
              else if (c === '#') section = 'fragment';
            }
          }
          at += 1;
          if (!tentative) lastCommitted = at;
        }
        at = lastCommitted;
      }
      let end = at;
      while (end > urlStart && isTrailingPunct(text.charCodeAt(end - 1))) {
        end -= 1;
      }
      return end > hostStart ? end : urlStart;
    };
    for (let colon = text.indexOf('://'); colon !== -1;) {
      let urlStart = -1;
      for (const scheme of ['https', 'http', 'ftp'] as const) {
        const start = colon - scheme.length;
        if (start >= 0 && text.slice(start, colon).toLowerCase() === scheme
          && !(start > 0 && isAsciiAlnum(text.charCodeAt(start - 1)))) {
          urlStart = start;
          break;
        }
      }
      if (urlStart >= 0) {
        const end = scanUrlFrom(urlStart, colon + 3);
        if (end > colon + 3) {
          markKept(urlStart, end);
          colon = text.indexOf('://', end);
          continue;
        }
      }
      colon = text.indexOf('://', colon + 3);
    }
    for (const m of text.matchAll(/www\./giu)) {
      const start = m.index ?? 0;
      if (isKept(start)) continue;
      if (start > 0) {
        const prev = text.charCodeAt(start - 1);
        if (isAsciiAlnum(prev) || prev === 46 || prev === 47 || prev === 64) continue;
      }
      const end = scanUrlFrom(start, start);
      if (end > start + 4) markKept(start, end);
    }
    for (let atIdx = text.indexOf('@'); atIdx !== -1;) {
      if (!isKept(atIdx)) {
        let left = atIdx;
        if (left > 0 && isEmailLocal(text.charCodeAt(left - 1))) {
          while (left > 0 && isEmailLocal(text.charCodeAt(left - 1))) left -= 1;
          while (left < atIdx && text.charCodeAt(left) === 46 && (left === 0 || han(text[left - 1]))) left += 1;
        } else {
          // The mailbox name can also end in an international character.
          while (left > 0 && (isEmailLocal(text.charCodeAt(left - 1)) || isNonAsciiIdn(text.charCodeAt(left - 1)))) left -= 1;
        }
        let right = atIdx + 1;
        let dots = 0;
        let lastValid = -1;
        while (right < n) {
          const labelStart = right;
          while (right < n && isHostLabelAscii(text.charCodeAt(right))) right += 1;
          const asciiEnd = right;
          while (right < n && (isNonAsciiIdn(text.charCodeAt(right)) || isHostLabelAscii(text.charCodeAt(right)))) right += 1;
          if (right === labelStart) break;
          if (asciiEnd > labelStart && right > asciiEnd && text.charCodeAt(right) !== 46) right = asciiEnd;
          if (dots >= 1) lastValid = right;
          if (right >= n || text.charCodeAt(right) !== 46 || right + 1 >= n) break;
          const next = text.charCodeAt(right + 1);
          if (!isHostLabelAscii(next) && !isNonAsciiIdn(next)) break;
          dots += 1;
          right += 1;
        }
        if (left < atIdx && lastValid > atIdx + 1) {
          markKept(left, lastValid);
          atIdx = text.indexOf('@', lastValid);
          continue;
        }
      }
      atIdx = text.indexOf('@', atIdx + 1);
    }
    // Bare domains may have several mixed-language labels and a port, and
    // may be followed directly by a query or fragment. Each backwards scan
    // stops at the preceding delimiter, so a run of slashes stays linear.
    for (let boundary = 1; boundary < n; boundary += 1) {
      if (!'/?#'.includes(text[boundary]!) || isKept(boundary)) continue;
      let end = boundary;
      let port = end;
      while (port > 0 && /[0-9]/u.test(text[port - 1]!)) port -= 1;
      if (port < end && text[port - 1] === ':') end = port - 1;
      const labelStart = (stop: number): number => {
        let pos = stop;
        while (pos > 0 && (isHostLabelAscii(text.charCodeAt(pos - 1)) || isNonAsciiIdn(text.charCodeAt(pos - 1)))) pos -= 1;
        return pos;
      };
      let start = labelStart(end);
      const tld = text.slice(start, end);
      const international = tld.length >= 2 && tld.length <= 12
        && /^(?:中国|公司|网络|政务|公益|组织|机构|信息|商城|网店|集团|世界|企业|商标|网址|在线|中文网|手机|移动|香港|台湾|澳门|测试)$/u.test(tld);
      if (text[start - 1] !== '.' || (!international && !/^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,})$/iu.test(tld))) continue;
      let labels = 0;
      while (text[start - 1] === '.') {
        const stop = start - 1;
        const from = labelStart(stop);
        if (from === stop || text[from] === '-' || text[stop - 1] === '-') break;
        // Do not treat list markers such as “1.公告/通知” as an address.
        if (labels === 0 && international && /^[0-9]+$/u.test(text.slice(from, stop))) break;
        labels += 1;
        start = from;
      }
      if (labels === 0 || (start > 0 && './@'.includes(text[start - 1]!))) continue;
      const after = scanUrlFrom(start, start);
      if (after > boundary) {
        markKept(start, after);
        boundary = after - 1;
      }
    }
    const fix = (at: number, to: string): void => { if (!isKept(at)) fixes.set(at, to); };
    let hanPrefix: Int32Array | null = null;
    const hasHanIn = (from: number, to: number): boolean => {
      if (to <= from) return false;
      if (hanPrefix === null) {
        hanPrefix = new Int32Array(n + 1);
        for (let i = 0; i < n; i += 1) hanPrefix[i + 1] = hanPrefix[i]! + (isHanCode(text.charCodeAt(i)) ? 1 : 0);
      }
      return hanPrefix[to]! > hanPrefix[from]!;
    };
    // 括号：成对且内含汉字或紧邻中文时，半角的一侧改全角（含“(一)”“(1)”序号）。
    const opens: number[] = [];
    for (let at = 0; at < n; at += 1) {
      const c = text[at]!;
      if (c === '(' || c === '（') { opens.push(at); continue; }
      if (c !== ')' && c !== '）') continue;
      const open = opens.pop();
      if (open === undefined || (text[open] === '（' && c === '）')) continue;
      if (isKept(open) || isKept(at)) continue;
      if (hasHanIn(open + 1, at) || zh(text[open - 1]) || zh(text[at + 1])) {
        if (text[open] === '(') fix(open, '（');
        if (c === ')') fix(at, '）');
      }
    }
    // 引号：段内半角引号成对出现、引号内有汉字时改为弯引号；单引号两侧不能是
    // 字母（避免英文撇号）。
    for (const [mark, open, close] of [['"', '“', '”'], ['\'', '‘', '’']] as const) {
      const marks: number[] = [];
      for (let at = 0; at < n; at += 1) if (text[at] === mark) marks.push(at);
      if (marks.length % 2 !== 0) continue;
      for (let k = 0; k < marks.length; k += 2) {
        const a = marks[k]!, b = marks[k + 1]!;
        if (isKept(a) || isKept(b)) continue;
        if (!hasHanIn(a + 1, b) || (mark === '\'' && (latin(text[a - 1]) || latin(text[b + 1])))) continue;
        fix(a, open);
        fix(b, close);
      }
    }
    // 逐字：相邻字按括号、引号改过之后的样子判断（如“(暂定).”的句点）。
    let lastNonSpace = n - 1;
    while (lastNonSpace >= 0 && isSpaceCode(text.charCodeAt(lastNonSpace))) lastNonSpace -= 1;
    let leadState: 0 | 1 | 2 = 0;
    const now = (at: number): string | undefined => fixes.get(at) ?? text[at];
    for (let at = 0; at < n; at += 1) {
      const c = text[at]!;
      const code = c.charCodeAt(0);
      const prev = now(at - 1), next = now(at + 1);
      if (code >= 0xff10 && code <= 0xff19) fix(at, String.fromCharCode(code - 0xfee0));
      else if (c === '．' && digit(prev) && (digit(next) || leadState === 1)) fix(at, '.');
      else if (c === ',' && !(digit(prev) && digit(next)) && (zh(prev) || zh(next))) fix(at, '，');
      else if (c === ';' && (zh(prev) || zh(next))) fix(at, '；');
      else if (c === ':' && !(digit(prev) && digit(next)) && (zh(prev) || zh(next))) fix(at, '：');
      else if (c === '?' && zh(prev)) fix(at, '？');
      else if (c === '!' && zh(prev)) fix(at, '！');
      else if (c === '~' && (digit(prev) || han(prev)) && (digit(next) || han(next))) fix(at, '～');
      else if (c === '.' && zh(prev) && next !== '.' && (at >= lastNonSpace || zh(next))) fix(at, '。');
      if (leadState === 0) {
        if (isDigitCode(code)) leadState = 1;
        else if (!isSpaceCode(code)) leadState = 2;
      } else if (leadState === 1 && !isDigitCode(code)) {
        leadState = 2;
      }
    }
    const ordered: { at: number; to: string }[] = [];
    if (fixes.size > 0) {
      for (let at = 0; at < n; at += 1) {
        const to = fixes.get(at);
        if (to !== undefined) ordered.push({ at, to });
      }
    }
    return ordered;
  };

  // 组写中只有成文日期带固定右缩进（4 字）；署名逐段写，不入组。
  const groupRightIndent = (kind: ParagraphKind): number | undefined => kind === 'date' ? 4 : undefined;

  const assign = (holder: unknown, property: string, value: unknown): boolean => {
    assertBeforeMutation();
    if (!isObjectLike(holder)) return false;
    const startedAt = Date.now();
    try {
      (holder as Record<string, unknown>)[property] = value;
      return true;
    } catch {
      return false;
    } finally {
      perf.writeMs = clampMs(perf.writeMs + (Date.now() - startedAt));
    }
  };

  const callFixed = async (
    holder: unknown,
    property: string,
    args: readonly unknown[],
  ): Promise<boolean> =>
    timed('writeMs', async (): Promise<boolean> => {
      assertBeforeMutation();
      if (!isObjectLike(holder)) return false;
      let method: unknown;
      try {
        method = (holder as Record<string, unknown>)[property];
      } catch {
        return false;
      }
      if (typeof method !== 'function') return false;
      assertBeforeMutation();
      try {
        await maybeAwait(
          (method as (...values: unknown[]) => unknown).apply(
            holder,
            Array.from(args),
          ),
        );
        return true;
      } catch {
        return false;
      }
    });

  const SETTLE_MS = 150;
  const SETTLE_TIMEOUT_MS = 2_000;

  // Batch property writes can be silently dropped by the OA bridge while its
  // command stack is busy. Wait for the host barrier when available, but keep
  // every paragraph bounded and never make a failed barrier fail the apply.
  //
  // 2026-11-05 真机：已核对构建的公开接口按顺序逐个执行，WhenStacksEmpty 要等整个
  // 接口队列清空；它等待期间若有别的调用（侧栏读取、OA 页面脚本）排进队列，二者
  // 互等，编辑器公开接口全部卡死、套用超时锁定。已核对构建改用排在写入之后的一次
  // 只读调用（读修订状态）作屏障：它返回时前面的写入都已执行，又不要求队列清空；
  // 随后的原生就绪判断不变。其他构建仍用 WhenStacksEmpty。
  const waitForEngineSettle = async (
    applicationCandidates: readonly unknown[],
  ): Promise<void> => {
    let owner: unknown;
    let method: unknown;
    for (const candidate of applicationCandidates) {
      if (nativeBuildSupported) {
        const document = readLive(candidate, 'ActiveDocument');
        if (isObjectLike(document)) {
          owner = document;
          method = function readBarrier(this: unknown): unknown { return readLive(this, 'TrackRevisions'); };
          break;
        }
        continue;
      }
      const candidateMethod = readLive(candidate, 'WhenStacksEmpty');
      if (typeof candidateMethod === 'function') {
        owner = candidate;
        method = candidateMethod;
        break;
      }
    }
    if (typeof method !== 'function' || !isObjectLike(owner)) return;

    perf.settleCalls = bumpCount(perf.settleCalls);
    const settleStartedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let barrierSucceeded = false;
    try {
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, SETTLE_TIMEOUT_MS);
      });
      // Schedule the host call after the timeout is armed. A rejected or
      // throwing barrier only removes synchronization; it must never change
      // the write outcome.
      const completion = Promise.resolve()
        .then(() => maybeAwait((method as () => unknown).call(owner)))
        .then(
          () => { barrierSucceeded = true; },
          () => undefined,
        );
      await Promise.race([completion, timeout]);
    } catch {
      // Treat an unavailable host timer/barrier as an absent barrier.
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (timedOut) perf.settleTimeouts = bumpCount(perf.settleTimeouts);
    perf.barrierMs = clampMs(perf.barrierMs + Date.now() - settleStartedAt);
    const delayStartedAt = Date.now();
    try {
      // After the public barrier, require two separated fully-ready readings.
      // Missing evidence retains the existing delay, never authorizes a write.
      let stable = 0;
      const ready = (): boolean => {
        try {
          if (timedOut || !barrierSucceeded || !nativeBuildSupported || nativeRuntime.APP !== nativeInitialHost
            || nativeInitialHost?.data.doc !== nativeInitialDoc) return false;
          const data = readLive(nativeInitialHost, 'data');
          const api = readLive(data, 'api'), typo = readLive(data, 'typoinfo');
          const invoke = (key: string): unknown => {
            const fn = readLive(api, key); return typeof fn === 'function' ? fn.call(api) : undefined;
          };
          const pages = readLive(typo, 'pageCount'), stablePages = readLive(typo, 'stablePageCount');
          return invoke('isWholeIdle') === true && invoke('hasQueryCommands') === false
            && invoke('hasBlocking') === false && readLive(typo, 'isTypoEnd') === true
            && readLive(typo, 'isupdating') === false && typeof pages === 'number'
            && pages > 0 && pages === stablePages;
        } catch { return false; }
      };
      if (ready()) {
        for (let elapsed = 0; elapsed < SETTLE_MS; elapsed += 25) {
          await new Promise<void>(resolve => setTimeout(resolve, 25));
          stable = ready() ? stable + 1 : 0;
          if (stable >= 2) { perf.readySamples = bumpCount(perf.readySamples); break; }
        }
      } else await new Promise<void>(resolve => setTimeout(resolve, SETTLE_MS));
    } catch {
      // The short event-loop yield is best effort only.
    }
    perf.settleDelayMs = clampMs(perf.settleDelayMs + Date.now() - delayStartedAt);
    perf.settleMs = clampMs(perf.settleMs + (Date.now() - settleStartedAt));
  };

  type AlignmentVariant = 'propLive' | 'propSnap' | 'propBoth' | 'selProp';
  type LineSpacingVariant =
    | 'spacingObj'
    | 'spacingRule'
    | 'spacingPositional';

  const callFirstSuccessful = async <T extends string>(
    holder: unknown,
    property: string,
    variants: readonly { key: T; args: readonly unknown[] }[],
  ): Promise<T | undefined> => {
    for (const variant of variants) {
      if (await callFixed(holder, property, variant.args)) return variant.key;
    }
    return undefined;
  };

  type ResolvedLayer = 'live' | 'snapshot';
  interface ResolvedValue {
    value: unknown;
    layer: ResolvedLayer;
  }

  const directOrResolved = async (
    holder: unknown,
    property: string,
  ): Promise<ResolvedValue[]> => {
    const values: ResolvedValue[] = [];
    const live = readLive(holder, property);
    // Keep the live WPS proxy first. Some WebOffice proxies are thenable but
    // still accept property assignment/calls before their await snapshot. A
    // native Promise is only the transport wrapper, not a writable proxy.
    if (isObjectLike(live) && !(live instanceof Promise)) {
      values.push({ value: live, layer: 'live' });
    }
    try {
      if (typeof live === 'function') {
        const called = await maybeAwait(
          (live as () => unknown).call(holder),
        );
        if (
          isObjectLike(called) &&
          !values.some((entry) => entry.value === called)
        ) {
          values.push({ value: called, layer: 'live' });
        }
      }
      const resolved = await maybeAwait(live);
      if (
        isObjectLike(resolved) &&
        !values.some((entry) => entry.value === resolved)
      ) {
        values.push({ value: resolved, layer: 'snapshot' });
      }
    } catch {
      // The live object was already retained; continue with it.
    }
    return values;
  };

  type PageMarginProperty =
    | 'TopMargin'
    | 'BottomMargin'
    | 'LeftMargin'
    | 'RightMargin';
  interface PageMarginTarget {
    property: PageMarginProperty;
    value: number;
  }
  const PAGE_MARGIN_TARGETS: readonly PageMarginTarget[] = [
    // GB/T 9704-2012: 3.7 / 3.5 / 2.8 / 2.6 cm at 96 dpi.
    { property: 'TopMargin', value: 139.8 },
    { property: 'BottomMargin', value: 132.3 },
    { property: 'LeftMargin', value: 105.8 },
    { property: 'RightMargin', value: 98.3 },
  ];

  // Selection 对齐通道已在 2026-08-31 真 OA 回归后永久关闭：命令队列过载导致
  // 字体/缩进丢写且对齐未落盘。协议字段 alignment.selProp 保留（恒为 0），
  // 相关提前解析与辅助代码已移除。

  const resolvePageSetupLayers = async (
    activeDocumentRef: unknown,
    activeDocument: unknown,
  ): Promise<ResolvedValue[]> => {
    const documents: unknown[] = [];
    if (isObjectLike(activeDocumentRef)) documents.push(activeDocumentRef);
    if (isObjectLike(activeDocument) && !documents.includes(activeDocument)) {
      documents.push(activeDocument);
    }

    const layersFor = async (reference: unknown): Promise<ResolvedValue[]> => {
      const layers: ResolvedValue[] = [];
      if (
        isObjectLike(reference) &&
        !(reference instanceof Promise)
      ) {
        layers.push({ value: reference, layer: 'live' });
      }
      try {
        const resolved = await maybeAwait(reference);
        if (
          isObjectLike(resolved) &&
          !layers.some((entry) => entry.value === resolved)
        ) {
          layers.push({ value: resolved, layer: 'snapshot' });
        }
      } catch {
        // Keep the live layer when the host cannot resolve its snapshot.
      }
      return layers;
    };

    for (const document of documents) {
      const sectionsReferences: unknown[] = [];
      const sections = readLive(document, 'Sections');
      if (isObjectLike(sections)) sectionsReferences.push(sections);
      try {
        const resolvedSections = await maybeAwait(sections);
        if (
          isObjectLike(resolvedSections) &&
          !sectionsReferences.includes(resolvedSections)
        ) {
          sectionsReferences.push(resolvedSections);
        }
      } catch {
        // Try the document-level fallback below.
      }
      for (const sectionsReference of sectionsReferences) {
        const item = readLive(sectionsReference, 'Item');
        if (typeof item !== 'function') continue;
        try {
          const section = await maybeAwait(
            (item as (index: number) => unknown).call(sectionsReference, 1),
          );
          if (!isObjectLike(section)) continue;
          const sectionPageSetup = readLive(section, 'PageSetup');
          const sectionLayers = await layersFor(sectionPageSetup);
          if (sectionLayers.length > 0) return sectionLayers;
        } catch {
          // The documented first-section path is unavailable; use fallback.
        }
      }

      const documentLayers = await layersFor(readLive(document, 'PageSetup'));
      if (documentLayers.length > 0) return documentLayers;
    }
    return [];
  };

  const applyPageMargins = async (
    activeDocumentRef: unknown,
    activeDocument: unknown,
    applicationCandidates: readonly unknown[],
  ): Promise<OneShotLayoutApplyCounts['pageMargins']> => {
    const native = await applyInheritedMargins(activeDocumentRef);
    if (native) return native;
    const layers = await resolvePageSetupLayers(
      activeDocumentRef,
      activeDocument,
    );
    if (layers.length === 0) {
      return { success: 0, mismatch: 0, skipped: PAGE_MARGIN_TARGETS.length };
    }

    for (const target of PAGE_MARGIN_TARGETS) {
      for (const { value: pageSetup } of layers) {
        assign(pageSetup, target.property, target.value);
      }
    }
    await waitForEngineSettle(applicationCandidates);

    let success = 0;
    let mismatch = 0;
    for (const target of PAGE_MARGIN_TARGETS) {
      let withinTolerance = false;
      for (const { value: pageSetup } of layers) {
        const observed = await readNumber(pageSetup, target.property);
        if (
          observed !== undefined &&
          Math.abs(observed - target.value) <= 1
        ) {
          withinTolerance = true;
          break;
        }
      }
      if (withinTolerance) success += 1;
      else mismatch += 1;
    }
    return { success, mismatch, skipped: 0 };
  };

  // 'success' removed every leading space; 'partial' removed some (each
  // removal confirmed) before a pre-write check stopped the rest, so the text
  // changed but the paragraph is not clean; 'failed' wrote nothing.
  type LeadingSpaceResult = 'none' | 'success' | 'partial' | 'failed';

  const clearLeadingSpaces = async (
    paragraphRange: unknown,
    paragraphText: string,
    buildDocumentRange: (rangeStart: number, rangeEnd: number) => unknown,
    paragraphStart: number | undefined,
    applicationCandidates: readonly unknown[],
    flushBeforeTextWrite: () => Promise<void>,
  ): Promise<LeadingSpaceResult> => {
    // Any exception after a Text write was issued leaves the paragraph in an
    // unknown state: stop the apply (apply-failed) instead of continuing.
    let issued = false;
    const writeText = (holder: unknown, value: string): boolean => {
      issued = true;
      return assign(holder, 'Text', value);
    };
    const run = async (): Promise<LeadingSpaceResult> => {
      // The paragraph mark is not part of the user text to clean.
      const spaceCharPattern = /[\u3000\u00a0\u2000-\u200A\u202F\u205F \t]/u;
      const isSpaceChar = (value: string): boolean =>
        value.length === 1 && spaceCharPattern.test(value);
      const body = stripBell(paragraphText).replace(/\r+$/u, '');
      const match = LEADING_SPACE_SPAN.exec(body);

      // A-02: On verified native builds, never mutate leading spaces when
      // tracking shows deletions, revision state is unknown, selection/doc is
      // non-editable, or the paragraph overlaps a content control.
      const nativeDoc = nativeBuildSupported ? nativeInitialDoc : undefined;
      if (nativeBuildSupported && !nativeDoc) return match === null ? 'none' : 'failed';
      const checkNativeLeadingGuard = async (
        holder: unknown,
        knownStart?: number,
      ): Promise<{ ok: true; start: number; end: number; raw: string; hasHidden: boolean } | { ok: false }> => {
        if (!nativeDoc) return { ok: false };
        try {
          const s = await readNumber(holder, 'Start');
          const e = await readNumber(holder, 'End');
          if ((knownStart !== undefined && s !== knownStart) || !(await trackedViewSafe()) || !nativeEditableContext()) return { ok: false };
          if (s === undefined || e === undefined || !Number.isSafeInteger(s) || !Number.isSafeInteger(e)
            || s < 0 || e <= s || !inNativeMainBody(s, e) || !hasNoNativeControls(s, e - s)) {
            return { ok: false };
          }
          const logic = nativeDoc.getDataLogic('final');
          const ps = logic.collectPapxs(s, e - s);
          if (ps.length !== 1 || ps[0]?.good !== true || ps[0].pos !== s || ps[0].len !== e - s
            || paragraphNumbering(ps[0].prop, false) !== false) return { ok: false };
          const prime = readLive(logic.specHidden, 'prime');
          const getRaw = readLive(prime, 'getText');
          const raw = typeof getRaw === 'function' ? getRaw.call(prime, s, e - s) : undefined;
          if (typeof raw !== 'string' || raw.length !== e - s) return { ok: false };
          return { ok: true, start: s, end: e, raw, hasHidden: raw !== paragraphText };
        } catch { return { ok: false }; }
      };

      // The character range at a 1-based position: Characters(n) or Characters.Item(n).
      const readCharacterRange = async (position: number): Promise<unknown> => {
        const live = readLive(paragraphRange, 'Characters');
        const tryCall = async (work: () => unknown): Promise<unknown> => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const item = await Promise.race([
              maybeAwait(work()),
              new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), 250);
              }),
            ]);
            return isObjectLike(item) ? item : undefined;
          } catch {
            return undefined;
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        };
        if (typeof live === 'function') {
          const item = await tryCall(() =>
            (live as (value: unknown) => unknown).call(paragraphRange, position),
          );
          if (item !== undefined) return item;
        }
        if (isObjectLike(live)) {
          const itemFn = readLive(live, 'Item');
          if (typeof itemFn === 'function') {
            return await tryCall(() =>
              (itemFn as (value: unknown) => unknown).call(live, position),
            );
          }
        }
        return undefined;
      };
      const characterText = async (position: number): Promise<string | undefined> => {
        const range = await readCharacterRange(position);
        if (!isObjectLike(range)) return undefined;
        const text = await readTextStrict(range);
        return text === undefined ? undefined : stripBell(text);
      };

      // Range.Text may hide leading spaces that Characters still exposes. Each
      // deletion is confirmed by a marker, the first non-space character, moving
      // one position left. Nothing is written without that marker; a write the
      // marker does not confirm stops the apply (no retry, no other channel).
      const deleteHiddenLeadingSpaces = async (): Promise<LeadingSpaceResult> => {
        let marker: string | undefined;
        let markerAt = 0;
        for (let position = 1; position <= 9; position += 1) {
          const text = await characterText(position);
          if (text === undefined || text.length !== 1 || text === '\r') return 'none';
          if (!isSpaceChar(text)) {
            marker = text;
            markerAt = position;
            break;
          }
        }
        if (marker === undefined || markerAt <= 1) return 'none';
        let deleted = 0;
        for (let remaining = markerAt - 1; remaining > 0; remaining -= 1) {
          // Text 写前屏障：先排空未同步的纯格式批次。屏障 await 期间宿主可能
          // 改动文字，之后重新确认首字仍是空格、标记字仍在原位才写。
          await flushBeforeTextWrite();
          const fresh = await readCharacterRange(1);
          const freshText = isObjectLike(fresh) ? await readTextStrict(fresh) : undefined;
          if (freshText === undefined || freshText.length !== 1 || !isSpaceChar(freshText)
            || await characterText(remaining + 1) !== marker) break;
          if (nativeDoc !== undefined) {
            const a = await readNumber(fresh, 'Start'), b = await readNumber(fresh, 'End');
            const guarded = await checkNativeLeadingGuard(paragraphRange, paragraphStart);
            if (!guarded.ok || a !== guarded.start || b !== a + 1 || guarded.raw[0] !== freshText ||
              nativeDoc.getDataLogic('final').specHidden.getText(a, 1).text !== freshText) {
              return deleted === 0 ? 'failed' : 'partial';
            }
          }
          if (!writeText(fresh, '')) throw GROUP_STRICT_ERROR;
          await waitForEngineSettle(applicationCandidates);
          if (await characterText(remaining) !== marker) throw GROUP_STRICT_ERROR;
          deleted += 1;
        }
        // A check that stops the loop leaves the remaining spaces in place.
        return deleted === 0 ? 'failed' : deleted === markerAt - 1 ? 'success' : 'partial';
      };

      if (match === null) return await deleteHiddenLeadingSpaces();
      const spaces = match[1] ?? '';
      const rest = body.slice(spaces.length);
      if (spaces.length === 0 || rest.length === 0) return 'failed';
      const textHolders = async (): Promise<unknown[]> => {
        const holders: unknown[] = [];
        if (isObjectLike(paragraphRange)) holders.push(paragraphRange);
        try {
          const resolved = await maybeAwait(paragraphRange);
          if (isObjectLike(resolved) && !holders.includes(resolved)) {
            holders.push(resolved);
          }
        } catch {
          // Keep the live holder.
        }
        return holders.filter(
          (holder) => typeof (holder as { then?: unknown }).then !== 'function',
        );
      };
      if (nativeDoc !== undefined) {
        const preGuard = await checkNativeLeadingGuard(paragraphRange, paragraphStart);
        if (!preGuard.ok) return 'failed';
        if (preGuard.hasHidden) {
          // Hidden revision text exists in this paragraph: delete ONLY the
          // exact contiguous visible leading-space span; never rewrite the
          // whole paragraph (A-02b).
          const visibleChars = nativeVisibleChars(preGuard.start, preGuard.end, paragraphText);
          if (visibleChars === undefined || visibleChars.length < spaces.length) return 'failed';
          const leadChars = visibleChars.slice(0, spaces.length);
          const firstAt = leadChars[0]!.at;
          const lastAt = leadChars[leadChars.length - 1]!.at;
          if (leadChars.map(c => c.char).join('') !== spaces || lastAt - firstAt !== spaces.length - 1) {
            return 'failed';
          }
          await flushBeforeTextWrite();
          const postGuard = await checkNativeLeadingGuard(paragraphRange, preGuard.start);
          if (!postGuard.ok || postGuard.start !== preGuard.start || postGuard.end !== preGuard.end
            || postGuard.raw !== preGuard.raw) return 'failed';
          const spaceRange = await maybeAwait(buildDocumentRange(firstAt, lastAt + 1));
          if (!isObjectLike(spaceRange) || await readTextStrict(spaceRange) !== spaces) return 'failed';
          const logic = nativeDoc.getDataLogic('final');
          const prime = readLive(logic.specHidden, 'prime');
          const getRaw = readLive(prime, 'getText');
          if (!(await trackedViewSafe()) || !nativeEditableContext() || !inNativeMainBody(postGuard.start, postGuard.end)
            || !hasNoNativeControls(postGuard.start, postGuard.end - postGuard.start)
            || nativeDoc.getDataLogic('final') !== logic || typeof getRaw !== 'function'
            || getRaw.call(prime, postGuard.start, postGuard.end - postGuard.start) !== postGuard.raw
            || logic.specHidden.getText(postGuard.start, postGuard.end - postGuard.start).text !== paragraphText
            || logic.specHidden.getText(firstAt, spaces.length).text !== spaces) return 'failed';
          if (!writeText(spaceRange, '')) throw GROUP_STRICT_ERROR;
          await waitForEngineSettle(applicationCandidates);
          for (const holder of await textHolders()) {
            const afterText = await readTextStrict(holder);
            if (afterText === undefined) continue;
            const afterBody = stripBell(afterText).replace(/\r+$/u, '');
            if (afterBody.length > 0 && afterBody.startsWith(rest)
              && !/^[\u3000\u00a0\u2000-\u200A\u202F\u205F ]/u.test(afterBody)) return 'success';
          }
          throw GROUP_STRICT_ERROR;
        }
      }

      const verifyCleared = async (): Promise<boolean> => {
        for (const holder of await textHolders()) {
          const afterText = await readText(holder);
          const afterBody = stripBell(afterText).replace(/\r+$/u, '');
          if (
            afterBody.length > 0 &&
            afterBody.startsWith(rest) &&
            !/^[\u3000\u00a0\u2000-\u200A\u202F\u205F ]/u.test(afterBody)
          ) {
            return true;
          }
        }
        return false;
      };

      // Preferred: delete only the leading span when Range(start,end) works.
      // The builder walks the document-owner candidates (live ref then resolved
      // document), so the subrange path stays compatible with both layers.
      if (buildDocumentRange !== undefined && paragraphStart !== undefined) {
        try {
          const leadingRange = await maybeAwait(
            buildDocumentRange(paragraphStart, paragraphStart + spaces.length),
          );
          if (
            isObjectLike(leadingRange) &&
            (await readText(leadingRange)) === spaces
          ) {
            // Text 写前屏障：先排空未同步的纯格式批次。屏障 await 期间宿主
            // 可能改动文字，之后必须确认原段仍相等、重读 Start 并重建子
            // Range 比对，全部通过才允许写；任一步失败落回整段守卫路径。
            await flushBeforeTextWrite();
            let confirmedHolder: unknown;
            for (const holder of await textHolders()) {
              const reconfirmed = await readTextStrict(holder);
              if (reconfirmed === undefined) continue;
              if (reconfirmed === paragraphText) confirmedHolder = holder;
              break;
            }
            if (confirmedHolder !== undefined) {
              const freshStartValue = await readNumber(confirmedHolder, 'Start');
              if (freshStartValue !== undefined && freshStartValue >= 0) {
                const freshParagraphStart = Math.floor(freshStartValue);
                const freshLeadingRange = await maybeAwait(
                  buildDocumentRange(
                    freshParagraphStart,
                    freshParagraphStart + spaces.length,
                  ),
                );
                if (
                  isObjectLike(freshLeadingRange) &&
                  (await readText(freshLeadingRange)) === spaces
                ) {
                  if (nativeDoc !== undefined) {
                    const finalGuard = await checkNativeLeadingGuard(confirmedHolder, freshParagraphStart);
                    if (!finalGuard.ok || finalGuard.hasHidden) return 'failed';
                  }
                  // Once the deletion is issued its effect must be confirmed;
                  // otherwise stop the apply instead of rewriting the paragraph.
                  if (!writeText(freshLeadingRange, '')) throw GROUP_STRICT_ERROR;
                  await waitForEngineSettle(applicationCandidates);
                  if (await verifyCleared()) return 'success';
                  throw GROUP_STRICT_ERROR;
                }
              }
            }
          }
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          // After the deletion was issued nothing may fall through to a rewrite.
          if (error === GROUP_STRICT_ERROR || issued) throw GROUP_STRICT_ERROR;
          // Fall through to rewriting this paragraph's Text.
        }
      }

      // Fallback: this OA bridge often cannot read Start/End, so the subrange
      // path never runs. Rewrite the already-read paragraph Text only when the
      // re-read still returns exactly the text this decision was based on; a
      // failed (unreadable) or changed re-read skips the paragraph fail-closed
      // instead of overwriting concurrent edits (M8: guarded space deletion).
      const nextText = /\r$/u.test(paragraphText) ? `${rest}\r` : rest;
      for (const holder of await textHolders()) {
        const current = await readTextStrict(holder);
        if (current === undefined || current !== paragraphText) continue;
        // Text 写前屏障：整段重写同样必须先排空未同步的纯格式批次。屏障
        // await 期间宿主可能改动文字，赋值前必须严格复读；变化或不可读一律
        // 拒绝覆盖，不把读取失败当作允许写入。
        await flushBeforeTextWrite();
        const reconfirmed = await readTextStrict(holder);
        if (reconfirmed === undefined || reconfirmed !== paragraphText) continue;
        if (nativeDoc !== undefined) {
          const finalGuard = await checkNativeLeadingGuard(holder, paragraphStart);
          if (!finalGuard.ok || finalGuard.hasHidden) return 'failed';
        }
        // A single rewrite: if it cannot be confirmed, stop the apply rather
        // than trying another holder over a possibly changed paragraph.
        if (!writeText(holder, nextText)) throw GROUP_STRICT_ERROR;
        await waitForEngineSettle(applicationCandidates);
        if (await verifyCleared()) return 'success';
        throw GROUP_STRICT_ERROR;
      }
      return 'failed';
    };
    try {
      return await run();
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      if (issued || error === GROUP_STRICT_ERROR) throw GROUP_STRICT_ERROR;
      throw error;
    }
  };

  interface StyleWriteResult {
    font: boolean;
    paragraphFormat: boolean;
    firstLineIndent: boolean;
    alignment: { success: boolean; variant?: AlignmentVariant };
    lineSpacing: { success: boolean; variant?: LineSpacingVariant };
    /** 段前与段后均在至少一层被接受（命令或属性，经任一 Range 通道）。 */
    spacing: boolean;
  }

  const emptyStyleWriteResult = (): StyleWriteResult => ({
    font: false,
    paragraphFormat: false,
    firstLineIndent: false,
    alignment: { success: false },
    lineSpacing: { success: false },
    spacing: false,
  });

  const mergeStyleWriteResults = (
    first: StyleWriteResult,
    second: StyleWriteResult,
  ): StyleWriteResult => ({
    font: first.font || second.font,
    paragraphFormat: first.paragraphFormat || second.paragraphFormat,
    firstLineIndent: first.firstLineIndent || second.firstLineIndent,
    spacing: first.spacing || second.spacing,
    alignment: {
      success: first.alignment.success || second.alignment.success,
      ...(first.alignment.variant === undefined
        ? second.alignment.variant === undefined
          ? {}
          : { variant: second.alignment.variant }
        : { variant: first.alignment.variant }),
    },
    lineSpacing: {
      success: first.lineSpacing.success || second.lineSpacing.success,
      ...(first.lineSpacing.variant === undefined
        ? second.lineSpacing.variant === undefined
          ? {}
          : { variant: second.lineSpacing.variant }
        : { variant: first.lineSpacing.variant }),
    },
  });

  // ParagraphFormat is intentionally resolved differently from the other
  // format holders. The OA bridge exposes a writable live stub whose await
  // result is a separate writable snapshot; directOrResolved's generic
  // holder resolution can miss that second layer.
  const resolveParagraphFormatLayers = async (
    holder: unknown,
  ): Promise<ResolvedValue[]> => {
    const paragraphFormats: ResolvedValue[] = [];
    const liveParagraphFormat = readLive(holder, 'ParagraphFormat');
    if (
      isObjectLike(liveParagraphFormat) &&
      !(liveParagraphFormat instanceof Promise)
    ) {
      paragraphFormats.push({ value: liveParagraphFormat, layer: 'live' });
      try {
        const snapshot = await maybeAwait(liveParagraphFormat);
        if (isObjectLike(snapshot) && snapshot !== liveParagraphFormat) {
          paragraphFormats.push({ value: snapshot, layer: 'snapshot' });
        }
      } catch {
        // Keep the live layer when the host cannot resolve its snapshot.
      }
    } else {
      try {
        const snapshot = await maybeAwait(liveParagraphFormat);
        if (isObjectLike(snapshot)) {
          paragraphFormats.push({ value: snapshot, layer: 'snapshot' });
        }
      } catch {
        // No writable paragraph-format layer is available.
      }
    }
    return paragraphFormats;
  };

  // Only use exposed spacing members. Creating an ordinary JS property on a
  // bridge stub is not a WPS write (confirmed on the deployed bridge).
  const hasSpacingMember = (holder: unknown, property: string): boolean => {
    if (!isObjectLike(holder)) return false;
    try {
      return property in (holder as object);
    } catch {
      return false;
    }
  };
  const assignSpacing = (holder: unknown, property: string): boolean =>
    hasSpacingMember(holder, property) && assign(holder, property, 0);

  // 段前段后 0 磅优先走命令式方法（该 OA 桥命令式，属性赋值可能不落盘）：
  // SetSpaceBefore/SetSpaceAfter，其次同名函数 SpaceBefore/SpaceAfter，
  // 最后才是属性赋值。禁止 CloseUp/OpenUp。方法缺失或抛错就降级，不失败
  // 关闭。显式拒绝不能当成功；只读到有限非零磅值时，补写同一既有属性。
  // 返回仅表示至少一种调用/赋值被接受，不证明真实落盘；组写据此记账。
  const zeroCommandSpacing = async (
    paragraphFormat: unknown,
    setterName: 'SetSpaceBefore' | 'SetSpaceAfter',
    propertyName: 'SpaceBefore' | 'SpaceAfter',
  ): Promise<boolean> => {
    const variants = [
      { key: 'positional1' as const, args: [0] },
      { key: 'positional2' as const, args: [0, 0] },
      { key: 'spacingObj' as const, args: [{ Value: 0, Unit: 0 }] },
    ];
    const setter = readLive(paragraphFormat, setterName);
    const property = readLive(paragraphFormat, propertyName);
    const methodName =
      typeof setter === 'function'
        ? setterName
        : typeof property === 'function'
          ? propertyName
          : undefined;
    if (methodName !== undefined) {
      for (const variant of variants) {
        const accepted = await timed('writeMs', async (): Promise<boolean> => {
          assertBeforeMutation();
          try {
            const method = readLive(paragraphFormat, methodName);
            if (typeof method !== 'function') return false;
            const reply = await maybeAwait(method.apply(paragraphFormat, variant.args));
            return reply !== false && !(
              isObjectLike(reply) &&
              (readLive(reply, 'ok') === false || readLive(reply, 'success') === false)
            );
          } catch {
            return false;
          }
        });
        if (!accepted) continue;
        const remaining = readLive(paragraphFormat, propertyName);
        if (typeof remaining === 'number' && Number.isFinite(remaining) && remaining !== 0) {
          // Some command stubs return without changing a readable point
          // property. Assign the same 0pt target, never reset the paragraph
          // or replay a group. A queued getter may still be stale: this is
          // a compatibility assignment, not a write verification.
          return assign(paragraphFormat, propertyName, 0);
        }
        return true;
      }
    }
    // A callable SpaceBefore/After is a command, not a writable point value.
    if (typeof property === 'function') return false;
    return assignSpacing(paragraphFormat, propertyName);
  };

  // 段距读回探针（A28）：记录最近一次段距写入所在的 PF 层，由主循环的
  // flushFormatBatch 在引擎结算屏障之后读回（见 consumeSpacingProbe）。
  let lastSpacingProbe: unknown;

  // 段距单段补写：文档级 Range 是正文组写所用的同型通道；单段路径
  //（标题/主送/日期/正文逐段回退）的段距白名单在段落 Range 写后，再经
  // 同一当前段的文档级 Range 补写一次（2026-09-14 二级标题段距未归零的
  // 结构性修复：单段 best-effort 无法识别桥「接受但不落盘」）。只写段距
  // 白名单（Auto/LineUnit/磅值命令与属性/Spacing），不重写字体、缩进、
  // 行距与对齐，避免再次触发桥上 setter 归一化副作用；也不是组写重放。
  // 返回仅表示段前与段后在至少一层被接受，不证明真实落盘。
  const writeSpacingWhitelist = async (holder: unknown): Promise<boolean> => {
    const matches = await nativeMatchesFor(holder, 'body');
    if (matches('before') && matches('after')) {
      perf.skippedWrites = bumpCount(perf.skippedWrites);
      return true;
    }
    const paragraphFormats = await resolveParagraphFormatLayers(holder);
    if (paragraphFormats.length === 0) return false;
    let beforeOk = false;
    let afterOk = false;
    for (const { value: paragraphFormat } of paragraphFormats) {
      assignSpacing(paragraphFormat, 'SpaceBeforeAuto');
      assignSpacing(paragraphFormat, 'SpaceAfterAuto');
      assignSpacing(paragraphFormat, 'LineUnitBefore');
      assignSpacing(paragraphFormat, 'LineUnitAfter');
      beforeOk =
        (await zeroCommandSpacing(paragraphFormat, 'SetSpaceBefore', 'SpaceBefore')) ||
        beforeOk;
      afterOk =
        (await zeroCommandSpacing(paragraphFormat, 'SetSpaceAfter', 'SpaceAfter')) ||
        afterOk;
      assignSpacing(paragraphFormat, 'Spacing');
    }
    const probeLayer = paragraphFormats[paragraphFormats.length - 1];
    if (probeLayer !== undefined) lastSpacingProbe = probeLayer.value;
    return beforeOk && afterOk;
  };

  // Internal fallback is pinned to the inspected deployment, not a public API.
  // A WPS upgrade disables it until its command/range semantics are rechecked.
  const nativeBuildMatches = (upgradedOnly = false): boolean => {
    try {
      const paths = new Set(performance.getEntriesByType('resource').map((entry) =>
        new URL(entry.name).pathname.split('/').pop(),
      ));
      // Exclude the older build from the two new, narrowly scoped layout paths.
      return (!upgradedOnly || !paths.has('index-pc.e0da7130.chunk.zh-CN.js')) && matchesVerifiedBuild(paths);
    } catch { return false; }
  };
  interface NativeParagraph {
    good: boolean;
    pos: number;
    len: number;
    prop: Record<string, unknown>;
  }
  interface NativeLogic {
    specHidden: { getText: (pos: number, len: number) => { text: string } };
    collectPapxs: (pos: number, len: number) => NativeParagraph[];
  }
  interface NativeSpacingHost {
    isReadOnly: () => boolean;
    restrictEditHandler: { isRestrictProtectOn: boolean };
    data: {
      doc: {
        getDataLogic: (name: string) => NativeLogic;
        getMainTextLength: () => number;
        getBodyRange: (pos: number) => { begin: number; end: number };
        contentControls: { collect: (pos: number, len: number) => unknown[] };
      };
      api: { isConnected: () => boolean; hasBlocking: () => boolean };
      selection: {
        selContext: { isInHeaderFooter: boolean };
        selInfo: { getSelectionInfo: () => Record<string, unknown> };
      };
    };
    view: { uilManager: { editHandler: {
      cmdExecutor: { exec: (command: unknown) => unknown };
      paraFormat: { docCmdExec: unknown };
    } } };
  }
  const nativeBuildSupported = nativeBuildMatches();
  const upgradedLayout = nativeBuildSupported && nativeBuildMatches(true);
  const nativeRuntime = globalThis as { APP?: NativeSpacingHost };
  const nativeInitialHost = nativeRuntime.APP;
  const nativeInitialDoc = nativeInitialHost?.data?.doc;
  let currentActiveDocument: unknown;
  // 2026-11-06 真机复测（320 段长文、修订开启）：套用到第 180 段左右（约第 23 秒）时，
  // 编辑器把内部文档对象整个换成重新载入的同一公文（APP.data.doc 换了对象；frame 若导航，
  // 本函数已随页面终止）。此后此前取得的公开段落集合对后面的段落读作起止 0、文字为空，
  // 按原文档核对的原生判断也不再成立、等多久都不会就绪。检测到后不再写入，如实报告。
  const editorDocumentReplaced = (): boolean => nativeBuildSupported && nativeInitialDoc !== undefined
    && (nativeRuntime.APP !== nativeInitialHost || nativeRuntime.APP?.data?.doc !== nativeInitialDoc);

  // Shared native editability / body / content-control / revision-view guards (A-02, A-07).
  const nativeEditableContext = (): boolean => {
    if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return false;
    try {
      const app = nativeInitialHost, doc = nativeInitialDoc;
      if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api
        || app.isReadOnly() !== false || app.restrictEditHandler.isRestrictProtectOn !== false
        || app.data.api.isConnected() !== true || app.data.api.hasBlocking() !== false
        || app.data.selection.selContext.isInHeaderFooter !== false) return false;
      const info = app.data.selection.selInfo.getSelectionInfo();
      return ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
        'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
        'isIncludeUnEditableControl', 'isOutOfEditableArea'].every(key => info[key] === false);
    } catch { return false; }
  };
  const hasNoNativeControls = (start: number, len: number): boolean => {
    if (!nativeBuildSupported || !nativeInitialDoc) return false;
    try {
      const controls = nativeInitialDoc.contentControls.collect(start, len);
      return Array.isArray(controls) && controls.length === 0;
    } catch { return false; }
  };
  const inNativeMainBody = (start: number, end: number): boolean => {
    if (!nativeBuildSupported || !nativeInitialDoc) return false;
    try {
      const length = nativeInitialDoc.getMainTextLength();
      const body = nativeInitialDoc.getBodyRange(0);
      return Number.isSafeInteger(length) && length >= 1 && body.begin === 0
        && Number.isSafeInteger(start) && Number.isSafeInteger(end)
        && start >= 0 && end > start && end <= body.end && end <= length;
    } catch { return false; }
  };
  const trackedViewSafe = async (): Promise<boolean> => {
    try {
      const track = await maybeAwait(readLive(currentActiveDocument, 'TrackRevisions'));
      if (track === false) return true;
      if (track !== true || !nativeInitialDoc) return false;
      const utils = readLive(readLive(nativeInitialDoc, 'viewSettings'), 'utils');
      const hiddenMode = readLive(utils, 'isRevisionHiddenMode');
      return typeof hiddenMode === 'function' && hiddenMode.call(utils) === true;
    } catch { return false; }
  };

  // 公开 Text 确实为空时，只有整个原生段（包括段标）都是隐藏删除修订才免报。
  // 不凭空字符串、排版缓存或某一个字符的修订状态推断整段不可见。
  const fullyDeletedParagraph = async (range: unknown): Promise<boolean> => {
    const doc = nativeInitialDoc;
    if (!nativeBuildSupported || !doc) return false;
    try {
      const start = await readNumber(range, 'Start'), end = await readNumber(range, 'End');
      const length = doc.getMainTextLength();
      if (editorDocumentReplaced() || !Number.isSafeInteger(length) || start === undefined || end === undefined
        || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start
        || end > length) return false;
      const logic = doc.getDataLogic('final'), len = end - start;
      const ps = logic.collectPapxs(start, len);
      if (ps.length !== 1 || ps[0]?.good !== true || ps[0].pos !== start || ps[0].len !== len
        || logic.specHidden.getText(start, len).text !== '') return false;
      const prime = readLive(logic.specHidden, 'prime'), getText = readLive(prime, 'getText');
      const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
      const isHidden = readLive(utils, 'isRevisionHiddenChp'), collect = readLive(logic, 'collectChpxs');
      if (typeof getText !== 'function' || typeof isHidden !== 'function' || typeof collect !== 'function') return false;
      // 删除修订可能把多枚旧段标保留在同一个原生段内，按段落模型定界。
      if (getText.call(prime, end - 1, 1) !== '\r') return false;
      const runs = collect.call(logic, start, len) as NativeParagraph[];
      if (!Array.isArray(runs) || !runs.length || runs.length > 10000) return false;
      let cursor = start;
      for (const run of runs) {
        const deletion = readLive(run.prop.revision, 'delete');
        if (run.good !== true || run.pos !== cursor || !Number.isSafeInteger(run.len) || run.len <= 0
          || cursor + run.len > end || !deletion || typeof deletion !== 'object' || Array.isArray(deletion)
          || isHidden.call(utils, run.prop) !== true) return false;
        cursor += run.len;
      }
      return cursor === end;
    } catch { return false; }
  };

  // A missing property and a failed getter are distinct. Only explicit
  // negative evidence permits removing a visually blank paragraph.
  const paragraphNumbering = (prop: Record<string, unknown>, blank: boolean): boolean | undefined => {
    try {
      const getter = prop.getPropVal;
      if (getter !== undefined && typeof getter !== 'function') return undefined;
      const list = typeof getter === 'function' ? getter.call(prop, 'list_id') : prop.list_id;
      const method = prop.hasAutoNum;
      if (method !== undefined && typeof method !== 'function') return undefined;
      const automatic = typeof method === 'function' ? method.call(prop) : undefined;
      if (method !== undefined && typeof automatic !== 'boolean') return undefined;
      if (list !== undefined && (typeof list !== 'number' || !Number.isSafeInteger(list) || list < -1)) return undefined;
      if (automatic === true || (list !== undefined && list !== -1)) return true;
      return !blank || list === -1 || automatic === false ? false : undefined;
    } catch { return undefined; }
  };

  const nativeValue = (prop: Record<string, unknown>, key: string): unknown => {
    try { return typeof prop.getPropVal === 'function' ? prop.getPropVal.call(prop, key) : prop[key]; }
    catch { return undefined; }
  };
  const nativeZeroSide = (prop: Record<string, unknown>, side: string): boolean =>
    nativeValue(prop, `para_margin_${side}`) === 0
    && nativeValue(prop, `para_lineunit_margin_${side}`) === 0
    && nativeValue(prop, `para_margin_${side}_auto`) === false;

  // Read again at each omission: earlier bridge awaits or setters may alter formatting.
  const nativeMatchesFor = async (holder: unknown, kind: ParagraphKind): Promise<(field: string) => boolean> => {
    const no = (): boolean => false;
    if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return no;
    const start = await readNumber(holder, 'Start'), end = await readNumber(holder, 'End');
    const text = await readTextStrict(holder);
    if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < 0 || end <= start || end - start > 8192 || typeof text !== 'string') return no;
    const style = styleFor(kind), doc = nativeInitialDoc, app = nativeInitialHost;
    const matched = new Set<string>();
    try {
      if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api) return no;
      const logic = doc.getDataLogic('final'), body = doc.getBodyRange(start);
      if (body.begin !== 0 || body.end !== doc.getMainTextLength() || end > body.end
        || logic.specHidden.getText(start, end - start).text !== text) return no;
      const ps = logic.collectPapxs(start, end - start);
      if (!ps.length || ps.length > 16) return no;
      let position = start;
      for (const p of ps) {
        if (p.good !== true || p.pos !== position || !Number.isSafeInteger(p.len) || p.len <= 0
          || (nativeValue(p.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(p.prop, 'para_type') ?? 0) !== 0
          || p.prop.table_row !== undefined) return no;
        position += p.len;
      }
      if (position !== end) return no;
      const every = (key: string, value: unknown): boolean => ps.every(p => nativeValue(p.prop, key) === value);
      if (ps.every(p => nativeZeroSide(p.prop, 'before'))) matched.add('before');
      if (ps.every(p => nativeZeroSide(p.prop, 'after'))) matched.add('after');
      if (every('first_line_indent_chars', style.firstLineIndent * 100)
        && (style.firstLineIndent !== 0 || every('first_line_indent_abs', 0))) matched.add('indent');
      if (every('widow_control', false)) matched.add('widow');
      if (ps.every(p => {
        const line = nativeValue(p.prop, 'line_spacing');
        return readLive(line, 'rule') === 'exact' && readLive(line, 'value') === 560;
      })) matched.add('line');
      const collect = readLive(logic, 'collectChpxs');
      if (typeof collect === 'function') {
        const chars: unknown = collect.call(logic, start, end - start);
        const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
        const isHidden = readLive(utils, 'isRevisionHiddenChp');
        if (Array.isArray(chars) && chars.length > 0 && chars.length <= 10000 && typeof isHidden === 'function') {
          const vector = readLive(readLive(readLive(doc, 'fonttable'), 'naked_fonts'), 'vector');
          let tested = 0;
          let charsValid = true;
          let sizeOk = true;
          let charSpacingOk = true;
          let scalingOk = true;
          let fontOk = Array.isArray(vector);
          position = start;
          for (const c of chars as NativeParagraph[]) {
            if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len) || c.len < 1 || c.pos + c.len > end) {
              charsValid = false;
              break;
            }
            position += c.len;
            const hidden = !!isHidden.call(utils, c.prop);
            if (hidden || !logic.specHidden.getText(c.pos, c.len).text.trim()) continue;
            tested++;
            if (sizeOk && nativeValue(c.prop, 'font_size_normal') !== style.size * 20) sizeOk = false;
            if (charSpacingOk && nativeValue(c.prop, 'spacing') !== 0) charSpacingOk = false;
            if (scalingOk && nativeValue(c.prop, 'character_scale') !== 100) scalingOk = false;
            if (fontOk) {
              for (const key of ['font_name_asia_east', 'font_name_ascii']) {
                const id = nativeValue(c.prop, key);
                if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0 || id >= 65536
                  || readLive(readLive((vector as unknown[])[id], 'private'), 'name') !== style.font) {
                  fontOk = false;
                  break;
                }
              }
            }
          }
          if (charsValid && tested > 0 && position === end) {
            if (sizeOk) matched.add('size');
            if (charSpacingOk) matched.add('char-spacing');
            if (scalingOk) matched.add('scaling');
            if (fontOk) matched.add('font');
          }
        }
      }
    } catch { return no; }
    const expectedAlign = { left: 1, center: 2, right: 3, justify: 4 }[style.alignment];
    return (field: string): boolean => {
      try {
        if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api) return false;
        // Alignment is written last; earlier setters (e.g. SetFixedLineSpacing) can
        // overwrite it, so always re-read live alignment from the native model.
        if (field === 'alignment') {
          const logic = doc.getDataLogic('final'), body = doc.getBodyRange(start);
          if (body.begin !== 0 || body.end !== doc.getMainTextLength() || end > body.end
            || logic.specHidden.getText(start, end - start).text !== text) return false;
          const ps = logic.collectPapxs(start, end - start);
          if (!ps.length || ps.length > 16) return false;
          let position = start;
          for (const p of ps) {
            if (p.good !== true || p.pos !== position || !Number.isSafeInteger(p.len) || p.len <= 0
              || (nativeValue(p.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(p.prop, 'para_type') ?? 0) !== 0
              || p.prop.table_row !== undefined) return false;
            position += p.len;
          }
          return position === end && ps.every(p => nativeValue(p.prop, 'horizontal_align_mode') === expectedAlign);
        }
        return matched.has(field);
      } catch { return false; }
    };
  };

  // 2026-09-28: current host omits Range.ListFormat. Its own numbering
  // service supplies the rendered label; never insert it into Range.Text.
  type NumberingRead = { state: 'unavailable' | 'none' | 'unknown' }
    | { state: 'numbered'; label: string; kind: 'h1' | 'h2' | 'h3' | 'h4' };
  let objectParagraphs = 0;
  const numberingCounts = { recognized: 0, skipped: 0 };
  // 未能确认编号而跳过的段落序号（前 5 个），写进提示便于用户核对（2026-11-06）。
  const numberingSkippedAt: number[] = [];
  const skipNumbering = (paragraphIndex: number): void => {
    numberingCounts.skipped += 1;
    if (numberingSkippedAt.length < 5 && !numberingSkippedAt.includes(paragraphIndex)) numberingSkippedAt.push(paragraphIndex);
  };
  // 2026-11-06 真机（S6，修订关闭）：删字后后面各段位置前移，原生模型稍后才跟上；
  // 引擎同步的快速通道只等约 50 毫秒，随即核对编号会因位置对不上判为“未知”，本段被跳过
  // 并误报“自动编号无法确认层级”。最近 2 秒内改过文字时，判为未知就每 100 毫秒重核，最多 1 秒。
  let lastTextChangeAt = 0;
  // 落款空行调整结果（见 normalizeDocumentWhitespace）；未识别到落款单位时保持 undefined。
  // 结束语前删除的空行数与落款各行首尾空格的处理结果（2.1.61）同样只在识别到落款时记录。
  let closingRemoved = 0;
  let titleBlanksRemoved = 0;
  // 标题与正文同段时未能分段写字体的段数（2.1.66）。
  let headingSpansSkipped = 0;
  // 公开段落范围读不到、未能处理的段数（2026-11-05，见段落遍历处）。
  let unreadParagraphs = 0;
  // 编辑器在套用中途换掉了内部文档对象（2026-11-06，见 editorDocumentReplaced）：
  // 此后不再写入；reloadedAtParagraph 为未套用的第一段（0 表示段落已遍历完、收尾未做）。
  let editorReloaded = false;
  let reloadedAtParagraph = 0;
  // 最近一次成组写入的首段与时间：编辑器换文档对象时，刚写下的这一组可能没有落进新文档
  //（S2L 实测：停在第 276 段，第 260–275 段的段距未改），3 秒内的这一组也算作未套用完。
  let lastGroupWrite: { index: number; at: number } | undefined;
  // 附件说明：“附件：”单独成行时是否已把第一个附件名称接上（2.1.67）。
  let attachmentLead: 'joined' | 'skipped' | undefined;
  // 标题加粗未能按要求设置的段数（2.1.67）。
  let headingBoldSkipped = 0;
  // 字距、缩放需要调整却未能用编辑器命令写入的段数（2026-11-06，见 nativeCharacterReset）。
  let characterResetSkipped = 0;
  // 字体颜色需要改为黑色却未能用编辑器命令写入的段数（2026-12-10）。
  let colorResetSkipped = 0;
  // 全角/半角需改与已改的处数（2.1.67）。
  let widthPlanned = 0;
  let widthFixed = 0;
  let titleBlanksSkipped = false;
  let titleGapSkipped = false;
  // 附件之间的空行（2.1.67）：已删除行数；有空行却未能删除时为 true。
  let attachmentBlanksRemoved = 0;
  let attachmentBlanksSkipped = false;
  // 附件说明中含修订隐藏内容、未能按实测位置对齐的行数（2026-11-06，见 alignAttachments）。
  let attachmentAlignSkipped = 0;
  let signatureWhitespace: 'trimmed' | 'compliant' | 'skipped' | undefined;
  let signatureSpacing: 'adjusted' | 'compliant' | 'skipped' | undefined;
  const numberingBuildSupported = nativeBuildMatches();
  const automaticHeading = (label: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined => {
    if (label.length > 64 || /[\r\n]/u.test(label)) return undefined;
    const text = label.trim();
    if (/^[零〇一二三四五六七八九十百千]+、$/u.test(text)) return 'h1';
    if (/^(?:（[零〇一二三四五六七八九十百千]+）|\([零〇一二三四五六七八九十百千]+\))$/u.test(text)) return 'h2';
    if (/^[0-9０-９]+[.．]$/u.test(text)) return 'h3';
    if (/^(?:（[0-9０-９]+）|\([0-9０-９]+\))$/u.test(text)) return 'h4';
    return undefined;
  };
  const fromLabel = (value: unknown): NumberingRead => {
    if (typeof value !== 'string' || value.length > 64) return { state: 'unknown' };
    const kind = automaticHeading(value);
    return kind === undefined ? { state: 'unknown' } : { state: 'numbered', label: value.trim(), kind };
  };
  interface NumberingNode {
    pos: number; end: number; level: number; rawListId: number; isVirtual: boolean;
  }
  type NumberingHost = NativeSpacingHost & { data: { autonum: {
    doc: unknown; dataLogic: unknown;
    getAutoNumNodeByPos: (pos: number) => NumberingNode | undefined;
    formatAutoNumNode: (node: NumberingNode) => string;
  } } };
  const readAutomaticNumbering = async (range: unknown, expected: string): Promise<NumberingRead> => {
    // Prefer the verified engine over the incomplete public facade on this build.
    if (numberingBuildSupported && nativeInitialHost && nativeInitialDoc) {
      try {
        const start = await readNumber(range, 'Start');
        const end = await readNumber(range, 'End');
        const text = await readTextStrict(range);
        const app = nativeInitialHost as NumberingHost;
        const doc = nativeInitialDoc;
        const length = doc.getMainTextLength();
        if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api || text !== expected
          || start === undefined || end === undefined || !Number.isSafeInteger(start)
          || !Number.isSafeInteger(end) || start < 0 || end <= start
          || !Number.isSafeInteger(length) || end > length) return { state: 'unknown' };
        const logic = doc.getDataLogic('final');
        const paragraphs = logic.collectPapxs(start, end - start);
        if (paragraphs.length !== 1) return { state: 'unknown' };
        const paragraph = paragraphs[0]!;
        if (paragraph.pos !== start || paragraph.len !== end - start
          || logic.specHidden.getText(start, end - start).text !== text) return { state: 'unknown' };
        const id = paragraph.prop.list_id;
        if (id === undefined || id === -1) return { state: 'none' };
        const level = paragraph.prop.list_level;
        if (!Number.isSafeInteger(id) || (id as number) < 0
          || !Number.isSafeInteger(level) || (level as number) < 0 || (level as number) > 8) return { state: 'unknown' };
        const service = app.data.autonum;
        if (service?.doc !== doc || service.dataLogic !== logic) return { state: 'unknown' };
        // Unlike the rendered-node cache, this resolves preceding list items
        // even when the paragraph has not been laid out on screen yet.
        const node = service.getAutoNumNodeByPos(start);
        if (!node || node.isVirtual || node.pos !== start || node.end !== end
          || node.level !== level || node.rawListId !== id) return { state: 'unknown' };
        const label = service.formatAutoNumNode(node);
        if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api
          || logic.specHidden.getText(start, end - start).text !== text) return { state: 'unknown' };
        return fromLabel(label);
      } catch { return { state: 'unknown' }; }
    }
    try {
      for (const list of await nestedCandidates(range, 'ListFormat')) {
        const raw = await maybeAwait(readLive(list, 'ListString'));
        if (typeof raw === 'string' && raw.trim() !== '') {
          if (await readTextStrict(range) !== expected) return { state: 'unknown' };
          return fromLabel(raw);
        }
        const type = await readNumber(list, 'ListType');
        if (type === 0) return { state: 'none' };
        if (type !== undefined || typeof raw === 'string') return { state: 'unknown' };
      }
    } catch { return { state: 'unknown' }; }
    return { state: 'unavailable' };
  };
  const readNumberingSettled = async (range: unknown, expected: string): Promise<NumberingRead> => {
    let read = await readAutomaticNumbering(range, expected);
    for (let waited = 0; read.state === 'unknown' && waited < 1000 && Date.now() - lastTextChangeAt < 2000; waited += 100) {
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      read = await readAutomaticNumbering(range, expected);
    }
    return read;
  };
  // 2026-11-06 真机（S6，修订关闭）：删段之前取得的公开段落集合会一直保持旧段数，并把
  // 文末之后的项返回成越过文档末尾的范围。这样的项不可能是真实段落：视为已到文末。
  // 刚改过文字时原生长度可能稍后才更新，按同样的方式稍等再判断。
  const rangeBeyondDocument = async (range: unknown): Promise<boolean> => {
    if (!nativeBuildSupported || nativeInitialDoc === undefined || editorDocumentReplaced()) return false;
    const beyond = async (): Promise<boolean> => {
      const start = await readNumber(range, 'Start'), end = await readNumber(range, 'End');
      let length: unknown;
      try { length = nativeInitialDoc.getMainTextLength(); } catch { return false; }
      return typeof length === 'number' && Number.isSafeInteger(length)
        && ((start !== undefined && start >= length && end !== undefined && end > start) || (end !== undefined && end > length));
    };
    let result = await beyond();
    for (let waited = 0; result && waited < 1000 && Date.now() - lastTextChangeAt < 2000; waited += 100) {
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      result = await beyond();
    }
    return result;
  };

  type PageHost = NativeSpacingHost & {
    isWebMode: () => boolean;
    openApi: { getTableCount: () => number; getTableRange: (index: number) => { pos: number; len: number } };
    data: {
      doc: {
        sections: { getSection: (pos: number) => {
          sepx?: { margin?: unknown; getPropVal: (key: string) => unknown };
          getPageWidth: () => number; getPageHeight: () => number;
          getPageMargin: () => { top: number; bottom: number; left: number; right: number };
          getColumnsCount: () => number; getGutterMargin: () => number;
          getMultiPages: () => number; getTextFlow: () => number;
        } };
        getDataLogic: (name: string) => NativeLogic & { collectChpxs: (pos: number, len: number) => NativeParagraph[] };
      };
      api: { hasCommands: () => boolean; commandCallbacks: Map<string, unknown> };
    };
    view: { uilManager: { editHandler: { cmdExecutor: {
      sendCommandBlock: (command: unknown, callback: (reply: unknown) => void) => unknown;
    } } } };
  };

  const editablePage = (app: PageHost): boolean => {
    const info = app.data.selection.selInfo.getSelectionInfo();
    return app.isReadOnly() === false && app.isWebMode() === false
      && app.restrictEditHandler.isRestrictProtectOn === false && app.data.api.isConnected() === true
      && app.data.api.hasBlocking() === false && app.data.api.hasCommands() === false
      && app.data.selection.selContext.isInHeaderFooter === false
      && ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
        'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
        'isIncludeUnEditableControl', 'isOutOfEditableArea'].every(key => info[key] === false);
  };

  // On the inspected build PageSetup setters dereference sepx.margin even
  // when only getPropVal('margin') exists. Choose the native path BEFORE
  // assigning any public property. Never replay an attempted public write.
  const applyInheritedMargins = async (document: unknown): Promise<OneShotLayoutApplyCounts['pageMargins'] | undefined> => {
    if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return;
    const app = nativeInitialHost as PageHost;
    const skipped = { success: 0, mismatch: 0, skipped: 4 };
    const verified = { success: 4, mismatch: 0, skipped: 0 };
    let inherited = false, issued = false;
    try {
      const doc = app.data.doc;
      if (editorDocumentReplaced()) return skipped;
      const section = doc.sections?.getSection(0);
      if (!section?.sepx) return;
      inherited = section.sepx.margin === undefined;
      const targets = PAGE_MARGIN_TARGETS.map(t => t.value * 15); // 96 dpi pixels to twips
      const readMargins = (): number[] => {
        const m = doc.sections.getSection(0).getPageMargin();
        return [m.top, m.bottom, m.left, m.right];
      };
      const matches = (values: number[]): boolean => values.every((v, i) =>
        Number.isSafeInteger(v) && Math.abs(v - targets[i]!) <= 15);
      const initial = readMargins();
      if (matches(initial)) return verified;
      if (!inherited) return;
      if (!initial.every(v => Number.isSafeInteger(v) && v >= 0)) return skipped;
      const n = doc.getMainTextLength();
      const width = section.getPageWidth(), height = section.getPageHeight();
      if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000 || !Number.isSafeInteger(width)
        || !Number.isSafeInteger(height) || width <= targets[2]! + targets[3]! || height <= targets[0]! + targets[1]!
        || !section.sepx.getPropVal('margin') || await readNumber(readLive(document, 'Sections'), 'Count') !== 1) return skipped;
      const engine = app.data.api, callbacks = engine.commandCallbacks;
      const executor = app.view.uilManager.editHandler.cmdExecutor, send = executor.sendCommandBlock;
      const rawText = (): string | undefined => {
        const prime = readLive(doc.getDataLogic('final').specHidden, 'prime');
        const get = readLive(prime, 'getText');
        const raw: unknown = typeof get === 'function' ? get.call(prime, 0, n) : undefined;
        return typeof raw === 'string' && raw.length === n ? raw : undefined;
      };
      const safe = (): boolean => {
        const current = doc.sections.getSection(0), body = doc.getBodyRange(0);
        return !editorDocumentReplaced() && readLive(globalThis, 'WPSOpenApi') === api
          && app.data.api === engine && engine.commandCallbacks === callbacks && callbacks instanceof Map
          && app.view.uilManager.editHandler.cmdExecutor === executor && executor.sendCommandBlock === send
          && typeof send === 'function' && editablePage(app) && doc.getMainTextLength() === n
          && body.begin === 0 && body.end === n && doc.contentControls.collect(0, n).length === 0
          && current === doc.sections.getSection(n - 1) && current.getColumnsCount() === 1
          && current.getGutterMargin() === 0 && current.getMultiPages() === 0 && current.getTextFlow() === 0
          && current.getPageWidth() === width && current.getPageHeight() === height;
      };
      const before = rawText();
      if (before === undefined || !safe() || callbacks.has('formatOp') || doc.sections.getSection(0) !== section
        || section.sepx.margin !== undefined || readMargins().some((v, i) => v !== initial[i])) return skipped;
      const [top, bottom, left, right] = targets.map(v => v / 20); // Sec_Margins unit 0 is points
      let callback!: (reply: unknown) => void;
      const reply = new Promise<unknown>(resolve => { callback = resolve; });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const until = Date.now() + 15_000;
      try {
        assertBeforeMutation();
        issued = true;
        if (send.call(executor, { name: 'formatOp', param: { pos: 0, len: 1, opType: 200, unit: 0,
          left, right, top, bottom, broadcast: true, scope: 0 } }, callback) !== true) throw GROUP_STRICT_ERROR;
        const result = await Promise.race([reply, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(GROUP_STRICT_ERROR), 15_000);
        })]);
        if (readLive(result, 'cmdName') !== 'formatOp' || readLive(result, 'success') !== true
          || readLive(result, 'error') !== 0) throw GROUP_STRICT_ERROR;
        while (Date.now() < until) {
          assertBeforeDeadline();
          if (editorDocumentReplaced() || !engine.isConnected()) throw GROUP_STRICT_ERROR;
          if (safe() && matches(readMargins())) {
            if (rawText() !== before) throw GROUP_STRICT_ERROR;
            return verified;
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw GROUP_STRICT_ERROR;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (callbacks.get('formatOp') === callback) callbacks.delete('formatOp');
      }
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      if (issued) throw GROUP_STRICT_ERROR;
      return inherited ? skipped : undefined;
    }
  };

  // Inspected 2026-09-21: native menu -> autoAdjustTable(pos,len,mode:0).
  // Public Table.AutoAdjustTable returns after 100ms, before the server reply.
  // Use the same guarded blocking dispatcher with its existing reply callback;
  // no UI selection, patched host method, speculative signature or replay.
  const fitNativeTable = async (index: number, tableCount: number, range: unknown): Promise<boolean> => {
    if (!nativeBuildSupported || !nativeInitialHost) return false;
    let issued = false;
    try {
      const start = await readNumber(range, 'Start');
      const end = await readNumber(range, 'End');
      const text = await readTextStrict(range);
      if (start === undefined || end === undefined || !Number.isSafeInteger(start)
        || !Number.isSafeInteger(end) || start < 0 || end <= start || end - start > 1_000_000
        // 表内可有已删除的修订文字（最终状态视图隐藏，Range.Text 只含可见文字）：
        // 可见投影由 safe() 逐字核对，原始文字随格式快照前后核对（2.1.67）。
        || typeof text !== 'string' || text.length > end - start
        || await readNumber(range, 'Start') !== start || await readNumber(range, 'End') !== end
        || await readTextStrict(range) !== text) return false;
      const app = nativeInitialHost as PageHost;
      const doc = app.data.doc;
      const logic = doc.getDataLogic('final') as NativeLogic & {
        collectChpxs: (pos: number, len: number) => NativeParagraph[];
      };
      const upstream = readLive(logic, 'upstream');
      const collectUpstream = isObjectLike(upstream) ? readLive(upstream, 'collectChpxs') : undefined;
      const useUpstreamChars = typeof collectUpstream === 'function';
      const api = app.data.api;
      const editor = app.view.uilManager.editHandler;
      const executor = editor.cmdExecutor;
      const send = executor.sendCommandBlock;
      const callbacks = api.commandCallbacks;
      const section = doc.sections.getSection(start);
      const mainLength = doc.getMainTextLength();
      const width = (): number => {
        const margin = section.getPageMargin();
        return section.getPageWidth() - margin.left - margin.right;
      };
      const pageWidth = width();
      const compatibility = readLive(doc, 'isCompatibilityMode');
      const legacy = typeof compatibility === 'function' && compatibility.call(doc) === true;
      const safe = (): boolean => {
        const target = app.openApi.getTableRange(index);
        const body = doc.getBodyRange(start);
        return nativeRuntime.APP === app && app.data.doc === nativeInitialDoc && app.data.doc === doc
          && doc.getDataLogic('final') === logic && readLive(logic, 'upstream') === upstream
          && (!useUpstreamChars || readLive(upstream, 'collectChpxs') === collectUpstream)
          && app.data.api === api
          && app.view.uilManager.editHandler === editor && editor.cmdExecutor === executor
          && executor.sendCommandBlock === send && typeof send === 'function'
          && api.commandCallbacks === callbacks && callbacks instanceof Map
          && editablePage(app)
          && app.openApi.getTableCount() === tableCount && target.pos === start && target.len === end - start
          && doc.getMainTextLength() === mainLength && body.begin === 0 && body.end === mainLength && end <= mainLength
          && doc.contentControls.collect(start, end - start).length === 0
          && doc.sections.getSection(start) === section && doc.sections.getSection(end - 1) === section
          && section.getColumnsCount() === 1 && section.getGutterMargin() === 0
          && section.getMultiPages() === 0 && section.getTextFlow() === 0
          && Number.isSafeInteger(pageWidth) && pageWidth > 0 && width() === pageWidth
          && logic.specHidden.getText(start, end - start).text === text;
      };
      const snapshot = (): { format: string; widths: number[]; outerCells?: number[][]; parentWidths: number[] } | undefined => {
        const paragraphs = logic.collectPapxs(start, end - start);
        if (!Array.isArray(paragraphs) || !paragraphs.length || paragraphs.length > 10000) return;
        const nested = paragraphs.some(p => p.prop.nest_level === 2);
        // The editor exposes the range of the outer table only. For a two-level
        // table require complete rows, no merged cells or hidden content, and
        // include the entire inner grid in the immutable format snapshot.
        if (nested && (!upgradedLayout || text.length !== end - start || hasInlineObject(text)
          || paragraphs[0]?.prop.nest_level !== 1 || paragraphs.at(-1)?.prop.nest_level !== 1
          || paragraphs.at(-1)?.prop.para_type !== 2)) return;
        const outerCells: number[][] = [];
        const parentWidths: number[] = [];
        const nestedIn = new Map<number, number>();
        let inInner = false, innerRowEnded = false, innerCells = 0, outerCount = 0;
        let position = start;
        const widths: number[] = [];
        const formats: unknown[] = [];
        for (const p of paragraphs) {
          if (p.good !== true || p.pos !== position || !Number.isSafeInteger(p.len) || p.len <= 0
            || p.pos + p.len > end || (p.prop.nest_level !== 1 && !(nested && p.prop.nest_level === 2))
            || (p.prop.para_type !== undefined && p.prop.para_type !== 0
              && p.prop.para_type !== 1 && p.prop.para_type !== 2)) return;
          const { table_row: row, ...props } = p.prop;
          const inner = p.prop.nest_level === 2;
          if (nested) {
            if (inInner && !inner && (!innerRowEnded || p.prop.para_type === 2)) return;
            inInner = inner;
            innerRowEnded = inner && p.prop.para_type === 2;
            if (p.prop.para_type === 1) {
              if (inner) innerCells++;
              else outerCount++;
            }
          }
          if (p.prop.para_type === 2) {
            if (!isObjectLike(row)) return;
            const grid = readLive(row, 'rgdxa');
            const cells = readLive(row, 'tableCells');
            if (!Array.isArray(grid) || grid.length < 2 || !grid.every(Number.isSafeInteger)
              || !grid.every((v, i) => i === 0 || v > grid[i - 1]) || !Array.isArray(cells)) return;
            if (nested) {
              if (grid.length > 256 || cells.length !== grid.length - 1
                || cells.some(cell => readLive(cell, 'vertMerge') !== 0)
                || cells.length !== (inner ? innerCells : outerCount)) return;
              if (inner) {
                // A depth-one cell ends at its para_type=1 marker, after its
                // inner table. Count completed cells to find the parent column.
                nestedIn.set(outerCount, Math.max(nestedIn.get(outerCount) ?? 0, grid[grid.length - 1] - grid[0]));
                innerCells = 0;
                formats.push({ pos: p.pos, len: p.len, props: p.prop });
                position += p.len;
                continue;
              }
              outerCount = 0;
              const sizes = grid.slice(1).map((v: number, i: number) => v - grid[i]);
              if (grid[0] !== 0 || (outerCells.length > 0 && sizes.length !== outerCells[0]!.length)) return;
              for (const [column, innerWidth] of nestedIn) {
                const size = sizes[column];
                if (size === undefined || innerWidth > size + 2) return;
                parentWidths.push(size);
              }
              nestedIn.clear();
              outerCells.push(sizes);
            }
            // In compatibility mode WPS may fit the outside cells' text
            // edges. Require both overhangs to match their own padding.
            const left = readLive(row, 'defCellInnerMarginLeft'), right = readLive(row, 'defCellInnerMarginRight');
            const last = grid[grid.length - 1];
            const insetFit = legacy && typeof left === 'number' && Number.isSafeInteger(left) && left > 0
              && typeof right === 'number' && Number.isSafeInteger(right) && right > 0
              && grid[0] < 0 && last > pageWidth && Math.abs(grid[0] + left) <= 2
              && Math.abs(last - right - pageWidth) <= 2;
            widths.push(insetFit ? last - right - (grid[0] + left) : last - grid[0]);
            formats.push({ cells: cells.length });
            // WPS tracks width changes on the invisible row marker. Its
            // revision contains the previous table_row and a new timestamp;
            // it is not a cell paragraph's text or paragraph formatting.
            delete props.revision;
          } else if (row !== undefined) return;
          formats.push({ pos: p.pos, len: p.len, props });
          position += p.len;
        }
        if (position !== end || widths.length === 0 || (nested && !parentWidths.length)) return;
        // WPS 样式层 logic.collectChpxs(pos, len) 的缓存辅助函数在命中/未命中交替时只单步
        // 调用 upstream.movePapxToNext(c)，不会跳到当前段；autoAdjustTable 的 doModifyPapx
        // 把各行标记（para_type=2）逐出 chpxTable 后，表内多段再调 collectChpxs 会把先前单元格
        // 样式误并入行标记并写入缓存，导致写前后快照误报不符（2026-12-02 真机表 2 实证）。
        // 优先读不含该样式缓存的 logic.upstream.collectChpxs（经 getRevisedChp 覆盖全部
        // 直接字符格式与修订，段落样式 basestyle 已由上方 formats 逐段核对）；无 upstream 时回退。
        const chars = useUpstreamChars
          ? (collectUpstream as (pos: number, len: number) => NativeParagraph[]).call(upstream, start, end - start)
          : logic.collectChpxs(start, end - start);
        try {
          if (!Array.isArray(chars) || !chars.length || chars.length > 10000) return;
          position = start;
          for (const c of chars) {
            if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len)
              || c.len <= 0 || c.pos + c.len > end || !c.prop) return;
            position += c.len;
          }
          if (position !== end) return;
          const prime = readLive(logic.specHidden, 'prime') as { getText?: (pos: number, len: number) => unknown } | undefined;
          const raw = typeof prime?.getText === 'function' ? prime.getText(start, end - start) : undefined;
          if (typeof raw !== 'string' || raw.length !== end - start) return;
          // In-memory only. mixMarks is a derived cache, not character/paragraph formatting.
          const format = JSON.stringify([formats, chars, raw], (key, value: unknown) => {
            if (key === 'mixMarks') return undefined;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              const object = value as Record<string, unknown>;
              return Object.fromEntries(Object.keys(object).sort().map(k => [k, object[k]]));
            }
            return value;
          });
          return { format, widths, parentWidths, ...(nested ? { outerCells } : {}) };
        } finally {
          if (useUpstreamChars && Array.isArray(chars)) {
            for (const c of chars) {
              const free = readLive(c, 'free');
              if (typeof free === 'function') free.call(c);
            }
          }
        }
      };
      if (!safe() || callbacks.has('autoAdjustTable')) return false;
      const before = snapshot();
      if (!before) return false;
      // 已与版心同宽（与写后核对同一 2 twips 容差）时直接跳过，避免重复派发命令与增加修订记录。
      if (before.widths.every(w => Math.abs(w - pageWidth) <= 2)) return true;
      // Widen a regular outer grid only. Shrinking it could squeeze a nested table.
      if (before.outerCells && (before.widths.some(w => w >= pageWidth)
        || before.outerCells.some(row => row.some((size, i) => size !== before.outerCells![0]![i])))) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let resolveReply!: (reply: unknown) => void;
      const reply = new Promise<unknown>(resolve => { resolveReply = resolve; });
      const callback = (result: unknown): void => { resolveReply(result); };
      let waiting = true;
      try {
        const timeout = new Promise<never>((_, reject) => {
          // 2026-12-02 真机实测（1.5 万字 10 表修订公文）：36 行含 400 段修订字符的表 3
          // 单表 WPS 执行加稳定耗时达 18–21 秒（紧贴 20 秒边界偶发超时）；单表等待上限
          // 放宽至 60 秒（仍远低于单次套用 270 秒总上限），写前后核对与超时锁定不变。
          // Never exceed the caller's deadline budget (A-15).
          const remainingMs = deadlineAt === undefined ? 60_000 : Math.max(0, Math.min(60_000, deadlineAt - Date.now()));
          timer = setTimeout(() => reject(deadlineAt !== undefined && Date.now() >= deadlineAt ? DEADLINE_ERROR : GROUP_STRICT_ERROR), remainingMs);
        });
        // No awaits between the last validation and dispatch.
        assertBeforeMutation();
        if (!safe()) return false;
        issued = true;
        if (send.call(executor, { name: 'autoAdjustTable', param: { pos: start, len: end - start, mode: 0 } }, callback) !== true) {
          throw GROUP_STRICT_ERROR;
        }
        const result = await Promise.race([reply, timeout]);
        if (!isObjectLike(result) || readLive(result, 'cmdName') !== 'autoAdjustTable'
          || readLive(result, 'error') !== 0 || readLive(result, 'success') !== true) throw GROUP_STRICT_ERROR;
        // The reply precedes the editor's final permission/layout refresh.
        // Poll only reads until the full guard and model settle; never resend.
        let fitted = false;
        let clampedWidths: string | undefined;
        let clampedSince = 0;
        const beforeMaxWidth = Math.max(...before.widths);
        await Promise.race([(async () => {
          while (waiting) {
            assertBeforeDeadline();
            if (nativeRuntime.APP !== app || app.data.doc !== doc || api.isConnected() !== true) {
              throw GROUP_STRICT_ERROR;
            }
            if (safe()) {
              const after = snapshot();
              if (after?.format === before.format) {
                if (after.widths.every(w => Math.abs(w - pageWidth) <= 2)) {
                  if (before.outerCells && (!after.outerCells || after.outerCells.length !== before.outerCells.length
                    || after.parentWidths.length !== before.parentWidths.length
                    || after.parentWidths.some((size, i) => size < before.parentWidths[i]!))) throw GROUP_STRICT_ERROR;
                  fitted = true;
                  return;
                }
                // 超宽多列表（如 11 列表）按“适应窗口”缩到最小列宽后仍可能略超版心
                // （2026-12-02 实测表 4 由 10352 缩至 9048 缇，版心 8845 缇）。
                // 回执成功、全文与单元格格式核对完全一致且各行宽稳定收敛在
                // (pageWidth, beforeMaxWidth] 时，不锁页、不中断后续表格，返回 false
                // 交由摘要与复查提示用户手动处理。
                if (after.widths.every(w => w > pageWidth) && Math.max(...after.widths) <= beforeMaxWidth) {
                  const key = after.widths.join(',');
                  const now = Date.now();
                  if (key !== clampedWidths) {
                    clampedWidths = key;
                    clampedSince = now;
                  } else if (now - clampedSince >= 150) {
                    return;
                  }
                } else {
                  clampedWidths = undefined;
                }
              }
            }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
        })(), timeout]);
        return fitted;
      } finally {
        waiting = false;
        if (timer !== undefined) clearTimeout(timer);
        if (callbacks.get('autoAdjustTable') === callback) callbacks.delete('autoAdjustTable');
      }
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      if (issued) throw GROUP_STRICT_ERROR;
      return false;
    }
  };

  let lastNativeFormatIssued = false;
  const completeNativeParagraphFormat = async (
    holder: unknown,
    result: StyleWriteResult,
    blankOnly = false,
    // Right indent in characters (成文日期 4, 署名 centered on the date).
    rightIndentChars?: number,
    // 附件说明的悬挂缩进（字）。按磅写：该部署按字符计的左缩进以样式默认
    // 字号换算，与 16 磅正文不一致（2026-11-03 实测）。
    hanging?: { left: number; first: number },
  ): Promise<StyleWriteResult> => {
    lastNativeFormatIssued = false;
    if (!nativeBuildSupported || !nativeInitialHost) return result;
    let issued = false;
    try {
      // These awaits finish before the synchronous native validation/write block.
      const start = await readNumber(holder, 'Start');
      const end = await readNumber(holder, 'End');
      const text = await readTextStrict(holder);
      if (start === undefined || end === undefined || !Number.isSafeInteger(start)
        || !Number.isSafeInteger(end) || start < 0 || end <= start
        || typeof text !== 'string' || text.length > end - start
        || end - start > 8192 || !text.endsWith('\r') || text.includes('\u0007')) return result;
      // 空段可含隐藏的删除修订文字（2.1.67）：行距命令前后核对原始文字与字符格式不变。
      const marker = blankOnly && markerOnly(text);
      if (blankOnly && !/^[ \t\u3000]*\r$/u.test(text) && !marker) return result;
      // Do not authorize a moved proxy using independently resolved old fields.
      if (await readNumber(holder, 'Start') !== start || await readNumber(holder, 'End') !== end
        || await readTextStrict(holder) !== text) return result;
      const app = nativeInitialHost;
      const doc = nativeInitialDoc;
      if (!doc) return result;
      const editor = app.view.uilManager.editHandler;
      const executor = editor.cmdExecutor;
      const exec = executor.exec;
      const logic = doc.getDataLogic('final');
      const safeContext = (): boolean => {
        if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api
          || app.view.uilManager.editHandler !== editor || editor.cmdExecutor !== executor
          || executor.exec !== exec || editor.paraFormat.docCmdExec !== executor
          || typeof exec !== 'function' || app.isReadOnly() !== false
          || app.restrictEditHandler.isRestrictProtectOn !== false
          || app.data.api.isConnected() !== true || app.data.api.hasBlocking() !== false
          || app.data.selection.selContext.isInHeaderFooter !== false
          || doc.getDataLogic('final') !== logic) return false;
        const info = app.data.selection.selInfo.getSelectionInfo();
        return ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter',
          'isInFootnoteOrEndnote', 'isPapxNonEditable', 'isSelectionRangeNonEditable',
          'isNonEditableInRestrictedMode', 'isIncludeUnEditableControl', 'isOutOfEditableArea',
        ].every((key) => info[key] === false);
      };
      const verifiedParagraphs = (): NativeParagraph[] | undefined => {
        if (!safeContext()) return undefined;
        const body = doc.getBodyRange(start);
        const length = doc.getMainTextLength();
        if (!Number.isSafeInteger(length) || body.begin !== 0 || body.end !== length
          || end > length || logic.specHidden.getText(start, end - start).text !== text) return undefined;
        const controls = doc.contentControls.collect(start, end - start);
        if (!Array.isArray(controls) || controls.length !== 0) return undefined;
        const paragraphs = logic.collectPapxs(start, end - start);
        if (!Array.isArray(paragraphs) || paragraphs.length === 0 || paragraphs.length > 16) return undefined;
        let position = start;
        for (const paragraph of paragraphs) {
          if (paragraph.good !== true || !Number.isSafeInteger(paragraph.pos)
            || !Number.isSafeInteger(paragraph.len) || paragraph.pos !== position
            || paragraph.len <= 0 || paragraph.pos + paragraph.len > end || !paragraph.prop) return undefined;
          const props = paragraph.prop;
          if (marker && paragraphNumbering(props, true) !== false) return undefined;
          // Inspected build: table cell/row paragraphs carry nesting/para_type.
          if ((props.nest_level !== undefined && props.nest_level !== 0)
            || (props.para_type !== undefined && props.para_type !== 0)
            || props.table_row !== undefined) return undefined;
          const part = logic.specHidden.getText(paragraph.pos, paragraph.len).text;
          if (!part.endsWith('\r') || part.slice(0, -1).includes('\r')) return undefined;
          position += paragraph.len;
        }
        return position === end ? paragraphs : undefined;
      };
      const initial = verifiedParagraphs();
      if (!initial || (blankOnly && initial.length !== 1)) return result;
      // A public setter receipt can be an inert proxy property. Once the
      // real model is readable, only its six effective values prove zero.
      result = { ...result, spacing: false };
      // Inspected UI path: Para_LineSpacing=13, exact rule=4, points=28;
      // Para_WidowControl=115, value=false. Both use setPapx, preserving text.
      const dispatch = (param: { pos: number; len: number; opType: number; value: number | boolean;
        rule?: number; unit?: number; rgs: { pos: number; len: number }[] },
      matches: (p: NativeParagraph) => boolean): void => {
        assertBeforeMutation();
        if (!verifiedParagraphs()) throw GROUP_STRICT_ERROR;
        issued = true;
        lastNativeFormatIssued = true;
        const accepted = exec.call(executor, { name: 'formatOp', param });
        const after = verifiedParagraphs();
        if (accepted !== true || param.pos !== start || param.len !== end - start
          || !after || !after.every(matches)) throw GROUP_STRICT_ERROR;
      };
      const fixedLine = ({ prop }: NativeParagraph): boolean => {
        const line = nativeValue(prop, 'line_spacing');
        return readLive(line, 'rule') === 'exact' && readLive(line, 'value') === 560;
      };
      const preservation = (): string | undefined => {
        const prime = readLive(logic.specHidden, 'prime');
        const getText = readLive(prime, 'getText'), collect = readLive(logic, 'collectChpxs');
        if (typeof getText !== 'function' || typeof collect !== 'function') return undefined;
        const raw: unknown = getText.call(prime, start, end - start);
        const chars: unknown = collect.call(logic, start, end - start);
        if (typeof raw !== 'string' || raw.length !== end - start || !Array.isArray(chars)
          || !chars.length || chars.length > 10000) return undefined;
        let position = start;
        for (const c of chars as NativeParagraph[]) {
          if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len)
            || c.len <= 0 || c.pos + c.len > end || !c.prop) return undefined;
          position += c.len;
        }
        if (position !== end) return undefined;
        const snapshot = JSON.stringify([raw, chars], (key, value: unknown) => key === 'mixMarks' ? undefined : value);
        return snapshot.length <= 1_000_000 ? snapshot : undefined;
      };
      // 仅含控制标记的段落也逐条核对原文和字符格式，不对标记套用字体。
      const needsSnapshot = text.length !== end - start || marker;
      if (blankOnly) {
        if (!initial.every(fixedLine)) {
          const before = needsSnapshot ? preservation() : undefined;
          if (needsSnapshot && before === undefined) return result;
          dispatch({ pos: start, len: end - start, opType: 13,
            rule: 4, value: 28, unit: 0, rgs: [{ pos: start, len: end - start }] }, fixedLine);
          if (needsSnapshot && preservation() !== before) throw GROUP_STRICT_ERROR;
        }
        result = { ...result, lineSpacing: { success: true } };
      }
      const widowOff = ({ prop }: NativeParagraph): boolean => nativeValue(prop, 'widow_control') === false;
      const currentWidow = verifiedParagraphs();
      if (!currentWidow) throw GROUP_STRICT_ERROR;
      let widowVerified = currentWidow.every(widowOff);
      if (!currentWidow.every(widowOff)
        && currentWidow.every(p => typeof nativeValue(p.prop, 'widow_control') === 'boolean')) {
        // A paragraph-only operation across hidden revisions is allowed only
        // with an unchanged raw stream and complete character-format snapshot.
        // No snapshot leaves MAIN or survives this command.
        const before = needsSnapshot ? preservation() : undefined;
        if (!needsSnapshot || before !== undefined) {
          dispatch({ pos: start, len: end - start, opType: 115, value: false,
            rgs: [{ pos: start, len: end - start }] }, widowOff);
          if (needsSnapshot && preservation() !== before) throw GROUP_STRICT_ERROR;
          widowVerified = true;
        }
      }
      // Inspected build: Para_RightIndentAbsAndRef=103 with Unit_ref=4 runs
      // the executor's _setIndent, which sets right_indent_chars=100×value and
      // right_indent_abs=0 through setPapx (paragraph properties only).
      const rightTarget = rightIndentChars === undefined || blankOnly ? undefined : Math.round(rightIndentChars * 100);
      const rightSet = ({ prop }: NativeParagraph): boolean =>
        nativeValue(prop, 'right_indent_chars') === rightTarget && nativeValue(prop, 'right_indent_abs') === 0;
      let rightVerified = false;
      if (rightTarget !== undefined && Number.isSafeInteger(rightTarget) && rightTarget >= 0 && rightTarget <= 4000) {
        const current = verifiedParagraphs();
        if (!current) throw GROUP_STRICT_ERROR;
        if (current.every(rightSet)) rightVerified = true;
        else {
          const before = needsSnapshot ? preservation() : undefined;
          if (!needsSnapshot || before !== undefined) {
            dispatch({ pos: start, len: end - start, opType: 103, value: rightTarget / 100, unit: 4,
              rgs: [{ pos: start, len: end - start }] }, rightSet);
            if (needsSnapshot && preservation() !== before) throw GROUP_STRICT_ERROR;
            rightVerified = true;
          }
        }
      }
      // Inspected build: Para_LeftIndentAbsAndRef=101 / Para_FirstLineIndentAbsAndRef=102
      // with unit 0 (points) set *_indent_abs=20×points and *_indent_chars=0 through setPapx.
      const leftTarget = hanging === undefined || blankOnly ? undefined : Math.round(hanging.left * 320);
      const firstTarget = hanging === undefined || blankOnly ? undefined : Math.round(hanging.first * 320);
      const leftSet = ({ prop }: NativeParagraph): boolean =>
        nativeValue(prop, 'left_indent_abs') === leftTarget && nativeValue(prop, 'left_indent_chars') === 0;
      const hangingSet = (p: NativeParagraph): boolean => leftSet(p)
        && nativeValue(p.prop, 'first_line_indent_abs') === firstTarget && nativeValue(p.prop, 'first_line_indent_chars') === 0;
      let hangingVerified = false;
      if (leftTarget !== undefined && firstTarget !== undefined && leftTarget >= 0 && leftTarget <= 6400
        && Math.abs(firstTarget) <= 6400) {
        const current = verifiedParagraphs();
        if (!current) throw GROUP_STRICT_ERROR;
        if (current.every(hangingSet)) hangingVerified = true;
        else {
          const before = needsSnapshot ? preservation() : undefined;
          if (!needsSnapshot || before !== undefined) {
            dispatch({ pos: start, len: end - start, opType: 101, value: leftTarget / 20, unit: 0,
              rgs: [{ pos: start, len: end - start }] }, leftSet);
            dispatch({ pos: start, len: end - start, opType: 102, value: firstTarget / 20, unit: 0,
              rgs: [{ pos: start, len: end - start }] }, hangingSet);
            if (needsSnapshot && preservation() !== before) throw GROUP_STRICT_ERROR;
            hangingVerified = true;
          }
        }
      }
      for (const [opType, side] of [[104, 'before'], [105, 'after']] as const) {
        const current = verifiedParagraphs();
        if (!current) throw GROUP_STRICT_ERROR;
        // Only the actual engine model can justify omitting a spacing command.
        if (current.every(({ prop }) => nativeZeroSide(prop, side))) continue;
        // Same inspected paragraph-only path as widow control. Hidden text
        // requires a complete raw/character snapshot around EACH command.
        const before = needsSnapshot ? preservation() : undefined;
        if (needsSnapshot && before === undefined) return result;
        const param: { pos: number; len: number; opType: number; value: number; unit: number;
          isAuto: boolean; rgs: { pos: number; len: number }[] } = { pos: start, len: end - start, opType, value: 0, unit: 0,
          isAuto: false, rgs: [{ pos: start, len: end - start }] };
        assertBeforeMutation();
        issued = true;
        lastNativeFormatIssued = true;
        // Use the normal executor (permission/composition/transaction checks),
        // never its low-level model setters, UI selection methods or replay flag.
        const accepted = exec.call(executor, { name: 'formatOp', param });
        const after = verifiedParagraphs();
        if (accepted !== true || param.pos !== start || param.len !== end - start || !after
          || !after.every(({ prop }) => nativeZeroSide(prop, side))
          || (needsSnapshot && preservation() !== before)) throw GROUP_STRICT_ERROR;
      }
      // Recheck both sides after the second command, not the retained PF proxy.
      const final = verifiedParagraphs();
      if (!final || (blankOnly && !final.every(fixedLine)) || (widowVerified && !final.every(widowOff))
        || (rightVerified && !final.every(rightSet)) || (hangingVerified && !final.every(hangingSet))
        || !final.every(({ prop }) => ['before', 'after'].every((side) =>
          nativeZeroSide(prop, side)))) throw GROUP_STRICT_ERROR;
      return { ...result, spacing: true };
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      // Before dispatch an unsupported host is optional. Once attempted, even
      // a false/unknown result stops the whole apply; no fallback or replay.
      if (issued) throw GROUP_STRICT_ERROR;
      return result;
    }
  };

  // 标题加粗（用户 2026-11-03 要求）：一二级标题不加粗、三级标题加粗，标题与
  // 正文同段时只改句号之前的标题部分（三级标题句号之后取消加粗）。当前部署的
  // 公开 Font.Bold 读写都不反映原生模型，已核对构建改用编辑器自身的格式命令
  // （formatOp，Font_Bold=0，经 setChpx 同时写 bold/bold_cs，只改字符格式）。
  // 按原生坐标中连续的可见文字逐段写，隐藏的删除修订字符不动（2.1.67 起，
  // 此前含隐藏字符的跨度整体跳过）；已符合不写。
  // 写前核对宿主与段落原文，写后重读：原文、段落边界不变且目标字符全部达到
  // 目标值，否则 apply-failed 锁定，不重放。返回 'skipped' 表示有部分未处理。
  // Visible characters of one native paragraph [start, end) with their native
  // positions and bold values; hidden revision characters (deleted text in the
  // final view) are skipped. Undefined unless the host projection equals
  // `text`, the range is exactly one paragraph and every run maps one to one.
  const nativeVisibleChars = (
    start: number,
    end: number,
    text: string,
  ): { char: string; at: number; bold: unknown; spacing: unknown; scale: unknown; color: unknown }[] | undefined => {
    if (!nativeBuildSupported || !nativeInitialDoc) return undefined;
    try {
      const doc = nativeInitialDoc;
      if (!inNativeMainBody(start, end)) return undefined;
      const logic = doc.getDataLogic('final');
      if (logic.specHidden.getText(start, end - start).text !== text) return undefined;
      const ps = logic.collectPapxs(start, end - start);
      if (ps.length !== 1 || ps[0]!.good !== true || ps[0]!.pos !== start || ps[0]!.len !== end - start) return undefined;
      if ((nativeValue(ps[0]!.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(ps[0]!.prop, 'para_type') ?? 0) !== 0
        || ps[0]!.prop.table_row !== undefined) return undefined;
      const collect = readLive(logic, 'collectChpxs');
      const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
      const isHidden = readLive(utils, 'isRevisionHiddenChp');
      if (typeof collect !== 'function' || typeof isHidden !== 'function') return undefined;
      const runs = collect.call(logic, start, end - start) as NativeParagraph[];
      if (!Array.isArray(runs) || runs.length === 0 || runs.length > 10000) return undefined;
      const out: { char: string; at: number; bold: unknown; spacing: unknown; scale: unknown; color: unknown }[] = [];
      for (const run of runs) {
        if (run.good !== true || !Number.isSafeInteger(run.pos) || !Number.isSafeInteger(run.len)) return undefined;
        if (isHidden.call(utils, run.prop)) continue;
        const from = Math.max(start, run.pos), to = Math.min(end, run.pos + run.len);
        const part = logic.specHidden.getText(from, to - from).text;
        if (part.length !== to - from) return undefined;
        const bold = nativeValue(run.prop, 'bold'), spacing = nativeValue(run.prop, 'spacing');
        const scale = nativeValue(run.prop, 'character_scale'), color = nativeValue(run.prop, 'font_color');
        for (let k = 0; k < part.length; k += 1) out.push({ char: part[k]!, at: from + k, bold, spacing, scale, color });
      }
      return out.map(c => c.char).join('') === text ? out : undefined;
    } catch { return undefined; }
  };
  const nativeCharModelLagPossible = (start: number, end: number, text: string): boolean => {
    if (!nativeBuildSupported || !nativeInitialDoc || editorDocumentReplaced()) return false;
    try {
      const doc = nativeInitialDoc;
      const logic = doc.getDataLogic('final');
      const collect = readLive(logic, 'collectChpxs');
      const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
      const isHidden = readLive(utils, 'isRevisionHiddenChp');
      if (typeof collect !== 'function' || typeof isHidden !== 'function') return false;
      if (inNativeMainBody(start, end) && logic.specHidden.getText(start, end - start).text === text) {
        const ps = logic.collectPapxs(start, end - start);
        if (ps.length === 1 && ps[0]!.good === true && ps[0]!.pos === start && ps[0]!.len === end - start
          && ((nativeValue(ps[0]!.prop, 'nest_level') ?? 0) !== 0
            || (nativeValue(ps[0]!.prop, 'para_type') ?? 0) !== 0
            || ps[0]!.prop.table_row !== undefined)) return false;
      }
      return true;
    } catch { return false; }
  };
  // Retry native character projection briefly after a recent text write so
  // native lag does not silently skip heading bold / color / spacing resets (A-12).
  const nativeVisibleCharsSettled = async (
    start: number,
    end: number,
    text: string,
  ): Promise<{ char: string; at: number; bold: unknown; spacing: unknown; scale: unknown; color: unknown }[] | undefined> => {
    let chars = nativeVisibleChars(start, end, text);
    for (let waited = 0; chars === undefined && waited < 1000 && lastTextChangeAt > 0
      && Date.now() - lastTextChangeAt < 2000 && nativeCharModelLagPossible(start, end, text); waited += 100) {
      assertBeforeDeadline();
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      chars = nativeVisibleChars(start, end, text);
    }
    return chars;
  };
  // Index runs [from, to) whose native positions are consecutive.
  const contiguousRuns = (positions: readonly number[]): { from: number; to: number }[] => {
    const runs: { from: number; to: number }[] = [];
    for (let i = 0; i < positions.length;) {
      let j = i + 1;
      while (j < positions.length && positions[j] === positions[j - 1]! + 1) j += 1;
      runs.push({ from: i, to: j });
      i = j;
    }
    return runs;
  };

  const nativeHeadingBold = async (holder: unknown, kind: ParagraphKind): Promise<'done' | 'skipped' | 'none'> => {
    if (kind !== 'h1' && kind !== 'h2' && kind !== 'h3') return 'none';
    if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return 'none';
    const start = await readNumber(holder, 'Start');
    const end = await readNumber(holder, 'End');
    const text = await readTextStrict(holder);
    if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < 0 || end <= start || end - start > 8192 || typeof text !== 'string' || !text.endsWith('\r')
      || text.includes('\u0007')) return 'skipped';
    let issued = false;
    try {
      const app = nativeInitialHost, doc = nativeInitialDoc;
      const editor = app.view.uilManager.editHandler, executor = editor.cmdExecutor, exec = executor.exec;
      const logic = doc.getDataLogic('final');
      const editable = (): boolean =>
        nativeEditableContext()
        && app.view.uilManager.editHandler === editor
        && editor.cmdExecutor === executor
        && executor.exec === exec
        && typeof exec === 'function'
        && doc.getDataLogic('final') === logic
        && inNativeMainBody(start, end)
        && hasNoNativeControls(start, end - start);
      const raw = (): string => (readLive(logic.specHidden, 'prime') as { getText: (p: number, l: number) => string }).getText(start, end - start);
      // Visible characters of the paragraph with their native positions and bold values.
      const visibleChars = (): { char: string; at: number; bold: unknown }[] | undefined =>
        editable() ? nativeVisibleChars(start, end, text) : undefined;
      const initial = editable() ? await nativeVisibleCharsSettled(start, end, text) : undefined;
      if (initial === undefined) return 'skipped';
      const body = initial.filter(c => c.char !== '\r');
      const splitAt = headingSplitAt(kind, text);
      const spans = [
        { from: 0, to: splitAt ?? body.length, value: kind === 'h3' },
        ...(splitAt !== undefined && kind === 'h3' ? [{ from: splitAt, to: body.length, value: false }] : []),
      ];
      let skipped = false;
      const rawBefore = raw();
      for (const span of spans) {
        const chars = (visibleChars() ?? []).filter(c => c.char !== '\r').slice(span.from, span.to);
        if (chars.length !== span.to - span.from) { skipped = true; continue; }
        // One command per run of consecutive visible characters: hidden deleted
        // characters between them (tracked final view) are left alone.
        for (const run of contiguousRuns(chars.map(c => c.at))) {
          const part = chars.slice(run.from, run.to);
          if (part.every(c => c.bold === span.value)) continue;
          const first = part[0]!.at;
          assertBeforeMutation();
          issued = true;
          const accepted = exec.call(executor, { name: 'formatOp',
            param: { pos: first, len: part.length, opType: 0, value: span.value, rgs: [{ pos: first, len: part.length }] } });
          const after = visibleChars();
          if (accepted !== true || after === undefined || raw() !== rawBefore
            || !after.filter(c => c.char !== '\r').slice(span.from + run.from, span.from + run.to)
              .every(c => c.at >= first && c.at < first + part.length && c.bold === span.value)) throw GROUP_STRICT_ERROR;
        }
      }
      return skipped ? 'skipped' : 'done';
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      if (issued) throw GROUP_STRICT_ERROR;
      return 'skipped';
    }
  };

  // 字距与缩放（用户 2026-11-06 决定）：本部署公开 Font.Spacing/Font.Scaling 赋值无效（S6 实测：
  // 原生字距 20、缩放 90 不变，公开读回为空）。已核对构建改用编辑器的字距、缩放命令（formatOp
  // 56/55，与界面同一路径；56 的值以磅计），与 2.1.67 加粗通道同一做法：只写可见字符，隐藏的删除
  // 文字与段落标记不动；每条命令后核对原生字距 0、缩放 100 与原始文字不变，不符即锁定；派发前
  // 条件不满足计入未完成并提示手动设置。读不到原生字符时不判断，交给套用后的复查。
  // 字体颜色（用户 2026-12-10 要求统一为黑色）走同一通道：编辑器颜色命令 formatOp 9（Font_Color，
  // 值为 0xRRGGBB 整数，执行器经 setChpx 写 font_color="#rrggbb"，与界面取色同一路径），逐段只写
  // 不是黑色的连续可见文字；“自动”（原生 null）按黑色处理不写；读不懂的取值不判断。
  // 不做全文一次设置：那样会覆盖隐藏的删除修订、绕开逐段核对，修订模式下全文都会记成格式修订。
  type CharacterTarget =
    | { opType: 56; key: 'spacing'; value: 0 }
    | { opType: 55; key: 'scale'; value: 100 }
    | { opType: 9; key: 'color'; value: 0 };
  const METRIC_TARGETS: readonly CharacterTarget[] = [{ opType: 56, key: 'spacing', value: 0 }, { opType: 55, key: 'scale', value: 100 }];
  const COLOR_TARGETS: readonly CharacterTarget[] = [{ opType: 9, key: 'color', value: 0 }];
  // '#rrggbb' in lower case, 'auto' for the automatic colour, undefined when unreadable.
  const colorOf = (value: unknown): string | undefined => {
    if (value === null || value === undefined) return value === null ? 'auto' : undefined;
    if (typeof value !== 'string') return undefined;
    const lower = value.toLowerCase();
    if (lower === '#ffffffffff000000') return 'auto';
    return /^#[0-9a-f]{6}$/u.test(lower) ? lower : undefined;
  };
  const nativeCharacterReset = async (
    holder: unknown,
    targets: readonly CharacterTarget[] = METRIC_TARGETS,
  ): Promise<'done' | 'skipped' | 'none'> => {
    if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return 'none';
    const start = await readNumber(holder, 'Start');
    const end = await readNumber(holder, 'End');
    const text = await readTextStrict(holder);
    if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < 0 || end <= start || end - start > 8192 || typeof text !== 'string' || !text.endsWith('\r')
      || text.includes('\u0007')) return 'none';
    const initial = await nativeVisibleCharsSettled(start, end, text);
    if (initial === undefined) {
      return lastTextChangeAt > 0 && Date.now() - lastTextChangeAt < 2000 && nativeCharModelLagPossible(start, end, text)
        ? 'skipped' : 'none';
    }
    // A value that cannot be read is not judged (no command for it).
    const off = (c: { spacing: unknown; scale: unknown; color: unknown }, t: CharacterTarget): boolean => {
      if (t.key === 'color') {
        const color = colorOf(c.color);
        return color !== undefined && color !== 'auto' && color !== '#000000';
      }
      return c[t.key] !== undefined && c[t.key] !== null && c[t.key] !== t.value;
    };
    const reached = (c: { spacing: unknown; scale: unknown; color: unknown }, t: CharacterTarget): boolean =>
      t.key === 'color' ? colorOf(c.color) === '#000000' : c[t.key] === t.value;
    if (!initial.some(c => c.char !== '\r' && targets.some(t => off(c, t)))) return 'none';
    let issued = false;
    try {
      const app = nativeInitialHost, doc = nativeInitialDoc;
      const editor = app.view.uilManager.editHandler, executor = editor.cmdExecutor, exec = executor.exec;
      const logic = doc.getDataLogic('final');
      const editable = (): boolean =>
        nativeEditableContext()
        && app.view.uilManager.editHandler === editor
        && editor.cmdExecutor === executor
        && executor.exec === exec
        && typeof exec === 'function'
        && doc.getDataLogic('final') === logic
        && inNativeMainBody(start, end)
        && hasNoNativeControls(start, end - start);
      const raw = (): string => (readLive(logic.specHidden, 'prime') as { getText: (p: number, l: number) => string }).getText(start, end - start);
      const visibleBody = (): { char: string; at: number; spacing: unknown; scale: unknown; color: unknown }[] | undefined =>
        editable() ? nativeVisibleChars(start, end, text)?.filter(c => c.char !== '\r') : undefined;
      const body = visibleBody();
      if (body === undefined) return 'skipped';
      const rawBefore = raw();
      for (const target of targets) {
        const chars = visibleBody();
        if (chars === undefined || chars.length !== body.length) return 'skipped';
        // One command per run of consecutive visible characters that actually need a change.
        const offChars = chars.filter(c => off(c, target));
        for (const run of contiguousRuns(offChars.map(c => c.at))) {
          const part = offChars.slice(run.from, run.to);
          const first = part[0]!.at;
          assertBeforeMutation();
          issued = true;
          const accepted = exec.call(executor, { name: 'formatOp',
            param: { pos: first, len: part.length, opType: target.opType, value: target.value,
              ...(target.key === 'color' ? { isAuto: false } : {}), rgs: [{ pos: first, len: part.length }] } });
          const after = visibleBody();
          const changed = after?.filter(c => c.at >= first && c.at < first + part.length);
          if (accepted !== true || after === undefined || raw() !== rawBefore || after.length !== body.length
            || changed?.length !== part.length || !changed.every(c => reached(c, target))) {
            throw GROUP_STRICT_ERROR;
          }
        }
      }
      return 'done';
    } catch (error) {
      if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
      if (issued) throw GROUP_STRICT_ERROR;
      return 'skipped';
    }
  };

  const writeStyle = async (
    holder: unknown,
    kind: ParagraphKind,
    // 仅组写启用：严格跟踪白名单全部要写字段（含段前/段后命令与属性、
    // Auto/LineUnit/Spacing/WidowControl），任一字段在全部层都写入失败即
    // 抛出唯一严格失败标记。单段 best-effort 不启用，语义不变。严格跟踪
    // 只证明写入调用被桥接受（未抛错/返回成功），不等于已验证落盘。
    strict = false,
    fields: 'all' | 'common' | 'specific' = 'all',
    // 标题与正文同段：字体名与加粗不写整段，改由 writeHeadingSpans 分段写。
    faceless = false,
    // 附件说明的悬挂缩进（字）：先清字符单位，再按磅写左缩进与首行缩进。
    hanging?: { left: number; first: number },
  ): Promise<StyleWriteResult> => {
    perf.stylePasses = bumpCount(perf.stylePasses);
    const style = styleFor(kind);
    const matches = await nativeMatchesFor(holder, kind);
    const omit = (key: string): boolean => {
      if (!matches(key)) return false;
      perf.skippedWrites = bumpCount(perf.skippedWrites);
      return true;
    };
    const result = emptyStyleWriteResult();
    const strictFieldOk = new Map<string, boolean>();
    const strictRecord = (field: string, ok: boolean): void => {
      if (!strict) return;
      strictFieldOk.set(field, (strictFieldOk.get(field) ?? false) || ok);
    };
    const strictFinish = (): void => {
      if (!strict) return;
      for (const ok of strictFieldOk.values()) {
        if (!ok) throw GROUP_STRICT_ERROR;
      }
    };
    const fonts = await directOrResolved(holder, 'Font');
    for (const { value: font } of fonts) {
      const assignments = [
        ...(fields === 'common' ? [] : [
          faceless || omit('font') || assign(font, 'Name', style.font),
          faceless || omit('font') || assign(font, 'NameFarEast', style.font),
          omit('size') || assign(font, 'Size', style.size),
        ]),
        ...(fields === 'specific' ? [] : [
          omit('char-spacing') || assign(font, 'Spacing', 0),
          omit('scaling') || assign(font, 'Scaling', 100),
        ]),
      ];
      // 加粗只尽力写，不计入字体结果与组写严格跟踪；未落盘由套用后复查标出。
      if (fields !== 'common' && !faceless && style.bold !== undefined) assign(font, 'Bold', style.bold);
      // 未核对构建无原生颜色通道，尽力经公开 Font.Color 写黑色（不计入字体结果与组写严格跟踪）；
      // 已核对构建由 nativeCharacterReset(COLOR_TARGETS) 逐段只写非黑可见字符，不动隐藏修订与已是黑色的文字。
      if (!nativeBuildSupported && fields !== 'specific') assign(font, 'Color', '#000000');
      const fontLayerOk = assignments.every(Boolean);
      if (fontLayerOk) result.font = true;
      strictRecord('font', fontLayerOk);
    }

    const paragraphFormats = await resolveParagraphFormatLayers(holder);
    result.paragraphFormat = paragraphFormats.length > 0;

    // Apply every non-alignment property first. Some WebOffice paragraph
    // setters normalize the format and can otherwise overwrite Alignment.
    let spacingBeforeAccepted = false;
    let spacingAfterAccepted = false;
    //
    // 缩进写在基线位置：正文 2 字与标题/主送/成文日期的 0 都在首个成功层
    // 写一次（目标为 0 时同层补写 FirstLineIndent=0；该补写不依赖字符缩进
    // 赋值成功——字符缩进 setter 抛错时磅缩进仍归零；字符缩进首层成功后
    // 其他层不再重复）。真机禁止先写 0 再写 2，也禁止 live/snapshot 两层
    // 各写一遍缩进（可见顶格↔缩进弹跳）。主送不再例外。
    let indentWritten = false;
    for (const { value: paragraphFormat } of paragraphFormats) {
      if (fields !== 'common' && !indentWritten && hanging !== undefined) {
        const indentOk = [
          assign(paragraphFormat, 'CharacterUnitLeftIndent', 0),
          assign(paragraphFormat, 'CharacterUnitFirstLineIndent', 0),
          assign(paragraphFormat, 'LeftIndent', hanging.left * 16),
          assign(paragraphFormat, 'FirstLineIndent', hanging.first * 16),
        ].every(Boolean);
        if (indentOk) {
          indentWritten = true;
          result.firstLineIndent = true;
        }
      } else if (fields !== 'common' && !indentWritten) {
        const indentOk = omit('indent') || assign(
          paragraphFormat,
          'CharacterUnitFirstLineIndent',
          style.firstLineIndent,
        );
        if (indentOk) {
          indentWritten = true;
          result.firstLineIndent = true;
        }
        strictRecord('firstLineIndent', indentOk);
        if (style.firstLineIndent === 0) {
          strictRecord(
            'firstLineIndentZeroPoints',
            omit('indent') || assign(paragraphFormat, 'FirstLineIndent', 0),
          );
        }
      }

      if (fields === 'specific') continue;
      const lineSpacingMethod = readLive(
        paragraphFormat,
        'SetFixedLineSpacing',
      );
      if (omit('line')) { result.lineSpacing = { success: true }; }
      else if (typeof lineSpacingMethod === 'function') {
        // Dictionary: SetFixedLineSpacing(Value, Unit) — both required, canonical
        // form is positional (18, 0) with Unit 0 = points. Try positional first;
        // the object fallback must use the documented Unit key (never Rule).
        const variant = await callFirstSuccessful(
          paragraphFormat,
          'SetFixedLineSpacing',
          [
            { key: 'spacingPositional', args: [28, 0] },
            { key: 'spacingObj', args: [{ Value: 28, Unit: 0 }] },
          ],
        );
        if (variant !== undefined) {
          result.lineSpacing = { success: true, variant };
        }
        strictRecord('lineSpacing', variant !== undefined);
      } else {
        const lineSpacingOk = assign(paragraphFormat, 'LineSpacing', 28);
        if (lineSpacingOk) {
          result.lineSpacing = { success: true };
        }
        strictRecord('lineSpacing', lineSpacingOk);
      }

      // 段前段后写 0 磅：先关自动段距，再清行/网格单位，最后落磅值。
      // 磅值走 zeroCommandSpacing（命令方法优先，属性赋值兑底）；段前与
      // 段后在任一层被接受即计入 result.spacing（仅记账，不是落盘验证）。
      for (const field of ['SpaceBeforeAuto', 'SpaceAfterAuto', 'LineUnitBefore', 'LineUnitAfter']) {
        if (!omit(field.includes('Before') ? 'before' : 'after') && hasSpacingMember(paragraphFormat, field)) {
          strictRecord(field, assignSpacing(paragraphFormat, field));
        }
      }
      const spaceBeforeOk = omit('before') || await zeroCommandSpacing(
        paragraphFormat,
        'SetSpaceBefore',
        'SpaceBefore',
      );
      const spaceAfterOk = omit('after') || await zeroCommandSpacing(
        paragraphFormat,
        'SetSpaceAfter',
        'SpaceAfter',
      );
      spacingBeforeAccepted = spacingBeforeAccepted || spaceBeforeOk;
      spacingAfterAccepted = spacingAfterAccepted || spaceAfterOk;
      // A missing optional spacing API leaves the spacing receipt incomplete;
      // an exposed API that rejects still fails the entire group without replay.
      if (hasSpacingMember(paragraphFormat, 'SpaceBefore') || hasSpacingMember(paragraphFormat, 'SetSpaceBefore')) {
        strictRecord('spaceBefore', spaceBeforeOk);
      }
      if (hasSpacingMember(paragraphFormat, 'SpaceAfter') || hasSpacingMember(paragraphFormat, 'SetSpaceAfter')) {
        strictRecord('spaceAfter', spaceAfterOk);
      }
      if (hasSpacingMember(paragraphFormat, 'Spacing')) {
        strictRecord('spacing', assignSpacing(paragraphFormat, 'Spacing'));
      }
      // An absent property on the public facade accepts an expando assignment
      // without an editor command. Never count or create that fake capability.
      if (!omit('widow') && hasSpacingMember(paragraphFormat, 'WidowControl')) {
        strictRecord('widowControl', assign(paragraphFormat, 'WidowControl', false));
      }
    }
    result.spacing = spacingBeforeAccepted && spacingAfterAccepted;
    const probeLayer = paragraphFormats[paragraphFormats.length - 1];
    if (probeLayer !== undefined) lastSpacingProbe = probeLayer.value;

    if (fields === 'common') {
      strictFinish();
      return result;
    }

    // Alignment is the final write. SetAlignment uses WdAlignmentMode
    // (wdAdjustify=4 for justify). The Alignment property uses 0/1/2/3.
    // Never call both on the same layer.
    if (omit('alignment')) {
      result.alignment = { success: true }; strictFinish(); return result;
    }
    const setAlignmentValue = await resolveSetAlignmentValue(style.alignment);
    const propertyAlignment = PROPERTY_ALIGNMENT[style.alignment];
    let alignmentLive = false;
    let alignmentSnapshot = false;
    for (const { value: paragraphFormat, layer } of paragraphFormats) {
      const usedMethod = await callFixed(paragraphFormat, 'SetAlignment', [
        setAlignmentValue,
      ]);
      const usedProperty =
        usedMethod || assign(paragraphFormat, 'Alignment', propertyAlignment);
      if (usedMethod || usedProperty) {
        if (layer === 'live') alignmentLive = true;
        else alignmentSnapshot = true;
      }
      strictRecord('alignment', usedMethod || usedProperty);
    }
    if (alignmentLive || alignmentSnapshot) {
      result.alignment = {
        success: true,
        variant:
          alignmentLive && alignmentSnapshot
            ? 'propBoth'
            : alignmentLive
              ? 'propLive'
              : 'propSnap',
      };
    }
    strictFinish();
    return result;
  };

  const makeCounts = (): OneShotLayoutApplyCounts => ({
    total: 0,
    pageMargins: {
      success: 0,
      mismatch: 0,
      skipped: 0,
    },
    title: { detected: 0 },
    recipient: { detected: 0 },
    tables: { detected: 0, autofit: 0 },
    leadingSpaces: {
      matched: 0,
      success: 0,
      failed: 0,
    },
    alignment: {
      success: 0,
      propLive: 0,
      propSnap: 0,
      propBoth: 0,
      selProp: 0,
    },
    lineSpacing: {
      success: 0,
      spacingObj: 0,
      spacingRule: 0,
      spacingPositional: 0,
    },
    spacing: {
      success: 0,
      readBackZero: 0,
      readBackNonZero: 0,
      readBackUnavailable: 0,
    },
    styleSpacing: { attempted: 0, resolved: 0, accepted: 0 },
    firstLineIndent: { success: 0 },
    font: { success: 0 },
  });

  const recordCounts = (
    counts: OneShotLayoutApplyCounts,
    result: StyleWriteResult,
  ): void => {
    if (result.font) counts.font.success += 1;
    if (result.firstLineIndent) counts.firstLineIndent.success += 1;
    if (result.alignment.success) counts.alignment.success += 1;
    if (result.alignment.variant !== undefined) {
      counts.alignment[result.alignment.variant] += 1;
    }
    if (result.lineSpacing.success) counts.lineSpacing.success += 1;
    if (result.lineSpacing.variant !== undefined) {
      counts.lineSpacing[result.lineSpacing.variant] += 1;
    }
    if (result.spacing) counts.spacing.success += 1;
  };

  const variantSummary = (
    variants: readonly [string, number][],
  ): string => {
    const present = variants
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name}:${count}`);
    return present.length > 0 ? present.join(',') : 'none';
  };

  const summarizeCounts = (counts: OneShotLayoutApplyCounts): string => {
    return [
      // 失败、跳过、重载与未确认告警统一排在最前，防止 120 字截断吞掉告警（B-15）。
      ...(editorReloaded ? [reloadedAtParagraph > 0 ? `编辑器重载:第${String(reloadedAtParagraph)}段` : '编辑器重载:收尾'] : []),
      ...(objectParagraphs > 0 ? [`图文跳过:${objectParagraphs}段`] : []),
      ...(unreadParagraphs > 0 ? [`段落读取:未完成${String(unreadParagraphs)}段`] : []),
      ...(headingSpansSkipped > 0 ? [`标题分段:未完成${String(headingSpansSkipped)}段`] : []),
      ...(headingBoldSkipped > 0 ? [`标题加粗:未完成${String(headingBoldSkipped)}段`] : []),
      ...(characterResetSkipped > 0 ? [`字距缩放:未完成${String(characterResetSkipped)}段`] : []),
      ...(colorResetSkipped > 0 ? [`字体颜色:未完成${String(colorResetSkipped)}段`] : []),
      ...(attachmentLead === 'skipped' ? ['附件说明:未合并'] : []),
      ...(attachmentAlignSkipped > 0 ? [`附件对齐:未完成${String(attachmentAlignSkipped)}行`] : []),
      ...(attachmentBlanksRemoved === 0 && attachmentBlanksSkipped ? ['附件空行:未删除'] : []),
      ...(widthPlanned > 0 && widthFixed < widthPlanned
        ? [`全角半角:已改${String(widthFixed)}处/未改${String(widthPlanned - widthFixed)}处`] : []),
      ...(titleBlanksRemoved === 0 && titleBlanksSkipped ? ['标题空行:未删除'] : []),
      ...(titleGapSkipped ? ['抬头空行:未调整'] : []),
      ...(signatureSpacing === 'skipped' ? ['落款空行:未调整'] : []),
      ...(signatureWhitespace === 'skipped' ? ['落款空格:未删除'] : []),
      ...(numberingCounts.skipped > 0
        ? [`自动编号:识别${String(numberingCounts.recognized)}段/未能确认${String(numberingCounts.skipped)}段（未确认段跳过）`] : []),
      ...(numberingSkippedAt.length > 0 ? [`编号未确认:第${numberingSkippedAt.join('、')}段`] : []),
      // 成功提示紧随其后。
      ...(attachmentBlanksRemoved > 0 ? [`附件空行:已删${String(attachmentBlanksRemoved)}`] : []),
      ...(widthPlanned > 0 && widthFixed === widthPlanned ? [`全角半角:已改${String(widthFixed)}处`] : []),
      ...(titleBlanksRemoved > 0 ? [`标题空行:已删除${String(titleBlanksRemoved)}行`] : []),
      ...(signatureSpacing === 'adjusted' || signatureSpacing === 'compliant'
        ? [`落款空行:${signatureSpacing === 'adjusted' ? '已调整' : '已符合'}`] : []),
      ...(closingRemoved > 0 ? [`结束语空行:已删除${String(closingRemoved)}行`] : []),
      ...(signatureWhitespace === 'trimmed' ? ['落款空格:已删除'] : []),
      ...(numberingCounts.recognized > 0 && numberingCounts.skipped === 0
        ? [`自动编号:识别${String(numberingCounts.recognized)}段/未能确认0段（未确认段跳过）`] : []),
      `页边:${counts.pageMargins.success}/4${
        counts.pageMargins.mismatch > 0
          ? `（偏差:${counts.pageMargins.mismatch}）`
          : counts.pageMargins.skipped > 0
            ? `（未检查:${counts.pageMargins.skipped}）`
            : ''
      }`,
      `标题:${counts.title.detected}`,
      `主送:${counts.recipient.detected}`,
      `表格:${counts.tables.autofit}/${counts.tables.detected}`,
      `空格:${counts.leadingSpaces.success}/${counts.leadingSpaces.matched}`,
      `对齐:${counts.alignment.success}/${counts.total}（${variantSummary([
        ['live', counts.alignment.propLive],
        ['snap', counts.alignment.propSnap],
        ['both', counts.alignment.propBoth],
        ['sel', counts.alignment.selProp],
      ])}）`,
      `行距:${counts.lineSpacing.success}/${counts.total}（${variantSummary([
        ['obj', counts.lineSpacing.spacingObj],
        ['rule', counts.lineSpacing.spacingRule],
        ['pos', counts.lineSpacing.spacingPositional],
      ])}）`,
      `段距回执:${counts.spacing.success}/${counts.total}（对象0:${counts.spacing.readBackZero}/非0:${counts.spacing.readBackNonZero}/不可读:${counts.spacing.readBackUnavailable}）`,
      `缩进:${counts.firstLineIndent.success}/${counts.total}`,
      `字体:${counts.font.success}/${counts.total}`,
    ]
      .join('，')
      .slice(0, 120);
  };

  const getParagraphSource = async (
    activeDocumentRef: unknown,
    activeDocument: unknown,
  ): Promise<unknown> => {
    const isParagraphCollection = (value: unknown): boolean =>
      isObjectLike(value) &&
      (typeof readLive(value, 'Item') === 'function' ||
        readLive(value, 'Count') !== undefined);
    const resolveParagraphCollection = async (value: unknown): Promise<unknown> => {
      if (isParagraphCollection(value)) return value;
      try {
        const resolved = await maybeAwait(value);
        return isParagraphCollection(resolved) ? resolved : null;
      } catch {
        return null;
      }
    };
    const documentHolders: unknown[] = [];
    if (isObjectLike(activeDocumentRef)) documentHolders.push(activeDocumentRef);
    if (isObjectLike(activeDocument) && !documentHolders.includes(activeDocument)) {
      documentHolders.push(activeDocument);
    }
    for (const documentHolder of documentHolders) {
      const contentRef = readLive(documentHolder, 'Content');
      const contentHolders: unknown[] = [];
      if (isObjectLike(contentRef)) contentHolders.push(contentRef);
      try {
        const content = await maybeAwait(contentRef);
        if (isObjectLike(content) && !contentHolders.includes(content)) {
          contentHolders.push(content);
        }
      } catch {
        // Try the direct Content holder and the document collection below.
      }
      for (const contentHolder of contentHolders) {
        const paragraphs = await resolveParagraphCollection(
          readLive(contentHolder, 'Paragraphs'),
        );
        if (paragraphs !== null) return paragraphs;
      }
      const paragraphs = await resolveParagraphCollection(
        readLive(documentHolder, 'Paragraphs'),
      );
      if (paragraphs !== null) return paragraphs;
    }
    return null;
  };

  try {
    const applicationRef = readLive(api, 'Application');
    const application = await maybeAwait(applicationRef);
    if (!isObjectLike(application)) {
      return { ok: false, errorCode: 'no-wps-api' };
    }
    let activeDocumentRef = readLive(applicationRef, 'ActiveDocument');
    if (!isObjectLike(activeDocumentRef) && applicationRef !== application) {
      activeDocumentRef = readLive(application, 'ActiveDocument');
    }
    const activeDocument = await maybeAwait(activeDocumentRef);
    if (!isObjectLike(activeDocument)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    // Only this point precedes all writes, including the page margins.
    const appFlags = (globalThis as { APP?: { isReadOnly?: () => boolean } }).APP;
    if (typeof appFlags?.isReadOnly === 'function' && nativeBuildMatches()) {
      becameReadOnly = () => appFlags.isReadOnly?.() === true;
    }
    if (await maybeAwait(readLive(activeDocument, 'ReadOnly')) === true || becameReadOnly?.()) {
      return { ok: false, errorCode: 'read-only' };
    }
    currentActiveDocument = activeDocument;
    const applicationCandidates: readonly unknown[] =
      applicationRef === application
        ? [applicationRef]
        : [applicationRef, application];
    const counts = makeCounts();
    counts.pageMargins = await applyPageMargins(
      activeDocumentRef,
      activeDocument,
      applicationCandidates,
    );

    // M9 第一轮性能优化：纯格式段落按 STYLE_SYNC_EVERY 批次同步引擎栈。
    // 任何 Text 写（含隐藏空格）、异常、跳过边界和遍历结束都必须先排空未
    // 同步批次；段内原有 guard/settle/relocate 顺序保持不变。
    const STYLE_SYNC_EVERY = 3;
    let targetedSinceSync = 0;
    // 排空当前未同步批次；批次为空时是 no-op（不重复等待）。等待失败不
    // 重试、不重放，也不扩大后续批量。主送不设独立强制同步：主送段在
    // finally 中计入批次后立即排空清零（见遍历循环），已同步的主送不会
    // 被带入后续正文批次。
    // 段距读回探针：记录最近一次段距写入所在的 PF 层，在引擎结算屏障之后
    // 读取保留的 PF 对象，仅作对象读数。它可能是本地快照/缓存，不能证明
    // 引擎生效，更不能区分保存丢失；真实结果须保存、刷新、读取 DOCX。
    const consumeSpacingProbe = async (): Promise<void> => {
      const holder = lastSpacingProbe;
      lastSpacingProbe = undefined;
      if (holder === undefined) return;
      let before: number | undefined;
      let after: number | undefined;
      try {
        before = await readNumber(holder, 'SpaceBefore');
        after = await readNumber(holder, 'SpaceAfter');
      } catch {
        counts.spacing.readBackUnavailable += 1;
        return;
      }
      if (before === undefined || after === undefined) {
        counts.spacing.readBackUnavailable += 1;
        return;
      }
      if (before === 0 && after === 0) counts.spacing.readBackZero += 1;
      else counts.spacing.readBackNonZero += 1;
    };
    const flushFormatBatch = async (): Promise<void> => {
      if (targetedSinceSync === 0) {
        // 批次已结算（如组写后立即同步）：残留探针在此消费，读取仍发生在
        // 该次写入的结算之后。
        await consumeSpacingProbe();
        return;
      }
      await waitForEngineSettle(applicationCandidates);
      targetedSinceSync = 0;
      await consumeSpacingProbe();
    };
    // 待合并正文队列（有界）：最多 16 段、原文总计 8192 个 UTF-16 单位。
    // 入队不计数；只有实际写单段/组完成后才准确记账，避免每 3 段就 flush。
    interface PendingFormatMember {
      kind: ParagraphKind;
      numbering: NumberingRead;
      index: number;
      rawText: string;
      start: number;
      end: number;
    }
    const GROUP_MEMBER_CAP = 16;
    const GROUP_CHARS_CAP = 8192;
    let pendingFormatRun: PendingFormatMember[] = [];
    let pendingFormatChars = 0;
    // 真正的 flushPendingFormatRun 依赖 itemFn/buildDocumentRange，在遍历前
    // 赋值；此前 pending 恒为空，占位实现保持 no-op，保证任何更早的 Text
    // 写屏障都不会遗留或误触队列。
    let flushPendingFormatRun: () => Promise<void> = async (): Promise<void> => {};
    // Text 写前屏障：先处理待合并正文（组写或逐段兼容回退，只写格式，
    // 绝不再次触发 Text 写），再排空未同步的纯格式批次。closePending
    // 抛出组写严格失败标记时原样向上传播，由遍历按 apply-failed 关闭。
    const flushBeforeTextWrite = async (): Promise<void> => {
      await flushPendingFormatRun();
      await flushFormatBatch();
    };

    // 文档级 Range 延迟构造：候选按 live 引用 → resolved 文档遍历，只有在
    // 真正构造出有效 Range 之后才缓存该 owner；某次构造抛错或返回非对象时
    // 继续尝试其余候选，绝不只凭 typeof Range 缓存（M8 §4：live 不可用时
    // 备用通道仍可走 resolved 文档）。
    let cachedDocumentOwner: unknown;
    let documentOwnerCached = false;
    const tryBuildDocumentRange = (
      documentOwner: unknown,
      rangeStart: number,
      rangeEnd: number,
    ): unknown => {
      const rangeMethod = readLive(documentOwner, 'Range');
      if (typeof rangeMethod !== 'function') return undefined;
      try {
        const candidate = (
          rangeMethod as (rangeStart: number, rangeEnd: number) => unknown
        ).call(documentOwner, rangeStart, rangeEnd);
        return isObjectLike(candidate) ? candidate : undefined;
      } catch {
        return undefined;
      }
    };
    const buildDocumentRange = (
      rangeStart: number,
      rangeEnd: number,
    ): unknown => {
      const owners: unknown[] = [];
      if (documentOwnerCached && isObjectLike(cachedDocumentOwner)) {
        owners.push(cachedDocumentOwner);
      }
      if (
        isObjectLike(activeDocumentRef) &&
        !owners.includes(activeDocumentRef)
      ) {
        owners.push(activeDocumentRef);
      }
      if (isObjectLike(activeDocument) && !owners.includes(activeDocument)) {
        owners.push(activeDocument);
      }
      for (const documentOwner of owners) {
        const built = tryBuildDocumentRange(
          documentOwner,
          rangeStart,
          rangeEnd,
        );
        if (built !== undefined) {
          cachedDocumentOwner = documentOwner;
          documentOwnerCached = true;
          return built;
        }
      }
      return undefined;
    };

    // 标题与正文同段（2.1.66）：段落格式与字号已整段写过，这里只分两段写
    // 字体名——开头到第一个句号写标题字体，其后写正文仿宋；三级标题前段
    // 加粗、后段取消加粗。每段经文档级 Range 现建现核（Start/End 与原文切片
    // 严格相等）才写；核对不通过或写入未被接受时不重试，记为未完成，由
    // 套用后的复查标出。
    const writeHeadingSpans = async (
      target: unknown,
      rawText: string,
      splitAt: number,
      kind: ParagraphKind,
    ): Promise<boolean> => {
      const start = await readNumber(target, 'Start');
      const end = await readNumber(target, 'End');
      if (start === undefined || end === undefined || !Number.isSafeInteger(start)
        || !Number.isSafeInteger(end) || start < 0 || end - start < rawText.length) return false;
      // Native position of each visible character. 修订模式下段内有已删除的文字
      // （最终状态视图中隐藏）时，Range.Text 只含可见文字、比原生范围短：
      // 已核对构建按原生模型映射，只写连续的可见片段，隐藏字符不动；映射不
      // 确定则整段不写（2.1.67，test 公文实测 AI 改字后同段标题无法分段）。
      let positions: number[];
      if (end - start === rawText.length) {
        positions = Array.from(rawText, (_, i) => start + i);
      } else {
        const visible = nativeVisibleChars(start, end, rawText);
        if (visible === undefined || visible.length !== rawText.length) return false;
        positions = visible.map(c => c.at);
      }
      let visibleLength = rawText.length;
      while (visibleLength > splitAt && ['\r', '\u0007'].includes(rawText[visibleLength - 1]!)) visibleLength -= 1;
      const spans = [
        { from: 0, to: splitAt, font: styleFor(kind).font, bold: styleFor(kind).bold },
        { from: splitAt, to: visibleLength, font: styleFor('body').font, bold: kind === 'h3' ? false : undefined },
      ];
      let complete = true;
      for (const span of spans) {
        for (const run of contiguousRuns(positions.slice(span.from, span.to))) {
          const from = span.from + run.from, to = span.from + run.to;
          const runStart = positions[from]!, runEnd = positions[to - 1]! + 1;
          const built = buildDocumentRange(runStart, runEnd);
          const range = built instanceof Promise ? await maybeAwait(built) : built;
          if (!isObjectLike(range) || await readNumber(range, 'Start') !== runStart
            || await readNumber(range, 'End') !== runEnd
            || await readTextStrict(range) !== rawText.slice(from, to)) {
            complete = false;
            continue;
          }
          let written = false;
          for (const { value: font } of await directOrResolved(range, 'Font')) {
            const accepted = [
              assign(font, 'Name', span.font),
              assign(font, 'NameFarEast', span.font),
              ...(span.bold === undefined ? [] : [assign(font, 'Bold', span.bold)]),
            ].every(Boolean);
            if (accepted) written = true;
          }
          if (!written) complete = false;
        }
      }
      return complete;
    };

    // 落款空行（用户 2026-10-03 要求）：落款单位与正文之间空 3 行，落款单位、
    // 成文日期、联系人之间不空行；2.1.61 起结束语与正文之间不空行，落款各行
    // 去掉首尾空格（右对齐时末尾空格也占位，无法以成文日期为准居中）。仅已核对
    // 构建，按原生模型的可见文字识别；全部增删在格式写入之前、自下而上完成。每次
    // 写前严格复核原生文字与 Range.Text，写后重读并核对可见内容；派发后任何不符
    // 都按 apply-failed 锁定，不重放。
    const normalizeDocumentWhitespace = async (): Promise<void> => {
      if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return;
      const app = nativeInitialHost;
      const doc = nativeInitialDoc;
      // tail: start of the trailing visible run ending at the paragraph mark when
      // every hidden character precedes it (undefined when visible text is split).
      // visible: the line's visible text without its mark; positions: native
      // position of each visible character (undefined when a host projection
      // differs from the raw text and the mapping cannot be trusted).
      interface VisibleSegment { vStart: number; nStart: number; len: number }
      interface Line {
        pos: number; end: number; kind: 'blank' | 'text' | 'barrier'; text: string; raw: string; clean: boolean;
        tail: number | undefined; visible: string; mapped: boolean;
        /** Compact visible→native segments populated only for `!clean && mapped` target lines (F02). */
        segments: VisibleSegment[] | undefined;
        numbered: boolean;
        unnumberedConfirmed: boolean;
      }
      const nativePosOf = (line: Line, index: number): number | undefined => {
        if (!line.mapped || index < 0) return undefined;
        if (line.clean) {
          const len = line.end - line.pos;
          return index < len ? line.pos + index : undefined;
        }
        const segs = line.segments;
        if (segs === undefined) return undefined;
        let lo = 0, hi = segs.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const seg = segs[mid]!;
          if (index < seg.vStart) hi = mid - 1;
          else if (index >= seg.vStart + seg.len) lo = mid + 1;
          else return seg.nStart + (index - seg.vStart);
        }
        return undefined;
      };
      const nativeSpanOf = (line: Line, from: number, to: number): { start: number; end: number } | undefined => {
        if (to <= from) return undefined;
        const first = nativePosOf(line, from);
        const last = nativePosOf(line, to - 1);
        return first === undefined || last === undefined || last - first !== to - from - 1
          ? undefined
          : { start: first, end: last + 1 };
      };
      const editable = (): boolean => {
        try {
          if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api
            || app.isReadOnly() !== false || app.restrictEditHandler.isRestrictProtectOn !== false
            || app.data.api.isConnected() !== true || app.data.api.hasBlocking() !== false
            || app.data.selection.selContext.isInHeaderFooter !== false) return false;
          const info = app.data.selection.selInfo.getSelectionInfo();
          return ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
            'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
            'isIncludeUnEditableControl', 'isOutOfEditableArea'].every(key => info[key] === false);
        } catch { return false; }
      };
      // 修订模式下只在“最终状态”视图写入：删掉的文字隐藏后，写后才能按可见
      // 文字复核（与正文修改同一规则）；读不到修订状态不写。
      const trackedViewOk = async (): Promise<boolean> => {
        try {
          const track = await maybeAwait(readLive(activeDocument, 'TrackRevisions'));
          if (track === false) return true;
          if (track !== true) return false;
          const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
          const hiddenMode = readLive(utils, 'isRevisionHiddenMode');
          return typeof hiddenMode === 'function' && hiddenMode.call(utils) === true;
        } catch { return false; }
      };
      // No awaits between this local check and assignment. Re-read only
      // the affected span, even when a paragraph has many punctuation fixes.
      const stillWritable = (start: number, before: string, first: Line, last = first): boolean => {
        if (!editable() || doc.contentControls.collect(first.pos, last.end - first.pos).length !== 0) return false;
        const logic = doc.getDataLogic('final');
        const prime = readLive(logic.specHidden, 'prime');
        const getRaw = readLive(prime, 'getText');
        return typeof getRaw === 'function' && getRaw.call(prime, start, before.length) === before
          && logic.specHidden.getText(start, before.length).text === before;
      };
      // Visible lines of the main text. Fully hidden paragraphs are omitted;
      // a paragraph whose mark is hidden but text is visible is a barrier.
      // Only lines targeted by `segmentTargets` build compact hidden-revision
      // segments; clean paragraphs map in O(1) arithmetic without allocating
      // per-character coordinate arrays (F02).
      const visibleLines = (segmentTargets?: number | ReadonlySet<number>): Line[] | undefined => {
        try {
          if (!editable()) return undefined;
          const logic = doc.getDataLogic('final');
          const length = doc.getMainTextLength();
          const body = doc.getBodyRange(0);
          if (!Number.isSafeInteger(length) || length < 1 || length > 1_000_000 || body.begin !== 0 || body.end !== length) return undefined;
          const prime = readLive(logic.specHidden, 'prime');
          const getRaw = readLive(prime, 'getText');
          const collectChars = readLive(logic, 'collectChpxs');
          const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
          const isHidden = readLive(utils, 'isRevisionHiddenChp');
          if (typeof getRaw !== 'function' || typeof collectChars !== 'function' || typeof isHidden !== 'function') return undefined;
          const raw: unknown = getRaw.call(prime, 0, length);
          const runs = logic.collectPapxs(0, length);
          const chars: unknown = collectChars.call(logic, 0, length);
          if (typeof raw !== 'string' || raw.length !== length || !Array.isArray(runs) || runs.length < 1 || runs.length > 10000
            || !Array.isArray(chars) || chars.length < 1 || chars.length > 100000) return undefined;
          const contiguous = (items: NativeParagraph[]): boolean => {
            let position = 0;
            for (const item of items) {
              if (item.good !== true || item.pos !== position || !Number.isSafeInteger(item.len) || item.len < 1 || !item.prop) return false;
              position += item.len;
            }
            return position === length;
          };
          const charRuns = chars as NativeParagraph[];
          if (!contiguous(runs) || !contiguous(charRuns)) return undefined;
          const lines: Line[] = [];
          let c = 0;
          for (const p of runs) {
            const stop = p.pos + p.len;
            while (c < charRuns.length && charRuns[c]!.pos + charRuns[c]!.len <= p.pos) c += 1;
            const lineIndex = lines.length;
            const wantSegments = segmentTargets !== undefined
              && (typeof segmentTargets === 'number' ? segmentTargets === lineIndex : segmentTargets.has(lineIndex));
            let visible = '';
            let clean = true;
            let mapped = true;
            let tail: number | undefined = p.pos;
            let segments: VisibleSegment[] | undefined;
            for (let j = c; j < charRuns.length && charRuns[j]!.pos < stop; j += 1) {
              const run = charRuns[j]!;
              const begin = Math.max(p.pos, run.pos), end = Math.min(stop, run.pos + run.len);
              if (isHidden.call(utils, run.prop)) {
                clean = false;
                tail = visible.length === 0 ? end : undefined;
                continue;
              }
              const part = logic.specHidden.getText(begin, end - begin).text;
              if (typeof part !== 'string') return undefined;
              if (part !== raw.slice(begin, end)) {
                clean = false;
                tail = undefined;
                mapped = false;
                segments = undefined;
              } else if (wantSegments && mapped) {
                const segLen = end - begin;
                const vStart = visible.length;
                if (segments === undefined) {
                  segments = [{ vStart, nStart: begin, len: segLen }];
                } else {
                  const prevSeg = segments[segments.length - 1]!;
                  if (prevSeg.nStart + prevSeg.len === begin) prevSeg.len += segLen;
                  else segments.push({ vStart, nStart: begin, len: segLen });
                }
              }
              visible += part;
            }
            if (visible.length === 0) continue;
            const table = (nativeValue(p.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(p.prop, 'para_type') ?? 0) !== 0
              || p.prop.table_row !== undefined || visible.includes('\u0007');
            const ownRaw = clean ? visible : raw.slice(p.pos, stop);
            const endsWithCr = visible.charCodeAt(visible.length - 1) === 13;
            const visibleNoMark = endsWithCr ? visible.slice(0, -1) : visible;
            const kind: Line['kind'] = table || hasInlineObject(ownRaw) || !endsWithCr || visibleNoMark.includes('\r') || markerOnly(visible)
              || (visibleNoMark.length > 0 && /^[ \t\u3000\u00a0]*$/u.test(visibleNoMark) && !/^[ \t\u3000]*$/u.test(visibleNoMark)) ? 'barrier'
              : /^[ \t\u3000]*$/u.test(visibleNoMark) ? 'blank' : 'text';
            const numbered = paragraphNumbering(p.prop, kind === 'blank') !== false;
            const unnumberedConfirmed = paragraphNumbering(p.prop, true) === false;
            lines.push({
              pos: p.pos, end: stop, kind, text: visibleNoMark.trim(), raw: ownRaw, clean,
              numbered, unnumberedConfirmed, visible: visibleNoMark, mapped,
              segments: clean ? undefined : segments,
              tail: tail !== undefined && (clean || raw.slice(tail, stop) === visible) ? tail : undefined,
            });
          }
          return lines;
        } catch { return undefined; }
      };
      // closing: blank lines between the body and a closing phrase at bodyEnd.
      interface Block { bodyEnd: number; gap: number[]; first: number; last: number; inner: number[]; closing: number[]; closingTooMany: boolean }
      const findBlocks = (lines: Line[]): Block[] => {
        const blocks: Block[] = [];
        // Up to two blank lines between neighbouring block lines are inner gaps.
        const gapAbove = (from: number): number[] => {
          const gap: number[] = [];
          for (let at = from; at >= 0 && lines[at]!.kind === 'blank' && gap.length < 3; at -= 1) gap.push(at);
          return gap;
        };
        const gapBelow = (from: number): number[] => {
          const gap: number[] = [];
          for (let at = from; at < lines.length && lines[at]!.kind === 'blank' && gap.length < 3; at += 1) gap.push(at);
          return gap;
        };
        for (let date = 0; date < lines.length; date += 1) {
          const line = lines[date]!;
          if (line.kind !== 'text' || !isSignatureDateLine(line.text)) continue;
          const inner: number[] = [];
          let first = date;
          let found = 0;
          while (found < 2) {
            const gap = gapAbove(first - 1);
            const at = first - 1 - gap.length;
            if (gap.length > 2 || at < 0 || lines[at]!.kind !== 'text' || !isSignatureCandidate(lines[at]!.text)) break;
            inner.push(...gap);
            first = at;
            found += 1;
          }
          if (found === 0) continue;
          const gap: number[] = [];
          let bodyEnd = first - 1;
          while (bodyEnd >= 0 && lines[bodyEnd]!.kind === 'blank') { gap.push(bodyEnd); bodyEnd -= 1; }
          if (bodyEnd < 0 || lines[bodyEnd]!.kind !== 'text') continue;
          let last = date;
          for (;;) {
            const below = gapBelow(last + 1);
            const at = last + 1 + below.length;
            if (below.length > 2 || at >= lines.length || lines[at]!.kind !== 'text' || !isNoteLine(lines[at]!.text)) break;
            inner.push(...below);
            last = at;
          }
          // A closing phrase follows the body directly: up to three blank lines
          // between them go; more, or no body line above, is left alone.
          const closing: number[] = [];
          let closingTooMany = false;
          if (isClosingLine(lines[bodyEnd]!.text)) {
            let above = bodyEnd - 1;
            while (above >= 0 && lines[above]!.kind === 'blank' && closing.length < 3) { closing.push(above); above -= 1; }
            if (above >= 0 && lines[above]!.kind === 'blank') { closing.length = 0; closingTooMany = true; }
            else if (above < 0 || lines[above]!.kind !== 'text') closing.length = 0;
          }
          blocks.push({ bodyEnd, gap: gap.reverse(), first, last, inner: inner.sort((a, b) => a - b), closing, closingTooMany });
        }
        return blocks;
      };
      // Token view of a block region: body end, blanks and block lines (carrying
      // numbering state so a numbered blank or numbering shift never passes as plain).
      const tokens = (lines: Line[], from: number, to: number): string[] =>
        lines.slice(from, to + 1).map(line => line.kind === 'blank'
          ? (line.numbered ? '\u0000N' : '\u0000')
          : `${line.kind}:${line.numbered ? 'N:' : ''}${line.text}`);

      // Delete from the bottom up. Below the title keep the last blank so
      // tracked deletions merge into it rather than the recipient paragraph.
      const trimTitleRun = async (initial: Line[], from: number, end: number): Promise<Line[] | undefined> => {
        const keep = from === 0 ? 0 : 1;
        const allowed = (lines: Line[], remaining: number): boolean => {
          const last = lines[remaining + keep];
          return !!last && last.kind === 'text' && !last.numbered
            && lines.slice(0, from).every(line => line.kind === 'text' && !line.numbered)
            && (!keep || (lines[remaining]?.kind === 'blank' && !lines[remaining]!.numbered))
            && lines.slice(from, remaining).every(line => line.kind === 'blank' && !line.numbered && line.tail !== undefined
              && /^[ \t\u3000]*\r$/u.test(line.raw.slice(line.tail - line.pos)))
            && doc.contentControls.collect(lines[0]!.pos, last.end - lines[0]!.pos).length === 0;
        };
        const sameVisible = (a: Line[], b: Line[]): boolean => a.length === b.length
          && a.every((line, i) => line.kind === b[i]!.kind && line.visible === b[i]!.visible && line.numbered === b[i]!.numbered);
        let issued = false;
        try {
          if (!allowed(initial, end - keep) || !(await trackedViewOk())) return;
          await waitForEngineSettle(applicationCandidates);
          let expected = initial;
          for (let at = end - keep - 1; at >= from; at -= 1) {
            const lines = visibleLines();
            if (!lines || !sameVisible(lines, expected) || !allowed(lines, at + 1)) throw GROUP_STRICT_ERROR;
            const target = lines[at]!, original = initial[at]!;
            if (target.pos !== original.pos || target.raw !== original.raw || target.tail !== original.tail) throw GROUP_STRICT_ERROR;
            const before = target.raw.slice(target.tail! - target.pos);
            const range = await maybeAwait(buildDocumentRange(target.tail!, target.end));
            if (!isObjectLike(range) || await readTextStrict(range) !== before || !(await trackedViewOk())) throw GROUP_STRICT_ERROR;
            // Recheck after async bridge reads: coordinates and structure must still match.
            const fresh = visibleLines();
            if (!fresh || !sameVisible(fresh, lines) || !allowed(fresh, at + 1)
              || fresh.some((line, i) => line.pos !== lines[i]!.pos || line.raw !== lines[i]!.raw)) throw GROUP_STRICT_ERROR;
            issued = true;
            if (!assign(range, 'Text', '')) throw GROUP_STRICT_ERROR;
            await waitForEngineSettle(applicationCandidates);
            const after = visibleLines();
            if (!after || !sameVisible(after, [...lines.slice(0, at), ...lines.slice(at + 1)])) throw GROUP_STRICT_ERROR;
            expected = after;
          }
          return expected;
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          if (issued) throw GROUP_STRICT_ERROR;
        }
      };

      const removeTitleBlanks = async (): Promise<void> => {
        let lines = visibleLines();
        if (!lines) return;
        let above = 0;
        while (lines[above]?.kind === 'blank') above++;
        const title = lines[above];
        if (!title || title.kind !== 'text' || title.numbered || isOrdinalPrefix(title.text)
          || isSignatureDateLine(title.text) || isNoteLine(title.text) || isRecipientLine(title.text)
          || isClosingLine(title.text)) return;
        if (above > 0) {
          lines = await trimTitleRun(lines, 0, above);
          if (!lines) { titleBlanksSkipped = true; return; }
          titleBlanksRemoved = above;
        }
        // Only a recipient directly following the title qualifies. A document
        // number, ordinary body text, attachment or structural marker ends the scan.
        let from = 1;
        while (from < 3 && lines[from]?.kind === 'text' && !lines[from]!.numbered
          && isTitleContinuation(lines[from - 1]!.text, lines[from]!.text)) from++;
        if (from > 1 && !endsWithDocumentType(lines[from - 1]!.text)) return;
        let end = from;
        while (lines[end]?.kind === 'blank') end++;
        const recipient = lines[end];
        if (end - from <= 1 || recipient?.kind !== 'text' || recipient.numbered
          || isOrdinalPrefix(recipient.text) || /^附件[:：]/u.test(recipient.text) || !isRecipientLine(recipient.text)) return;
        failStage = 'recipient-blank';
        titleGapSkipped = !await trimTitleRun(lines, from, end);
      };

      // A signature can start with deleted paragraph marks. The bridge needs a
      // non-empty range, so anchor only on the first complete visible character.
      const signatureAnchor = (line: Line): number | undefined => {
        if (line.kind !== 'text' || line.numbered || !line.visible) return undefined;
        const code = line.visible.codePointAt(0)!;
        if (code >= 0xd800 && code <= 0xdfff) return undefined;
        const width = code > 0xffff ? 2 : 1;
        const span = nativeSpanOf(line, 0, width);
        return span && line.raw.slice(span.start - line.pos, span.end - line.pos) === line.visible.slice(0, width)
          ? span.start : undefined;
      };
      const adjustSpacing = async (): Promise<void> => {
        const snapshot = visibleLines();
        if (snapshot === undefined) return;
        const blocks = findBlocks(snapshot);
        if (blocks.length === 0) return;
        const targets = new Set(blocks.filter(b => b.gap.length < 3 && !snapshot[b.first]!.clean).map(b => b.first));
        const initial = targets.size ? visibleLines(targets) : snapshot;
        if (!initial || initial.length !== snapshot.length || (initial !== snapshot && initial.some((line, i) =>
          line.pos !== snapshot[i]!.pos || line.raw !== snapshot[i]!.raw || line.visible !== snapshot[i]!.visible
          || line.kind !== snapshot[i]!.kind || line.numbered !== snapshot[i]!.numbered))) {
          signatureSpacing = 'skipped';
          return;
        }
        type Operation = { at: number; kind: 'delete' } | { at: number; kind: 'insert'; count: number; anchor: number };
        const plans: { block: Block; operations: Operation[] }[] = [];
        for (const block of blocks) {
          if (block.closingTooMany) { signatureSpacing = 'skipped'; return; }
          const extra = block.gap.length > 3 ? block.gap.slice(3) : [];
          const operations: Operation[] = [...block.closing, ...block.inner, ...extra].map(at => ({ at, kind: 'delete' as const }));
          if (block.gap.length < 3) {
            const anchor = signatureAnchor(initial[block.first]!);
            if (anchor === undefined) { signatureSpacing = 'skipped'; return; }
            operations.push({ at: block.first, kind: 'insert', count: 3 - block.gap.length, anchor });
          }
          const region = initial.slice(block.bodyEnd, block.last + 1);
          // Only visible whitespace-only paragraphs without automatic numbering
          // are removed (W05). Blank lines lose only their visible
          // spaces and mark; hidden revision text in front is left untouched.
          const candidateBlanks = [...block.closing, ...block.inner, ...block.gap];
          const allowed = candidateBlanks.every(at => initial[at]!.kind === 'blank' && !initial[at]!.numbered)
            && operations.every(op => op.kind === 'insert' || (initial[op.at]!.tail !== undefined
              && /^[ \t\u3000]*\r$/u.test(initial[op.at]!.raw.slice(initial[op.at]!.tail! - initial[op.at]!.pos))))
            && region.every(line => line.kind !== 'barrier')
            && doc.contentControls.collect(initial[block.closing.at(-1) ?? block.bodyEnd]!.pos,
              initial[block.last]!.end - initial[block.closing.at(-1) ?? block.bodyEnd]!.pos).length === 0;
          if (!allowed) { signatureSpacing = 'skipped'; return; }
          if (operations.length > 0) plans.push({ block, operations: operations.sort((a, b) => b.at - a.at) });
        }
        if (plans.length === 0) { signatureSpacing = 'compliant'; return; }
        if (!(await trackedViewOk())) { signatureSpacing = 'skipped'; return; }
        // Earlier format/margin writes settle before the first text write.
        await waitForEngineSettle(applicationCandidates);
        let issued = false;
        try {
          // Bottom-up: later blocks first, and within a block the lowest line first,
          // so positions above every pending operation stay valid.
          for (const { block, operations } of plans.sort((a, b) => b.block.bodyEnd - a.block.bodyEnd)) {
            let expected = tokens(initial, block.bodyEnd, block.last);
            // Blank lines above the closing phrase are removed last; each one
            // moves the checked region (closing phrase to block end) up a line.
            let start = block.bodyEnd;
            for (const op of operations) {
              const mapAt = op.kind === 'insert' ? op.at : undefined;
              const lines = visibleLines(mapAt);
              if (lines === undefined) throw GROUP_STRICT_ERROR;
              const target = lines[op.at];
              const original = initial[op.at]!;
              if (tokens(lines, start, start + expected.length - 1).join('\u0001') !== expected.join('\u0001')
                || target === undefined || target.raw !== original.raw || target.pos !== original.pos
                || target.numbered !== original.numbered) throw GROUP_STRICT_ERROR;
              const above = op.at < start;
              const local = op.at - start;
              const preExpected = expected;
              let range: unknown;
              let before: string;
              let replacement: string;
              if (op.kind === 'delete') {
                if (target.kind !== 'blank' || target.numbered || target.tail === undefined || target.tail !== original.tail) {
                  throw GROUP_STRICT_ERROR;
                }
                range = await maybeAwait(buildDocumentRange(target.tail, target.end));
                before = target.raw.slice(target.tail - target.pos);
                replacement = '';
                if (!above) expected = [...expected.slice(0, local), ...expected.slice(local + 1)];
              } else {
                if (target.visible !== original.visible || signatureAnchor(target) !== op.anchor) throw GROUP_STRICT_ERROR;
                before = String.fromCodePoint(target.visible.codePointAt(0)!);
                range = await maybeAwait(buildDocumentRange(op.anchor, op.anchor + before.length));
                if (await readNumber(range, 'Start') !== op.anchor
                  || await readNumber(range, 'End') !== op.anchor + before.length) throw GROUP_STRICT_ERROR;
                replacement = `${'\r'.repeat(op.count)}${before}`;
                expected = [...expected.slice(0, local), ...Array.from({ length: op.count }, () => '\u0000'), ...expected.slice(local)];
              }
              if (!isObjectLike(range) || await readTextStrict(range) !== before || !editable() || !(await trackedViewOk())) throw GROUP_STRICT_ERROR;
              // Recheck numbering, coordinates, and neighbouring lines after async reads (W05).
              const fresh = visibleLines(mapAt);
              const freshTarget = fresh?.[op.at];
              if (fresh === undefined
                || fresh.length !== lines.length
                || tokens(fresh, start, start + preExpected.length - 1).join('\u0001') !== preExpected.join('\u0001')
                || freshTarget === undefined
                || freshTarget.pos !== target.pos
                || freshTarget.end !== target.end
                || doc.contentControls.collect(freshTarget.pos, freshTarget.end - freshTarget.pos).length !== 0
                || freshTarget.raw !== target.raw
                || freshTarget.numbered !== target.numbered
                || (op.kind === 'insert' && (freshTarget.visible !== target.visible || signatureAnchor(freshTarget) !== op.anchor
                  || !stillWritable(op.anchor, before, freshTarget)))
                || (op.kind === 'delete' && (freshTarget.kind !== 'blank' || freshTarget.numbered || freshTarget.tail !== target.tail))
                || (op.at > 0 && (fresh[op.at - 1]!.pos !== lines[op.at - 1]!.pos || fresh[op.at - 1]!.raw !== lines[op.at - 1]!.raw || fresh[op.at - 1]!.numbered !== lines[op.at - 1]!.numbered))
                || (op.at + 1 < lines.length && (fresh[op.at + 1]!.pos !== lines[op.at + 1]!.pos || fresh[op.at + 1]!.raw !== lines[op.at + 1]!.raw || fresh[op.at + 1]!.numbered !== lines[op.at + 1]!.numbered))) {
                throw GROUP_STRICT_ERROR;
              }
              issued = true;
              if (!assign(range, 'Text', replacement)) throw GROUP_STRICT_ERROR;
              await waitForEngineSettle(applicationCandidates);
              if (above) { start -= 1; closingRemoved += 1; }
              const after = visibleLines();
              if (after === undefined
                || tokens(after, start, start + expected.length - 1).join('\u0001') !== expected.join('\u0001')) {
                throw GROUP_STRICT_ERROR;
              }
              if (op.kind === 'insert') {
                // A tracked replacement can retain the old first character.
                // Everything outside it must survive, including hidden marks.
                const offset = op.anchor - target.pos;
                const inserted = after.slice(op.at, op.at + op.count);
                const raw = inserted.map(line => line.raw).join('') + after[op.at + op.count]!.raw;
                if (after.length !== lines.length + op.count
                  || inserted.some(line => line.visible !== '') || raw.length < target.raw.length + op.count
                  || !raw.startsWith(target.raw.slice(0, offset)) || !raw.endsWith(target.raw.slice(offset + before.length))
                  || lines.some((line, i) => line.visible !== after[i < op.at ? i : i + op.count]!.visible)) {
                  throw GROUP_STRICT_ERROR;
                }
              }
            }
          }
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          // Nothing written yet: leave the spacing alone. After a write, stop.
          if (issued) throw GROUP_STRICT_ERROR;
          signatureSpacing = 'skipped';
          return;
        }
        signatureSpacing = 'adjusted';
      };

      // 落款各行首尾空格：成文日期行、联系人行，以及日期上方的署名行（与落款块
      // 同一规则：最多两行、相邻行之间至多两个空行；不要求上方有正文，覆盖实时
      // 检查标出的全部行）。成文日期删行首和行尾；署名、联系人只删行尾，行首空格
      // 仍由主循环的段首空格清理处理（修订模式下这里删掉的行首空格会成为隐藏的
      // 删除修订，段首清理会把它当作隐藏空格再删一次）。只删可见空白，且在原生
      // 坐标中连续、所在段不含内容控件。每次删除前核对该行可见文字、原生文字与
      // Range.Text，删除后重读核对。
      const trimWhitespace = async (): Promise<void> => {
        const lines = visibleLines();
        if (lines === undefined) return;
        const targets = new Set<number>();
        for (let at = 0; at < lines.length; at += 1) {
          const line = lines[at]!;
          if (line.kind !== 'text') continue;
          if (isNoteLine(line.text)) targets.add(at);
          if (!isSignatureDateLine(line.text)) continue;
          targets.add(at);
          let first = at;
          for (let found = 0; found < 2; found += 1) {
            let above = first - 1;
            while (above >= 0 && lines[above]!.kind === 'blank' && first - 1 - above < 3) above -= 1;
            if (first - 1 - above > 2 || above < 0 || lines[above]!.kind !== 'text' || !isSignatureCandidate(lines[above]!.text)) break;
            targets.add(above);
            first = above;
          }
        }
        const space = /[ \t\u3000\u00a0]/u;
        interface Trim { at: number; from: number; to: number; text: string; before: string; after: string }
        const trims: Trim[] = [];
        for (const at of [...targets].sort((a, b) => a - b)) {
          const text = lines[at]!.visible;
          let lead = 0;
          if (isSignatureDateLine(lines[at]!.text)) while (lead < text.length && space.test(text[lead]!)) lead += 1;
          let trail = 0;
          while (trail < text.length - lead && space.test(text[text.length - 1 - trail]!)) trail += 1;
          if (lead === 0 && trail === 0) continue;
          const trimmed = text.slice(0, text.length - trail);
          // Trailing first (higher positions), then leading.
          if (trail > 0) trims.push({ at, from: text.length - trail, to: text.length, text: text.slice(text.length - trail), before: text, after: trimmed });
          if (lead > 0) trims.push({ at, from: 0, to: lead, text: text.slice(0, lead), before: trimmed, after: trimmed.slice(lead) });
        }
        if (trims.length === 0) { signatureWhitespace = 'compliant'; return; }
        // Only target lines with hidden revisions need segmented native mapping (F02).
        const trimLines = trims.some(trim => !lines[trim.at]!.clean) ? visibleLines(targets) : lines;
        if (trimLines === undefined || trimLines.length !== lines.length) { signatureWhitespace = 'skipped'; return; }
        let blocked: boolean;
        try {
          blocked = trims.some(trim => nativeSpanOf(trimLines[trim.at]!, trim.from, trim.to) === undefined
            || doc.contentControls.collect(trimLines[trim.at]!.pos, trimLines[trim.at]!.end - trimLines[trim.at]!.pos).length !== 0)
            || !(await trackedViewOk());
        } catch { blocked = true; }
        if (blocked) { signatureWhitespace = 'skipped'; return; }
        trims.sort((a, b) => b.at - a.at || b.from - a.from);
        await waitForEngineSettle(applicationCandidates);
        let issued = false;
        try {
          for (const trim of trims) {
            const now = visibleLines(trim.at);
            const line = now?.[trim.at];
            const where = line === undefined ? undefined : nativeSpanOf(line, trim.from, trim.to);
            if (now === undefined || now.length !== lines.length || line === undefined || line.kind !== 'text'
              || line.visible !== trim.before || where === undefined
              || line.raw.slice(where.start - line.pos, where.end - line.pos) !== trim.text) throw GROUP_STRICT_ERROR;
            const range = await maybeAwait(buildDocumentRange(where.start, where.end));
            if (!isObjectLike(range) || !(await trackedViewOk()) || await readTextStrict(range) !== trim.text
              || !stillWritable(where.start, trim.text, line)) throw GROUP_STRICT_ERROR;
            issued = true;
            if (!assign(range, 'Text', '')) throw GROUP_STRICT_ERROR;
            await waitForEngineSettle(applicationCandidates);
            // Only the trimmed line changed, and exactly as planned.
            const after = visibleLines();
            if (after === undefined || after.length !== now.length
              || after.some((next, at) => next.kind !== now[at]!.kind || next.visible !== (at === trim.at ? trim.after : now[at]!.visible))) {
              throw GROUP_STRICT_ERROR;
            }
          }
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          if (issued) throw GROUP_STRICT_ERROR;
          signatureWhitespace = 'skipped';
          return;
        }
        signatureWhitespace = 'trimmed';
      };

      failStage = 'title-blanks';
      await removeTitleBlanks();
      failStage = 'signature-spacing';
      await adjustSpacing();
      // 全角/半角（2.1.67）：按 widthFixes 逐字替换，自下而上、行内自右向左，
      // 已改位置不影响尚未处理的位置。只改普通文字段（表格、空段等不动），且该行
      // 可见文字与原生坐标逐字对应、不含内容控件。每处写前核对原生文字与
      // Range.Text；写前条件不满足就停止后续替换（不锁定）；每行写完重读核对
      // 全部可见行，只有该行按计划变化，否则 apply-failed 锁定，不重放。
      const fixWidths = async (): Promise<void> => {
        const lines = visibleLines();
        if (lines === undefined) return;
        const plans = lines.map((line, at) => ({ at, fixes: line.kind === 'text' ? widthFixes(line.visible) : [] }))
          .filter(plan => plan.fixes.length > 0)
          .sort((a, b) => b.at - a.at);
        widthPlanned = plans.reduce((total, plan) => total + plan.fixes.length, 0);
        if (plans.length === 0) return;
        try {
          if (!(await trackedViewOk())) return;
        } catch { return; }
        await waitForEngineSettle(applicationCandidates);
        const visibleNow = lines.map(line => line.visible);
        let issued = false;
        // Reuse the immediately-preceding post-write verified snapshot across
        // zero-await iterations, while always taking a fresh read after any await (F02).
        let verifiedLines: Line[] | undefined;
        try {
          for (let planIdx = 0; planIdx < plans.length; planIdx += 1) {
            const plan = plans[planIdx]!;
            const now = verifiedLines ?? visibleLines(plan.at);
            verifiedLines = undefined;
            if (now === undefined || now.length !== lines.length) break;
            let matchesAll = true;
            for (let at = 0; at < now.length; at += 1) {
              if (now[at]!.kind !== lines[at]!.kind || now[at]!.visible !== visibleNow[at]) {
                matchesAll = false;
                break;
              }
            }
            if (!matchesAll) break;
            const line = now[plan.at]!;
            if (!line.mapped || (!line.clean && line.segments === undefined)
              || doc.contentControls.collect(line.pos, line.end - line.pos).length !== 0) continue;
            const appliedFixes: { at: number; to: string }[] = [];
            for (let k = plan.fixes.length - 1; k >= 0; k -= 1) {
              const fix = plan.fixes[k]!;
              const from = line.visible[fix.at]!;
              const position = nativePosOf(line, fix.at);
              if (position === undefined || line.raw[position - line.pos] !== from) break;
              const range = await maybeAwait(buildDocumentRange(position, position + 1));
              if (!isObjectLike(range) || !(await trackedViewOk()) || await readTextStrict(range) !== from
                || !stillWritable(position, from, line)) break;
              issued = true;
              if (!assign(range, 'Text', fix.to)) throw GROUP_STRICT_ERROR;
              appliedFixes.push(fix);
              widthFixed += 1;
            }
            if (appliedFixes.length === 0) continue;
            // Build the expected line once in a single forward pass using only the
            // positions that actually succeeded (partial completion stays exact, F02).
            let expected = '';
            let cursor = 0;
            for (let k = appliedFixes.length - 1; k >= 0; k -= 1) {
              const applied = appliedFixes[k]!;
              expected += line.visible.slice(cursor, applied.at) + applied.to;
              cursor = applied.at + 1;
            }
            expected += line.visible.slice(cursor);
            await waitForEngineSettle(applicationCandidates);
            visibleNow[plan.at] = expected;
            const nextTarget = plans[planIdx + 1]?.at;
            const after = visibleLines(nextTarget);
            if (after === undefined || after.length !== now.length) throw GROUP_STRICT_ERROR;
            for (let at = 0; at < after.length; at += 1) {
              if (after[at]!.kind !== now[at]!.kind || after[at]!.visible !== visibleNow[at]) {
                throw GROUP_STRICT_ERROR;
              }
            }
            verifiedLines = after;
          }
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          if (issued) throw GROUP_STRICT_ERROR;
        }
      };

      // 附件说明（2.1.67）：“附件：”单独成行、下一行紧接“1.”时，把第一个附件
      // 名称接到“附件：”后面——把“段落标记+下一行首字”替换为该首字（编辑器
      // 不接受单独删除段落标记，2026-11-03 实测）。两行须为普通文字行、可见
      // 文字与原生坐标逐字对应、无内容控件；修订模式只在最终状态视图。写前
      // 核对 Range.Text，写后重读：只有这两行合为一行、其余可见行不变，否则
      // apply-failed 锁定。条件不满足不写，记为未合并。
      const joinAttachmentLead = async (): Promise<void> => {
        const initialLines = visibleLines();
        if (initialLines === undefined) return;
        const matches: number[] = [];
        for (let i = 0; i < initialLines.length; i += 1) {
          const line = initialLines[i]!;
          if (line.kind === 'text' && /^附件[:：]$/u.test(line.text)
            && initialLines[i + 1]?.kind === 'text' && /^[0-9０-９]+[.．](?![0-9０-９])/u.test(initialLines[i + 1]!.text)) {
            matches.push(i);
          }
        }
        if (matches.length === 0) return;
        let joinedAny = false;
        let skippedAny = false;
        let lines = initialLines;
        for (let idx = matches.length - 1; idx >= 0; idx -= 1) {
          const at = matches[idx]!;
          const pairTargets = new Set([at, at + 1]);
          const detailLines = !lines[at]!.clean || !lines[at + 1]!.clean ? visibleLines(pairTargets) : lines;
          if (detailLines === undefined || detailLines.length !== lines.length) { skippedAny = true; continue; }
          const lead = detailLines[at]!, next = detailLines[at + 1]!;
          const mark = nativePosOf(lead, lead.visible.length);
          const first = nativePosOf(next, 0);
          try {
            if (!lead.unnumberedConfirmed || !next.unnumberedConfirmed
              || mark === undefined || first !== mark + 1 || lead.raw[mark - lead.pos] !== '\r'
              || /[\uD800-\uDBFF]/u.test(next.visible[0] ?? '')
              || doc.contentControls.collect(lead.pos, next.end - lead.pos).length !== 0
              || !(await trackedViewOk())) { skippedAny = true; continue; }
          } catch { skippedAny = true; continue; }
          await waitForEngineSettle(applicationCandidates);
          let issued = false;
          try {
            const now = visibleLines(pairTargets);
            if (now === undefined || now.length !== lines.length
              || now.some((line, i) => line.kind !== lines[i]!.kind || line.visible !== lines[i]!.visible || line.pos !== lines[i]!.pos)
              || !now[at]!.unnumberedConfirmed || !now[at + 1]!.unnumberedConfirmed) { skippedAny = true; continue; }
            const nowMark = nativePosOf(now[at]!, now[at]!.visible.length);
            const nowFirst = nativePosOf(now[at + 1]!, 0);
            if (nowMark !== mark || nowFirst !== first) { skippedAny = true; continue; }
            const before = `\r${next.visible[0]!}`;
            const range = await maybeAwait(buildDocumentRange(mark, mark + 2));
            if (!isObjectLike(range) || !(await trackedViewOk()) || await readTextStrict(range) !== before) { skippedAny = true; continue; }
            const fresh = visibleLines(pairTargets);
            if (fresh === undefined || fresh.length !== lines.length
              || fresh[at]!.pos !== lead.pos || fresh[at]!.raw !== lead.raw || !fresh[at]!.unnumberedConfirmed
              || fresh[at + 1]!.pos !== next.pos || fresh[at + 1]!.raw !== next.raw || !fresh[at + 1]!.unnumberedConfirmed
              || !stillWritable(mark, before, fresh[at]!, fresh[at + 1]!)) { skippedAny = true; continue; }
            issued = true;
            if (!assign(range, 'Text', next.visible[0]!)) throw GROUP_STRICT_ERROR;
            await waitForEngineSettle(applicationCandidates);
            const expected = [...lines.slice(0, at).map(line => line.visible), `${lead.visible}${next.visible}`,
              ...lines.slice(at + 2).map(line => line.visible)];
            const after = visibleLines();
            if (after === undefined || after.length !== expected.length || after.some((line, i) => line.visible !== expected[i])) {
              throw GROUP_STRICT_ERROR;
            }
            lines = after;
            joinedAny = true;
          } catch (error) {
            if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
            if (issued) throw GROUP_STRICT_ERROR;
            skippedAny = true;
          }
        }
        attachmentLead = skippedAny ? 'skipped' : joinedAny ? 'joined' : attachmentLead;
      };

      // 附件之间的空行（2.1.67，用户 2026-11-04 决定删除）：“附件：”与其后序号
      // 接续的“N.”行之间的空段（含只有空格的段）逐段删除；最后一个附件之后的
      // 空行不动。守卫同标题上方空行：普通空段、无内容控件、无表格等结构，
      // 修订模式只在最终状态视图；逐段写前写后核对，不符即锁定。
      const removeAttachmentBlanks = async (): Promise<void> => {
        const initial = visibleLines();
        if (!initial) return;
        const ordinalOf = (value: string): number | undefined => {
          const m = /^([0-9０-９]+)[.．](?![0-9０-９])/u.exec(value);
          return m ? Number(m[1]!.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xff10))) : undefined;
        };
        const blocks: { regionStart: number; regionEnd: number; gaps: number[] }[] = [];
        for (let i = 0; i < initial.length; i += 1) {
          const lead = initial[i]!;
          if (lead.kind !== 'text' || !/^附件[:：]/u.test(lead.text)) continue;
          const name = lead.text.replace(/^附件[:：]\s*/u, '');
          let next = name === '' ? 1 : ordinalOf(name) === undefined ? undefined : ordinalOf(name)! + 1;
          let j = i + 1;
          let blockEnd = -1;
          const blockGaps: number[] = [];
          while (next !== undefined) {
            let k = j;
            while (k < initial.length && initial[k]!.kind === 'blank') k += 1;
            const item = initial[k];
            if (item === undefined || item.kind !== 'text' || ordinalOf(item.text) !== next) break;
            for (let b = j; b < k; b += 1) blockGaps.push(b);
            if (k > j) blockEnd = k;
            next += 1;
            j = k + 1;
          }
          if (blockGaps.length > 0 && blockEnd >= 0) {
            blocks.push({ regionStart: i, regionEnd: blockEnd, gaps: blockGaps });
          }
        }
        if (blocks.length === 0) return;
        attachmentBlanksSkipped = true;
        const allowed = (lines: Line[], at: number[], start: number, end: number): boolean =>
          at.every(index => {
            const line = lines[index];
            return line !== undefined && line.kind === 'blank' && !line.numbered && line.tail !== undefined
              && /^[ \t\u3000]*\r$/u.test(line.raw.slice(line.tail - line.pos));
          })
          && start >= 0 && end >= start && end < lines.length
          && lines.slice(start, end + 1).every(line => line.kind !== 'barrier')
          && doc.contentControls.collect(lines[start]!.pos, lines[end]!.end - lines[start]!.pos).length === 0;
        const sameVisible = (a: Line[], b: Line[]): boolean => a.length === b.length
          && a.every((line, i) => line.kind === b[i]!.kind && line.visible === b[i]!.visible && line.numbered === b[i]!.numbered);
        let issued = false;
        let skippedAny = false;
        try {
          if (!(await trackedViewOk())) return;
          await waitForEngineSettle(applicationCandidates);
          let expected = initial;
          // Process blocks bottom-up so earlier block indices remain valid (A-29).
          for (const block of [...blocks].sort((a, b) => b.regionStart - a.regionStart)) {
            if (!allowed(expected, block.gaps, block.regionStart, block.regionEnd)) {
              skippedAny = true;
              continue;
            }
            const pending = [...block.gaps].sort((a, b) => b - a);
            for (let n = 0; n < pending.length; n += 1) {
              const at = pending[n]!;
              const lines = visibleLines();
              if (!lines || !sameVisible(lines, expected) || !allowed(lines, pending.slice(n), block.regionStart, block.regionEnd - n)) {
                throw GROUP_STRICT_ERROR;
              }
              const target = lines[at]!, original = initial[at]!;
              if (target.pos !== original.pos || target.raw !== original.raw || target.tail !== original.tail) throw GROUP_STRICT_ERROR;
              const before = target.raw.slice(target.tail! - target.pos);
              const range = await maybeAwait(buildDocumentRange(target.tail!, target.end));
              if (!isObjectLike(range) || await readTextStrict(range) !== before || !(await trackedViewOk())) throw GROUP_STRICT_ERROR;
              const fresh = visibleLines();
              if (!fresh || !sameVisible(fresh, lines) || !allowed(fresh, pending.slice(n), block.regionStart, block.regionEnd - n)
                || fresh.some((line, i) => line.pos !== lines[i]!.pos || line.raw !== lines[i]!.raw)) throw GROUP_STRICT_ERROR;
              issued = true;
              if (!assign(range, 'Text', '')) throw GROUP_STRICT_ERROR;
              await waitForEngineSettle(applicationCandidates);
              expected = [...lines.slice(0, at), ...lines.slice(at + 1)];
              const after = visibleLines();
              if (!after || !sameVisible(after, expected)) throw GROUP_STRICT_ERROR;
              attachmentBlanksRemoved += 1;
            }
          }
          attachmentBlanksSkipped = skippedAny;
        } catch (error) {
          if (error === DEADLINE_ERROR || isExpired()) throw DEADLINE_ERROR;
          if (issued) throw GROUP_STRICT_ERROR;
        }
      };

      failStage = 'signature-whitespace';
      await trimWhitespace();
      failStage = 'attachment';
      await removeAttachmentBlanks();
      await joinAttachmentLead();
      failStage = 'width';
      await fixWidths();
    };
    await normalizeDocumentWhitespace();
    failStage = 'paragraph';

    const paragraphs = await getParagraphSource(activeDocumentRef, activeDocument);
    if (!isObjectLike(paragraphs)) {
      return { ok: false, errorCode: 'api-unsupported' };
    }
    const count = parseNumber(await maybeAwait(readLive(paragraphs, 'Count')));
    const item = readLive(paragraphs, 'Item');
    if (typeof item !== 'function') {
      return {
        ok: true,
        applied: 0,
        counts,
        summary: summarizeCounts(counts),
        performance: performanceSummary(),
      };
    }
    const itemFn = item as (index: number) => unknown;
    // 10000 is LAYOUT_PARAGRAPH_SAFETY_CAP. Count on this OA often undercounts
    // after ~page 7; keep walking Item(i) until two misses past Count.
    const reportedCount =
      count === undefined
        ? 0
        : Math.min(Math.max(Math.floor(count), 0), 10000);
    const SAFETY_CAP = 10000;

    const readDocumentTableCount = async (): Promise<number> => {
      try {
        let tablesRef: unknown = readLive(activeDocumentRef, 'Tables');
        if (!isObjectLike(tablesRef)) {
          tablesRef = readLive(activeDocument, 'Tables');
        }
        if (!isObjectLike(tablesRef)) return 0;
        const tables = await maybeAwait(tablesRef);
        if (!isObjectLike(tables)) return 0;
        const count = parseNumber(await maybeAwait(readLive(tables, 'Count')));
        if (count === undefined || !Number.isSafeInteger(count) || count < 0 || count > SAFETY_CAP) return 0;
        return count;
      } catch {
        return 0;
      }
    };
    const documentTableCount = await readDocumentTableCount();
    const readIsInTable = async (range: unknown): Promise<boolean> => {
      // Information(wdWithInTable=12) is the canonical signal; the real OA
      // accepted object-form Information({Type}) calls in probes. Fall back
      // to the range's Tables collection count. Try both the live proxy and
      // its resolved layer.
      const holders: unknown[] = [];
      if (isObjectLike(range)) holders.push(range);
      try {
        const resolved = await maybeAwait(range);
        if (isObjectLike(resolved) && !holders.includes(resolved)) {
          holders.push(resolved);
        }
      } catch {
        // Keep the live holder.
      }
      for (const holder of holders) {
        try {
          const information = readLive(holder, 'Information');
          if (typeof information === 'function') {
            const result = await maybeAwait(
              (information as (param: unknown) => unknown).call(holder, {
                Type: 12,
              }),
            );
            if (typeof result === 'boolean') return result;
            if (typeof result === 'number' && Number.isFinite(result)) {
              return result !== 0;
            }
            if (isObjectLike(result)) {
              const wrapped = await maybeAwait(
                (result as { Value?: unknown; value?: unknown }).Value ??
                  (result as { Value?: unknown; value?: unknown }).value,
              );
              if (typeof wrapped === 'boolean') return wrapped;
              if (typeof wrapped === 'number' && Number.isFinite(wrapped)) {
                return wrapped !== 0;
              }
            }
          }
        } catch {
          // Try the Tables collection next.
        }
        try {
          const tables = await maybeAwait(readLive(holder, 'Tables'));
          if (isObjectLike(tables)) {
            const count = parseNumber(
              await maybeAwait(readLive(tables, 'Count')),
            );
            if (count !== undefined) return count > 0;
          }
        } catch {
          // Undetectable on this holder.
        }
      }
      return false;
    };
    // 合并候选与正文段写保护共用的三态表格信号：'yes' 明确在表格内；
    // 'no' 明确不在；'unknown' 读不到可靠信息。已核对构建以原生段落模型
    // 判定：完整、连续覆盖该范围且无表格标记即 'no'（含未保存的表格）。
    // 现有 readIsInTable 把未知作 false，不可直接当可合并证据，合并判定
    // 必须用本函数；'yes' 始终禁止合并，'unknown' 只能逐段处理。
    // 汇总规则：遍历全部实际可读层（live 引用与 resolved 快照）的
    // Information 与 Tables.Count 信号，任一 yes 胜过全部 no——不得因某一
    // 层返回 false 提前 return 掩盖其他层的正信号；负数/小数/非数
    // Tables.Count 是无效值，不得当作 no。
    const readTableSignal = async (range: unknown): Promise<'yes' | 'no' | 'object' | 'unknown'> => {
      // On the inspected build the native paragraph model decides, unsaved
      // tables included. Only complete, contiguous rows without any table
      // marker prove a non-table range; anything less falls through, where a
      // public "yes" still counts but a public "no" does not (audit A-04).
      const nativeDecides = Boolean(nativeBuildSupported && nativeInitialHost && nativeInitialDoc);
      if (nativeDecides && nativeInitialHost && nativeInitialDoc) {
        try {
          const start = await readNumber(range, 'Start');
          const end = await readNumber(range, 'End');
          if (nativeRuntime.APP === nativeInitialHost && nativeInitialHost.data.doc === nativeInitialDoc
            && start !== undefined && end !== undefined && Number.isSafeInteger(start)
            && Number.isSafeInteger(end) && start >= 0 && end > start) {
            const logic = nativeInitialDoc.getDataLogic('final');
            const rows = logic.collectPapxs(start, end - start);
            if (rows.some(({ prop }) => prop && ((prop.nest_level !== undefined && prop.nest_level !== 0)
              || (prop.para_type !== undefined && prop.para_type !== 0) || prop.table_row !== undefined))) return 'yes';
            let covered = rows.length > 0 && rows[0]!.pos <= start ? rows[0]!.pos : -1;
            for (const row of rows) {
              if (covered < 0 || row.good !== true || row.pos !== covered || !Number.isSafeInteger(row.len)
                || row.len <= 0 || !row.prop || (row.prop.nest_level ?? 0) !== 0 || (row.prop.para_type ?? 0) !== 0) {
                covered = -1;
                break;
              }
              covered += row.len;
            }
            if (covered >= end) {
              // Reuse these verified positions: floating drawing anchors are
              // present only in the raw text, never in the public projection.
              const prime = readLive(logic.specHidden, 'prime');
              const get = readLive(prime, 'getText');
              if (typeof get === 'function') {
                const raw = get.call(prime, start, end - start) as unknown;
                if (typeof raw === 'string' && hasInlineObject(raw)) return 'object';
              }
              return 'no';
            }
          }
        } catch { /* Public positive signals still apply below. */ }
      }
      const holders: unknown[] = [];
      if (isObjectLike(range)) holders.push(range);
      try {
        const resolved = await maybeAwait(range);
        if (isObjectLike(resolved) && !holders.includes(resolved)) {
          holders.push(resolved);
        }
      } catch {
        // Keep the live holder.
      }
      // 只有布尔或非负 safe integer 才是有效信号；负数/小数一律不作信号。
      const normalizeSignal = (value: unknown): 'yes' | 'no' | undefined => {
        if (typeof value === 'boolean') return value ? 'yes' : 'no';
        if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
          return value > 0 ? 'yes' : 'no';
        }
        return undefined;
      };
      let sawNo = false;
      for (const holder of holders) {
        try {
          const information = readLive(holder, 'Information');
          if (typeof information === 'function') {
            const result = await maybeAwait(
              (information as (param: unknown) => unknown).call(holder, {
                Type: 12,
              }),
            );
            const direct = normalizeSignal(result);
            if (direct === 'yes') return 'yes';
            if (direct === 'no') sawNo = true;
            else if (isObjectLike(result)) {
              const wrapped = await maybeAwait(
                (result as { Value?: unknown; value?: unknown }).Value ??
                  (result as { Value?: unknown; value?: unknown }).value,
              );
              const normalized = normalizeSignal(wrapped);
              if (normalized === 'yes') return 'yes';
              if (normalized === 'no') sawNo = true;
            }
          }
        } catch {
          // Try the Tables collection next.
        }
        try {
          const tables = await maybeAwait(readLive(holder, 'Tables'));
          if (isObjectLike(tables)) {
            const tableCount = parseNumber(
              await maybeAwait(readLive(tables, 'Count')),
            );
            if (
              tableCount !== undefined &&
              Number.isSafeInteger(tableCount) &&
              tableCount >= 0
            ) {
              if (tableCount > 0) return 'yes';
              sawNo = true;
            }
          }
        } catch {
          // Undetectable on this holder.
        }
      }
      return sawNo && !nativeDecides ? 'no' : 'unknown';
    };
    const applyTableAutoFit = async (): Promise<void> => {
      counts.tables.detected = documentTableCount;
      if (documentTableCount <= 0 || !nativeBuildSupported) return;
      let tablesRef: unknown = readLive(activeDocumentRef, 'Tables');
      if (!isObjectLike(tablesRef)) tablesRef = readLive(activeDocument, 'Tables');
      const tables = await maybeAwait(tablesRef);
      const itemFn = readLive(tables, 'Item');
      if (typeof itemFn !== 'function') return;
      for (let index = 1; index <= documentTableCount; index += 1) {
        // Reacquire each table after the preceding asynchronous command.
        const table = (itemFn as (index: number) => unknown).call(tables, index);
        let range = readLive(table, 'Range');
        if (!isObjectLike(range)) range = readLive(await maybeAwait(table), 'Range');
        // 表格阶段的失败位置记表格序号，不沿用段落遍历停下的 Item 序号。
        failParagraph = index;
        if (await fitNativeTable(index, documentTableCount, range)) counts.tables.autofit += 1;
      }
    };
    // ---- 正式连续正文合并（M9 组写）----
    // 常规完整单段原文：以单个 \r 结尾、无内部 \r、无表格段标 \u0007。
    // 不满足即不可作为组写成员（组合 Range 的原文拼接无法严格核对）。
    const isRegularParagraphRawText = (rawText: string): boolean =>
      rawText.length > 0 &&
      rawText.charCodeAt(rawText.length - 1) === 13 &&
      rawText.indexOf('\r') === rawText.length - 1 &&
      !rawText.includes('\u0007') && !hasInlineObject(rawText);
    // 合并候选判定：可信 Start/End（非负 safe integer、end>start、长度相
    // 符，绝不把小数 offset floor 后当合法边界）、编辑器给出的可靠非表格
    // 证据（未知按逐段处理）、index 与 offset 都严格连续。明确表格正信号
    // 返回 'tableYes'（调用方整段跳过，绝不落回逐段写表格）；其余不可并入
    // 返回 'standalone'（先排空队列再逐段写）。
    type GroupJoinResult =
      | { action: 'join'; member: PendingFormatMember }
      | { action: 'tableYes' }
      | { action: 'standalone' };
    const groupJoinCandidate = async (
      paragraphIndex: number,
      holder: unknown,
      rawText: string,
      kind: ParagraphKind,
      numbering: NumberingRead,
    ): Promise<GroupJoinResult> => {
      const startValue = await readNumber(holder, 'Start');
      const endValue = await readNumber(holder, 'End');
      if (startValue === undefined || endValue === undefined) {
        return { action: 'standalone' };
      }
      if (
        !Number.isSafeInteger(startValue) ||
        !Number.isSafeInteger(endValue) ||
        startValue < 0 ||
        endValue <= startValue ||
        endValue - startValue !== rawText.length
      ) {
        return { action: 'standalone' };
      }
      const signal = await readTableSignal(holder);
      // 已知表格正信号始终禁止合并，且必须整段跳过；只有实际读到可靠非
      // 表格信息（已核对构建的原生模型或桥内明确信号）才允许合并。
      if (signal === 'yes' || signal === 'object') return { action: 'tableYes' };
      if (signal !== 'no') return { action: 'standalone' };
      // A control anywhere in a group blocks native paragraph repairs for
      // every member. Keep it on the guarded single-paragraph path instead.
      // The public grouping path also runs on hosts without a control index.
      // Markers split the run there too. Native writes still require the index.
      if (rawText.includes('\u0003') || rawText.includes('\u0004') ||
        (nativeBuildSupported && readLive(nativeInitialDoc, 'contentControls') !== undefined &&
          !hasNoNativeControls(startValue, endValue - startValue))) {
        return { action: 'standalone' };
      }
      const last = pendingFormatRun[pendingFormatRun.length - 1];
      if (
        last !== undefined &&
        (paragraphIndex !== last.index + 1 || last.end !== startValue)
      ) {
        return { action: 'standalone' };
      }
      return {
        action: 'join',
        member: {
          kind,
          numbering,
          index: paragraphIndex,
          rawText,
          start: startValue,
          end: endValue,
        },
      };
    };
    // 屏障后从当前 Paragraphs.Item 重新定位单个成员并严格核对：入队快照
    // 本身必须是可信边界（非负 safe integer、end>start、长度相符），原文
    // 与快照严格相等，新鲜 Start/End 必须与非负 safe integer 严格相等
    // （绝不 floor 小数，绝不复用旧 offset）；同时重读表格信号，
    // 已从非表格变成表格的成员不写。任何缺失/变化/不可读都返回 undefined，
    // 绝不把读取失败当作允许写入。
    const rereadVerifiedMember = async (
      member: PendingFormatMember,
    ): Promise<
      (PendingFormatMember & { range: unknown }) | undefined
    > => {
      try {
        if (
          !Number.isSafeInteger(member.index) ||
          member.index < 1 ||
          !Number.isSafeInteger(member.start) ||
          member.start < 0 ||
          !Number.isSafeInteger(member.end) ||
          member.end <= member.start ||
          member.end - member.start !== member.rawText.length
        ) {
          return undefined;
        }
        const paragraphRef = itemFn.call(paragraphs, member.index);
        if (!isObjectLike(paragraphRef)) return undefined;
        let range = readLive(paragraphRef, 'Range');
        if (!isObjectLike(range)) {
          const snapshot = await maybeAwait(paragraphRef);
          range = readLive(snapshot, 'Range');
        }
        if (!isObjectLike(range)) return undefined;
        // 原生 Promise 只是传输包装；可写 live thenable 代理保持原样。
        if (range instanceof Promise) {
          const resolvedLive = await maybeAwait(range);
          if (!isObjectLike(resolvedLive)) return undefined;
          range = resolvedLive;
        }
        // 复读时重新检查表格信号：从非表格变成表格的成员一律不写。
        const structure = await readTableSignal(range);
        if (structure === 'yes' || structure === 'object') return undefined;
        const current = await readTextStrict(range);
        if (current !== member.rawText) return undefined;
        const numbering = await readNumberingSettled(range, current);
        if (numbering.state === 'unknown' || (member.numbering.state === 'numbered'
          ? numbering.state !== 'numbered' || numbering.kind !== member.numbering.kind
            || numbering.label !== member.numbering.label
          : numbering.state === 'numbered')) {
          skipNumbering(member.index);
          return undefined;
        }
        const startValue = await readNumber(range, 'Start');
        const endValue = await readNumber(range, 'End');
        if (
          startValue === undefined ||
          endValue === undefined ||
          !Number.isSafeInteger(startValue) ||
          !Number.isSafeInteger(endValue) ||
          startValue < 0 ||
          endValue <= startValue
        ) {
          return undefined;
        }
        // 与入队快照严格相等：位置移动/扩大一律拒绝。
        if (startValue !== member.start || endValue !== member.end) {
          return undefined;
        }
        return {
          kind: member.kind,
          numbering: member.numbering,
          index: member.index,
          range,
          rawText: member.rawText,
          start: member.start,
          end: member.end,
        };
      } catch {
        return undefined;
      }
    };
    // 组合 Range 状态核对（建组后与能力预检后各一次）：Start/End 必须是
    // 与期望严格相等的非负 safe integer（绝不 floor 小数），Text 与成员原
    // 文拼接严格相等。任一步不满足都返回 false。
    const verifyCombinedRangeState = async (
      combined: unknown,
      expectedStart: number,
      expectedEnd: number,
      expectedText: string,
    ): Promise<boolean> => {
      const combinedStart = await readNumber(combined, 'Start');
      const combinedEnd = await readNumber(combined, 'End');
      if (
        combinedStart === undefined ||
        combinedEnd === undefined ||
        !Number.isSafeInteger(combinedStart) ||
        !Number.isSafeInteger(combinedEnd) ||
        combinedStart !== expectedStart ||
        combinedEnd !== expectedEnd
      ) {
        return false;
      }
      const combinedText = await readTextStrict(combined);
      return combinedText === expectedText;
    };
    // 从成员新鲜位置建立组合 Range 并严格核对：index 连续、位置连续、
    // Start/End 与组边界严格相等、Text 与成员原文拼接严格相等。组边界因此
    // 不可能包含下一特殊段的文字。返回组合 Range 连同期望状态，供能力预
    // 检之后的末次核对复用；保留可写 live Range（仅原生 Promise 展开为传
    // 输层），避免先 await 丢掉 live 后才写。任一步不满足都返回 undefined
    // （未开始任何写，成员可走逐段兼容路径）。
    interface GroupRangeAttempt {
      range: unknown;
      firstStart: number;
      lastEnd: number;
      expectedText: string;
    }
    const buildVerifiedGroupRange = async (
      verified: readonly { index: number; rawText: string; start: number; end: number }[],
    ): Promise<GroupRangeAttempt | undefined> => {
      const first = verified[0];
      const last = verified[verified.length - 1];
      if (first === undefined || last === undefined) return undefined;
      for (let position = 0; position < verified.length - 1; position += 1) {
        const current = verified[position];
        const next = verified[position + 1];
        if (current === undefined || next === undefined) return undefined;
        // index 与位置都必须连续：绝不跨缺失/变化成员重新合组。
        if (next.index !== current.index + 1 || current.end !== next.start) {
          return undefined;
        }
      }
      const built = buildDocumentRange(first.start, last.end);
      if (!isObjectLike(built)) return undefined;
      // 原生 Promise 只是传输包装才展开；thenable 可写代理保持原样，防止
      // 隐式 thenable 展开先丢掉 live 后才写。
      const combined = built instanceof Promise ? await maybeAwait(built) : built;
      if (!isObjectLike(combined)) return undefined;
      let expectedText = '';
      for (const member of verified) expectedText += member.rawText;
      if (
        !(await verifyCombinedRangeState(
          combined,
          first.start,
          last.end,
          expectedText,
        ))
      ) {
        return undefined;
      }
      return { range: combined, firstStart: first.start, lastEnd: last.end, expectedText };
    };
    // 组合 Range 能力预检（任何写之前）：Font 与 ParagraphFormat 缺一即
    // 退回逐段，不做任何组写尝试。原生 Promise 属性必须等待真实层再判定：
    // resolve 不到可写对象或直接 reject 都按通道缺失处理；非 Promise 的
    // thenable 可写代理仍按 live 层接受。
    const groupRangeCapable = async (range: unknown): Promise<boolean> => {
      for (const property of ['Font', 'ParagraphFormat']) {
        const live = readLive(range, property);
        let value = live;
        if (value instanceof Promise) {
          try {
            value = await maybeAwait(value);
          } catch {
            return false;
          }
        } else if (!isObjectLike(value) && typeof value !== 'function') {
          try {
            value = await maybeAwait(value);
          } catch {
            return false;
          }
        }
        if (!isObjectLike(value) && typeof value !== 'function') return false;
      }
      return true;
    };
    // 待合并正文排空：先排空既有未同步命令，屏障之后从当前位置开始按连
    // 续运行段组织：逐个从当前 Paragraphs.Item 严格复读成员，首个失败成员
    // 断组（该成员不写、不计字段，之后的成员重新组组，绝不跨它合组）。
    // ≥2 个复核通过的成员且组合 Range 建立、能力预检、预检后末次核对全部
    // 通过时按共同属性及段落最终样式组写，writeStyle 严格跟踪白名单字段；
    // 写后一次同步并清零批次计数。未知构建仅合并正文。组合通道不可用
    // （建组/预检/末次核对失败）时对复核通过成员逐段兼容回退：每个成员写
    // 前都重新 Item(index) 复核（不复用先前 verified 的旧 Range/offset），
    // 每 3 个实际写段同步一次（不足保留末尾 flush）。回退只写格式，绝不
    // 再次触发 Text 写，也绝不重放任何组写。已开始组写后任何必要字段/命令
    // 失败或意外异常都转唯一严格失败标记，不逐段重放，由遍历按既有
    // apply-failed 失败关闭。
    const flushPendingFormatRunNow = async (): Promise<void> => {
      const members = pendingFormatRun;
      if (members.length === 0) return;
      lastGroupWrite = { index: members[0]!.index, at: Date.now() };
      pendingFormatRun = [];
      pendingFormatChars = 0;
      // 合并前排空旧命令；屏障之后所有复读与写入都基于新鲜状态。
      await flushFormatBatch();
      let position = 0;
      while (position < members.length) {
        // 连续复核：从当前段开始逐个严格复读，直到首个失败成员断组。
        const run: Array<PendingFormatMember & { range: unknown }> = [];
        let scan = position;
        while (scan < members.length) {
          const expected = members[scan];
          if (expected === undefined) break;
          const fresh = await rereadVerifiedMember(expected);
          if (fresh === undefined) break;
          run.push(fresh);
          scan += 1;
        }
        // 组写尝试：仅 ≥2 个复核通过成员。建组/能力预检/预检后末次核对
        // 属于合并前通道不可用，任何异常都按逐段兼容处理；组写一旦开始，
        // 覆盖不足或意外 reject 都升级为严格失败标记。
        let groupAttempt: GroupRangeAttempt | undefined;
        if (run.length >= 2) {
          try {
            groupAttempt = await buildVerifiedGroupRange(run);
            if (
              groupAttempt !== undefined &&
              !(await groupRangeCapable(groupAttempt.range))
            ) {
              groupAttempt = undefined;
            }
            if (
              groupAttempt !== undefined &&
              !(await verifyCombinedRangeState(
                groupAttempt.range,
                groupAttempt.firstStart,
                groupAttempt.lastEnd,
                groupAttempt.expectedText,
              ))
            ) {
              // 能力预检 await 之后组合 Range 已过期：未开始任何写，
              // 成员走逐段兼容路径。
              groupAttempt = undefined;
            }
          } catch {
            groupAttempt = undefined;
          }
        }
        if (groupAttempt !== undefined) {
          const complete = (coverage: StyleWriteResult): boolean => coverage.font
            && coverage.paragraphFormat && coverage.firstLineIndent
            && coverage.alignment.success && coverage.lineSpacing.success;
          try {
            const first = run[0]!;
            if (run.every(member => member.kind === first.kind)) {
              const coverage = await completeNativeParagraphFormat(groupAttempt.range,
                await writeStyle(groupAttempt.range, first.kind, true), false, groupRightIndent(first.kind));
              if (!complete(coverage)) throw GROUP_STRICT_ERROR;
              for (let i = 0; i < run.length; i += 1) recordCounts(counts, coverage);
            } else {
              // Bounded, verified contiguous body ranges share only these common
              // properties. Each role receives its final font/indent/alignment.
              const common = await completeNativeParagraphFormat(groupAttempt.range,
                await writeStyle(groupAttempt.range, first.kind, true, 'common'));
              if (!common.font || !common.paragraphFormat || !common.lineSpacing.success) {
                throw GROUP_STRICT_ERROR;
              }
              let from = 0;
              while (from < run.length) {
                let to = from + 1;
                while (to < run.length && run[to]!.kind === run[from]!.kind) to += 1;
                const subset = run.slice(from, to);
                const fresh: Array<PendingFormatMember & { range: unknown }> = [];
                for (const member of subset) {
                  const current = await rereadVerifiedMember(member);
                  if (!current) throw GROUP_STRICT_ERROR;
                  fresh.push(current);
                }
                const target = fresh.length === 1 ? fresh[0]!.range
                  : (await buildVerifiedGroupRange(fresh))?.range;
                if (!target || !(await verifyCombinedRangeState(target, fresh[0]!.start,
                  fresh[fresh.length - 1]!.end, fresh.map(member => member.rawText).join('')))) {
                  throw GROUP_STRICT_ERROR;
                }
                const specific = await writeStyle(target, fresh[0]!.kind, true, 'specific');
                // Later role-specific setters may normalize paragraph format.
                // Verify after the final setters, not only after the common pass.
                const coverage = await completeNativeParagraphFormat(target, {
                  ...specific, font: common.font && specific.font,
                  paragraphFormat: common.paragraphFormat && specific.paragraphFormat,
                  lineSpacing: common.lineSpacing, spacing: common.spacing }, false, groupRightIndent(fresh[0]!.kind));
                if (!complete(coverage)) throw GROUP_STRICT_ERROR;
                for (let i = 0; i < fresh.length; i += 1) recordCounts(counts, coverage);
                from = to;
              }
            }
          } catch {
            // A common write may already have succeeded. Never replay members.
            throw GROUP_STRICT_ERROR;
          }
          // 单组写后一次 settle，批次计数清零（不把成员带入后续批次）。
          targetedSinceSync = 0;
          await waitForEngineSettle(applicationCandidates);
        } else {
          // 逐段兼容回退：每个成员写前都从当前 Paragraphs.Item 重新复核
          // （屏障后不复用任何旧 Range/offset），严格相等才写；变化/不可读
          // 跳过。每 3 个实际写段同步，屏障之后的成员在下一轮复核中基于
          // 新鲜状态决定写或不写。
          for (const member of run) {
            const fresh = await rereadVerifiedMember(member);
            if (fresh === undefined) continue;
            let coverage = await writeStyle(fresh.range, fresh.kind);
            let usedDocRange = false;
            if (!coverage.font || !coverage.paragraphFormat) {
              const backupRange = buildDocumentRange(fresh.start, fresh.end);
              if (isObjectLike(backupRange)) {
                const documentRangeForWrite = await maybeAwait(backupRange);
                if (isObjectLike(documentRangeForWrite)) {
                  perf.fallbackPasses = bumpCount(perf.fallbackPasses);
                  coverage = mergeStyleWriteResults(
                    coverage,
                    await writeStyle(documentRangeForWrite, fresh.kind),
                  );
                  usedDocRange = true;
                }
              }
            }
            // 段距单段补写：逐段回退同样无条件经文档级 Range 再写一次段距
            // 白名单（与 writeCoverage 同规则；未走全量文档级写才补）。
            if (!usedDocRange) {
              const backupRange = buildDocumentRange(fresh.start, fresh.end);
              if (isObjectLike(backupRange)) {
                const documentRangeForWrite = await maybeAwait(backupRange);
                if (isObjectLike(documentRangeForWrite)) {
                  perf.fallbackPasses = bumpCount(perf.fallbackPasses);
                  const spacingOk = await writeSpacingWhitelist(documentRangeForWrite);
                  coverage = { ...coverage, spacing: coverage.spacing || spacingOk };
                }
              }
            }
            coverage = await completeNativeParagraphFormat(fresh.range, coverage, false, groupRightIndent(fresh.kind));
            recordCounts(counts, coverage);
            targetedSinceSync += 1;
            if (targetedSinceSync >= STYLE_SYNC_EVERY) {
              await flushFormatBatch();
            }
          }
        }
        // 断组成员不重试：本排空轮内已失败一次，直接跳过。
        position = scan < members.length ? scan + 1 : scan;
      }
    };
    flushPendingFormatRun = async (): Promise<void> => {
      const stage = failStage;
      failStage = 'group-write';
      await flushPendingFormatRunNow();
      failStage = stage;
    };
    // Global style writes are disabled: a style can also affect table cells,
    // headers and paragraphs outside the selected body. Legacy input is ignored.
    let applied = 0;
    let titleDetected = false;
    // 标题续行：紧接上一标题段（Item 序号相邻，中间无空段/表格段），最多 2 段。
    let lastTitleIndex = -1;
    let lastTitleText = '';
    let titleContinuations = 0;
    // 主送窗口：标题之后保持打开，直到命中第一行合格称谓行。空段、序号段、
    // 文号/公开属性等非称谓行不关窗口（09-03 真机路径）。命中后关闭，其后
    // 冒号正文不再当主送。命中与否以 counts.recipient.detected 为准。
    let recipientWindowOpen = false;
    // 主送前插 \r 成功后，重新定位出的那一个主送段文本（归一化）；遍历再次
    // 遇到它时跳过一次（样式已由插入分支写过），其他冒号正文照常套用。
    let pendingRecipientSkipText: string | undefined;
    let lastParagraphWasEmpty = false;
    // 附件说明：“附件：”行之后、遇到空段或其他段之前的“1.”“2.”行是附件名称；
    // 隔着空段时只有接续的序号仍是附件名称（附件之间夹空行，2026-11-03 实测）。
    let attachmentList = false;
    let attachmentNext: number | undefined;
    const attachmentOrdinal = (value: string): number | undefined => {
      const m = /^([0-9０-９]+)[.．](?![0-9０-９])/u.exec(value);
      return m ? Number(m[1]!.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xff10))) : undefined;
    };
    const nextAttachment = (value: string): number | undefined => {
      const name = value.replace(/^附件[:：]\s*/u, '');
      if (name === '') return 1;
      const n = attachmentOrdinal(name);
      return n === undefined ? undefined : n + 1;
    };
    const rangeHolders = async (range: unknown): Promise<unknown[]> => {
      const holders: unknown[] = [range];
      try {
        const resolved = await maybeAwait(range);
        if (isObjectLike(resolved) && resolved !== range) holders.push(resolved);
      } catch {
        // Keep the live range.
      }
      return holders;
    };
    /** A skipped insertion must not authorize formatting a different recipient. */
    const prependCarriageReturn = async (
      range: unknown, expected: string,
    ): Promise<'already' | 'inserted' | 'skipped'> => {
      for (const holder of await rangeHolders(range)) {
        if (typeof (holder as { then?: unknown }).then === 'function') continue;
        const current = await readTextStrict(holder);
        if (current === undefined) continue;
        if (current !== expected) return 'skipped';
        if (current.startsWith('\r')) return 'already';
        // 段标插入也是 Text 写：先排空未同步的纯格式批次。屏障 await 期间
        // 宿主可能改动文字，赋值前必须严格复读；变化或不可读不覆盖本候选。
        await flushBeforeTextWrite();
        const doc = nativeBuildSupported ? nativeInitialDoc : undefined;
        if (nativeBuildSupported && !doc) return 'skipped';
        const start = doc && await readNumber(holder, 'Start');
        const end = doc && await readNumber(holder, 'End');
        if (await readTextStrict(holder) !== expected || editorDocumentReplaced()) return 'skipped';
        if (doc) {
          try {
            if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
              || !(await trackedViewSafe()) || !nativeEditableContext() || !inNativeMainBody(start, end)) return 'skipped';
            const len = end - start;
            const logic = doc.getDataLogic('final');
            const ps = logic.collectPapxs(start, len);
            const paragraph = ps[0];
            if (!hasNoNativeControls(start, len) || ps.length !== 1 || !paragraph?.good ||
              paragraph.pos !== start || paragraph.len !== len || paragraphNumbering(paragraph.prop, false) !== false ||
              logic.specHidden.getText(start, len).text !== expected) return 'skipped';
            const prime = readLive(logic.specHidden, 'prime');
            const getRaw = readLive(prime, 'getText');
            if (typeof getRaw !== 'function') return 'skipped';
            const raw = getRaw.call(prime, start, len);
            if (typeof raw !== 'string' || raw.length !== len) return 'skipped';
            if (raw !== expected) {
              // Hidden revision characters exist in this recipient paragraph:
              // anchor-replace only the first complete visible character so
              // hidden deletions are never overwritten (A-02c).
              const visibleChars = nativeVisibleChars(start, end, expected);
              if (visibleChars === undefined || visibleChars.length === 0) return 'skipped';
              const firstCode = expected.codePointAt(0)!;
              if (firstCode >= 0xd800 && firstCode <= 0xdfff) return 'skipped';
              const width = firstCode > 0xffff ? 2 : 1;
              if (visibleChars.length < width) return 'skipped';
              const firstAt = visibleChars[0]!.at;
              const lastAt = visibleChars[width - 1]!.at;
              if (lastAt - firstAt !== width - 1) return 'skipped';
              const firstText = expected.slice(0, width);
              if (raw.slice(firstAt - start, firstAt - start + width) !== firstText) return 'skipped';
              const anchorRange = await maybeAwait(buildDocumentRange(firstAt, firstAt + width));
              if (!isObjectLike(anchorRange) || await readTextStrict(anchorRange) !== firstText
                || !(await trackedViewSafe()) || !nativeEditableContext() || !hasNoNativeControls(start, len)
                || !inNativeMainBody(start, end) || doc.getDataLogic('final') !== logic
                || getRaw.call(prime, start, len) !== raw || logic.specHidden.getText(start, len).text !== expected
                || logic.specHidden.getText(firstAt, width).text !== firstText) return 'skipped';
              const current = logic.collectPapxs(start, len);
              if (current.length !== 1 || current[0]?.good !== true || current[0].pos !== start || current[0].len !== len ||
                paragraphNumbering(current[0].prop, false) !== false) return 'skipped';
              if (!assign(anchorRange, 'Text', `\r${firstText}`)) throw GROUP_STRICT_ERROR;
              return 'inserted';
            }
          } catch (error) {
            if (error === GROUP_STRICT_ERROR || error === DEADLINE_ERROR) throw error;
            return 'skipped';
          }
        }
        if (!assign(holder, 'Text', `\r${expected}`)) throw GROUP_STRICT_ERROR;
        return 'inserted';
      }
      return 'skipped';
    };
    const liveRangeForParagraph = async (
      paragraphIndex: number,
    ): Promise<{ range: unknown; text: string } | undefined> => {
      try {
        const paragraphRef = (item as (index: number) => unknown).call(
          paragraphs,
          paragraphIndex,
        );
        if (!isObjectLike(paragraphRef)) return undefined;
        let live = readLive(paragraphRef, 'Range');
        if (!isObjectLike(live)) {
          const snapshot = await maybeAwait(paragraphRef);
          live = readLive(snapshot, 'Range');
        }
        if (!isObjectLike(live)) return undefined;
        // A native Promise is only a transport wrapper (directOrResolved's
        // rule), not a writable proxy: resolve it to the underlying range so
        // guarded writes target a writable holder. A thenable-but-writable
        // bridge proxy is kept as-is.
        if (live instanceof Promise) {
          const resolvedLive = await maybeAwait(live);
          if (!isObjectLike(resolvedLive)) return undefined;
          live = resolvedLive;
        }
        const text = await readTextStrict(live);
        if (typeof text !== 'string') return undefined;
        return { range: live, text };
      } catch {
        return undefined;
      }
    };
    // 标题续行：本行以文种词结尾即标题结束；三行标题的中间行要求下一行
    // 也是续行且以文种词结尾（只读预读一段）。
    const continuesTitle = async (
      paragraphIndex: number,
      previous: string,
      text: string,
      continued: number,
    ): Promise<boolean> => {
      if (!isTitleContinuation(previous, text)) return false;
      if (endsWithDocumentType(text)) return true;
      if (continued !== 0) return false;
      const next = await liveRangeForParagraph(paragraphIndex + 1);
      return next !== undefined && isTitleContinuation(text, next.text) && endsWithDocumentType(next.text);
    };
    // 发文机关署名：紧接成文日期之上、中间无空段的 1～2 段。只读预读其后
    // 至多两段的文字；返回以该日期为准居中的右缩进（字），不是署名返回 undefined。
    const signatureIndentAhead = async (
      paragraphIndex: number,
      text: string,
    ): Promise<number | undefined> => {
      const next = await liveRangeForParagraph(paragraphIndex + 1);
      if (next === undefined) return undefined;
      if (isSignatureDateLine(next.text)) return signatureRightIndent(text, next.text);
      if (!isSignatureCandidate(next.text)) return undefined;
      const after = await liveRangeForParagraph(paragraphIndex + 2);
      return after !== undefined && isSignatureDateLine(after.text)
        ? signatureRightIndent(text, after.text) : undefined;
    };
    // 排空待合并队列的屏障 await 之后、单段写之前：捕获核对基线（进入等
    // 待前的原文与可读边界）。文字已成功变动的段以变动后已重新定位的快照
    // 为基线（rangeForRead 在空格删除成功后已切换到重定位范围）。
    const captureRelocateBaseline = async (
      source: unknown,
    ): Promise<{
      text: string;
      start: number | undefined;
      end: number | undefined;
    } | undefined> => {
      if (!isObjectLike(source)) return undefined;
      const text = await readTextStrict(source);
      if (text === undefined) return undefined;
      return {
        text,
        start: await readNumber(source, 'Start'),
        end: await readNumber(source, 'End'),
      };
    };
    // 从当前 Paragraphs.Item 重新定位并严格核对原文与边界：原文严格相等，
    // 基线可读的边界必须与新鲜读取严格相等；随后重新核对表格正信号——
    // 屏障 await 期间特殊段可能从非表格移入表格，进入等待前的旧检查不再
    // 有效，明确正信号一律不写。任何失效/变化/不可读都不写。返回值用
    // { range } 包装：async 函数裸 return thenable 会被 Promise 同化为解析
    // 值，await 后只剩无 Font/ParagraphFormat 的快照，丢掉 live 可写代理；
    // 包装对象保证 live Range 原样交给调用方。
    const relocateAfterPendingFlush = async (
      paragraphIndex: number,
      baseline: {
        text: string;
        start: number | undefined;
        end: number | undefined;
      },
    ): Promise<{ range: unknown } | undefined> => {
      const relocated = await liveRangeForParagraph(paragraphIndex);
      if (relocated === undefined) return undefined;
      const current = await readTextStrict(relocated.range);
      if (current === undefined || current !== baseline.text) return undefined;
      if (baseline.start !== undefined) {
        const startValue = await readNumber(relocated.range, 'Start');
        if (startValue !== baseline.start) return undefined;
      }
      if (baseline.end !== undefined) {
        const endValue = await readNumber(relocated.range, 'End');
        if (endValue !== baseline.end) return undefined;
      }
      // 屏障后表格信号复核：readTableSignal 明确 yes 即返回 undefined 不写；
      // unknown 不当作 yes（与已批准的逐段兼容规则一致，只拦明确正信号）。
      const structure = await readTableSignal(relocated.range);
      if (structure === 'yes' || structure === 'object') return undefined;
      return { range: relocated.range };
    };
    let consecutiveMiss = 0;
    let emptyPastCount = 0;
    let previousParagraphRef: unknown;
    let previousWalkText: string | undefined;
    let previousWalkStart: number | undefined;
    // 遍历开始前刚做过文首、落款、全角半角等文字处理：从这里起算“刚改过文字”。
    lastTextChangeAt = Date.now();
    // 编辑器换了文档对象：未写的待合并段一并放弃（此后不再写入），从其中最早的一段起算未套用。
    const stopForEditorReload = (index: number): void => {
      editorReloaded = true;
      reloadedAtParagraph = Math.min(index, ...pendingFormatRun.map(member => member.index),
        ...(lastGroupWrite !== undefined && Date.now() - lastGroupWrite.at <= 3000 ? [lastGroupWrite.index] : []));
      pendingFormatRun = [];
      pendingFormatChars = 0;
    };
    for (let index = 1; index <= SAFETY_CAP; index += 1) {
      assertBeforeDeadline();
      failStage = 'paragraph';
      failParagraph = index;
      let targeted = false;
      // 本段的样式写是否真的同步完成（单段路径）；入队待合并的段不在此
      // 处记账，由 flushPendingFormatRun 在实际写单段/组后准确记账。
      let countedForSync = false;
      let paragraphThrew = false;
      let strictAborted = false;
      let kind: ParagraphKind = 'body';
      try {
        if (editorDocumentReplaced()) {
          stopForEditorReload(index);
          break;
        }
        // Keep Item(i), paragraph.Range, and ActiveDocument.Range(start,end)
        // live until after all writes. Awaiting a WPS proxy first can turn its
        // Font/ParagraphFormat into an empty snapshot.
        let paragraphRef: unknown;
        try {
          paragraphRef = itemFn.call(paragraphs, index);
        } catch {
          // 抛错也算一次 miss（M8 §2：连续两次取不到才停），不能中断全文遍历。
          consecutiveMiss += 1;
          if (index >= reportedCount && consecutiveMiss >= 2) {
            await flushPendingFormatRun();
            break;
          }
          await flushPendingFormatRun();
          continue;
        }
        if (!isObjectLike(paragraphRef)) {
          consecutiveMiss += 1;
          if (index >= reportedCount && consecutiveMiss >= 2) {
            await flushPendingFormatRun();
            break;
          }
          await flushPendingFormatRun();
          continue;
        }
        consecutiveMiss = 0;
        if (
          reportedCount > 0 &&
          index > reportedCount &&
          paragraphRef === previousParagraphRef
        ) {
          await flushPendingFormatRun();
          break;
        }
        previousParagraphRef = paragraphRef;

        let liveRange = readLive(paragraphRef, 'Range');
        if (!isObjectLike(liveRange)) {
          const paragraphSnapshot = await maybeAwait(paragraphRef);
          liveRange = readLive(paragraphSnapshot, 'Range');
        }
        if (!isObjectLike(liveRange)) {
          await flushPendingFormatRun();
          continue;
        }
        // 表格内段落一概不改：字体/缩进/行距/对齐/空格/结构识别全部跳过，
        // 表格只走“适应页面宽度”（见 applyTableAutoFit）。documentTableCount
        // 缺失/0 时同样尊重桥内明确表格正信号（信号汇总规则见 readTableSignal）：
        // 在任何 Text 修改与格式写之前整段跳过，已知 yes 绝不落回逐段写。
        const tableSignal = await readTableSignal(liveRange);
        if (tableSignal === 'yes' || (tableSignal === 'unknown' && documentTableCount > 0 && await readIsInTable(liveRange))) {
          await flushPendingFormatRun();
          continue;
        }

        // Keep the live range for writes, but use a resolved range only when
        // the live proxy itself does not expose Text/Start/End.
        let rangeForRead: unknown = liveRange;
        const initialText = await readTextStrict(rangeForRead);
        let rangeText = initialText ?? '';
        // 2026-11-05/06 真机（320 段长文、修订开启）：后面的段落公开范围读作起止 0、
        // 文字为空（真正的空段也会读出段落标记）。旧逻辑当空段跳过、侧栏却报“已套用”。
        // 原因是编辑器中途换掉了内部文档对象（见 editorDocumentReplaced），不是排版未完：
        // 换了就停止写入并报告从哪段起未套用；没换就计入未能处理，不当空段、不等待。
        if (rangeText === '' && nativeBuildSupported) {
          if (editorDocumentReplaced()) {
            stopForEditorReload(index);
            break;
          }
          await flushPendingFormatRun();
          // 公开段数之后读到空：多为文末之后的空项（2026-11-06 真机：文末之后各项都读作空）。
          // 本 OA 段数偶有少计，连续两次才算到头；不计入未能处理。
          if (index > reportedCount) {
            emptyPastCount += 1;
            if (emptyPastCount >= 2) break;
            continue;
          }
          const deleted = initialText === '' && await fullyDeletedParagraph(rangeForRead);
          if (editorDocumentReplaced()) {
            stopForEditorReload(index);
            break;
          }
          if (!deleted) unreadParagraphs += 1;
          continue;
        }
        emptyPastCount = 0;
        if (index >= reportedCount - 2 && (await rangeBeyondDocument(rangeForRead))) {
          await flushPendingFormatRun();
          break;
        }
        let prefix = readPrefix(rangeText);
        const walkStart = parseNumber(readLive(rangeForRead, 'Start'));
        if (reportedCount > 0 && index > reportedCount) {
          if (
            previousWalkText === rangeText &&
            previousWalkStart === walkStart
          ) {
            await flushPendingFormatRun();
            break;
          }
        }
        previousWalkText = rangeText;
        previousWalkStart = walkStart;
        if (prefix.length === 0) {
          try {
            const resolvedRange = await maybeAwait(liveRange);
            if (isObjectLike(resolvedRange) && resolvedRange !== liveRange) {
              rangeForRead = resolvedRange;
              rangeText = await readText(rangeForRead);
              prefix = readPrefix(rangeText);
            }
          } catch {
            // The live holder remains the only safe write candidate.
          }
        }
        // A fixed 28 pt line can clip an inline picture. Do not touch any
        // text or formatting in this paragraph or batch its two neighbours.
        if (tableSignal === 'object' || hasInlineObject(rangeText)) {
          await flushPendingFormatRun();
          objectParagraphs++;
          attachmentList = false;
          attachmentNext = undefined;
          lastParagraphWasEmpty = false;
          pendingRecipientSkipText = undefined;
          continue;
        }
        const marker = nativeBuildSupported && markerOnly(rangeText);
        if (prefix.length === 0 || marker) {
          lastParagraphWasEmpty = true;
          attachmentList = false;
          if (marker) attachmentNext = undefined;
          const baseline = await captureRelocateBaseline(rangeForRead);
          await flushPendingFormatRun();
          await flushFormatBatch();
          if (baseline) {
            const fresh = await relocateAfterPendingFlush(index, baseline);
            if (fresh) {
              const result = await completeNativeParagraphFormat(fresh.range, emptyStyleWriteResult(), true);
              if (result.lineSpacing.success && lastNativeFormatIssued) targetedSinceSync += 1;
            }
          }
          continue;
        }
        if (
          pendingRecipientSkipText !== undefined &&
          isRecipientLine(rangeText) &&
          normalizeRecipientLineText(rangeText) === pendingRecipientSkipText
        ) {
          // 只跳过插入空段后重新出现的那一个主送段，其他冒号正文照常套用。
          lastParagraphWasEmpty = false;
          pendingRecipientSkipText = undefined;
          await flushPendingFormatRun();
          continue;
        }
        const numbering = await readNumberingSettled(rangeForRead, rangeText);
        if (numbering.state === 'unknown') {
          if (await rangeBeyondDocument(rangeForRead)) {
            await flushPendingFormatRun();
            break;
          }
          skipNumbering(index);
          lastParagraphWasEmpty = false;
          await flushPendingFormatRun();
          continue;
        }
        if (numbering.state === 'numbered') numberingCounts.recognized += 1;
        const missingBlankBefore = !lastParagraphWasEmpty;
        lastParagraphWasEmpty = false;
        targeted = true;
        applied += 1;
        counts.total += 1;

        // 备用 Range 延迟化：普通完整覆盖段不读 End、不构造 docRange。只在
        // 清除可见空格需要 Start 时先读；样式覆盖不足时再由 ensureDocRange
        // 从当前范围现读现建，文字改变后由重定位更新来源，旧 offset 与旧
        // 代理一律不复用（M8 §4）。
        let paragraphStart: number | undefined;
        if (hasLeadingVisibleSpaces(rangeText)) {
          const startValue = await readNumber(rangeForRead, 'Start');
          paragraphStart =
            startValue !== undefined && startValue >= 0
              ? Math.floor(startValue)
              : undefined;
        }
        let docRangeSource: unknown = rangeForRead;
        let docRange: unknown;
        const ensureDocRange = async (): Promise<unknown> => {
          if (docRange !== undefined) return docRange;
          if (docRangeSource === undefined) return undefined;
          const startValue = await readNumber(docRangeSource, 'Start');
          const endValue = await readNumber(docRangeSource, 'End');
          const rangeStart =
            startValue !== undefined && startValue >= 0
              ? Math.floor(startValue)
              : undefined;
          const rangeEnd =
            endValue !== undefined && endValue >= 0
              ? Math.floor(endValue)
              : undefined;
          if (rangeStart === undefined || rangeEnd === undefined) {
            return undefined;
          }
          docRange = buildDocumentRange(rangeStart, rangeEnd);
          return docRange;
        };

        const trimmedPrefix = prefix.trim();
        const ordinal = numbering.state === 'numbered' || isOrdinalPrefix(trimmedPrefix);
        // 成文日期 4 字；署名按其后的成文日期居中。其余段不写右缩进。
        let paragraphRightIndent: number | undefined;
        if (numbering.state === 'numbered') {
          kind = numbering.kind;
        } else if (!trimmedPrefix.startsWith('\u000f') && (attachmentList || (attachmentNext !== undefined && attachmentOrdinal(trimmedPrefix) === attachmentNext))
          && headingKindOf(trimmedPrefix) === 'h3') {
          kind = 'attachment';
        } else if (applied > 1 && /^附件[:：]/u.test(trimmedPrefix)) {
          kind = 'attachment';
        } else if (!titleDetected && !ordinal
          && !isSignatureDateLine(rangeText) && !isNoteLine(rangeText)
          && !isRecipientLine(rangeText) && !isClosingLine(rangeText)) {
          // In a standard OA document the first non-ordinal non-empty
          // paragraph is the document title. This does not depend on format
          // reads, which are unavailable on the current WebOffice bridge.
          kind = 'title';
          titleDetected = true;
          counts.title.detected += 1;
          recipientWindowOpen = true;
          lastTitleIndex = index;
          lastTitleText = rangeText;
        } else if (
          !ordinal &&
          index === lastTitleIndex + 1 &&
          titleContinuations < 2 &&
          await continuesTitle(index, lastTitleText, rangeText, titleContinuations)
        ) {
          // 标题回行分段：续行同样按公文标题套用，主送窗口保持打开。
          kind = 'title';
          titleContinuations += 1;
          lastTitleIndex = index;
          lastTitleText = rangeText;
        } else if (
          titleDetected &&
          recipientWindowOpen &&
          !ordinal &&
          isRecipientLine(rangeText)
        ) {
          recipientWindowOpen = false;
          kind = 'recipient';
          counts.recipient.detected += 1;
        } else if (isSignatureDateLine(rangeText)) {
          kind = 'date';
          paragraphRightIndent = 4;
        } else if (!ordinal && isNoteLine(rangeText)) {
          kind = 'note';
        } else if (!ordinal && applied > 1 && isTableCaption(rangeText)) {
          kind = 'caption';
        } else if (!ordinal && titleDetected && isSignatureCandidate(rangeText) &&
          (paragraphRightIndent = await signatureIndentAhead(index, rangeText)) !== undefined) {
          kind = 'signature';
        } else {
          kind = await classify(prefix, rangeForRead, !titleDetected);
          if (
            kind === 'body' &&
            !ordinal &&
            !titleDetected &&
            isObjectLike(docRange)
          ) {
            const documentKind = await classify(prefix, docRange, true);
            if (documentKind === 'title') kind = documentKind;
          }
          if (kind === 'title' && !titleDetected) {
            titleDetected = true;
            counts.title.detected += 1;
            recipientWindowOpen = true;
          }
        }
        attachmentList = kind === 'attachment' || /^附件[:：]/u.test(trimmedPrefix);
        attachmentNext = attachmentList ? nextAttachment(trimmedPrefix) : trimmedPrefix === '' ? attachmentNext : undefined;
        const paragraphHanging = kind === 'attachment'
          ? attachmentIndent(rangeText, /^附件[:：]/u.test(trimmedPrefix)) : undefined;
        failStage = 'leading-spaces';
        const leadingSpaceResult =
          kind === 'date' || numbering.state === 'numbered'
            ? 'none'
            : await clearLeadingSpaces(
                liveRange,
                rangeText,
                buildDocumentRange,
                paragraphStart,
                applicationCandidates,
                flushBeforeTextWrite,
              );
        failStage = 'paragraph';
        // 只删掉部分空格仍算未清理，但文字已经变了，与全部删除一样要重新定位。
        const leadingTextChanged = leadingSpaceResult === 'success' || leadingSpaceResult === 'partial';
        if (leadingTextChanged) lastTextChangeAt = Date.now();
        if (leadingSpaceResult !== 'none') {
          counts.leadingSpaces.matched += 1;
          if (leadingSpaceResult === 'success') {
            counts.leadingSpaces.success += 1;
          } else {
            counts.leadingSpaces.failed += 1;
          }
        }

        // M8：段落文本变化后旧 Range 不得复用——空格删除（含只删掉一部分）后
        // 沉降并重新定位；重新定位失败则本段跳过样式写入（不向失效 Range 写）。
        // 备用 Range 同步失效，改为从重定位后的当前范围延迟重建。
        let styleTarget: unknown = liveRange;
        if (leadingTextChanged) {
          const relocated = await liveRangeForParagraph(index);
          if (relocated === undefined) {
            // 重新定位失败：本段样式目标与全部回退来源一并彻底失效。
            styleTarget = undefined;
            rangeForRead = undefined;
            docRangeSource = undefined;
            docRange = undefined;
          } else {
            styleTarget = relocated.range;
            rangeForRead = relocated.range;
            docRangeSource = relocated.range;
            docRange = undefined;
          }
        }

        if (styleTarget !== undefined && (await nativeHeadingBold(styleTarget, kind)) === 'skipped') headingBoldSkipped += 1;
        if (styleTarget !== undefined && (await nativeCharacterReset(styleTarget)) === 'skipped') characterResetSkipped += 1;
        if (styleTarget !== undefined && (await nativeCharacterReset(styleTarget, COLOR_TARGETS)) === 'skipped') colorResetSkipped += 1;

        const writeCoverage = async (target: unknown): Promise<StyleWriteResult> => {
          // Recheck after flushing earlier paragraphs: numbering can change
          // without changing the text or its coordinates.
          const expected = leadingTextChanged || (kind === 'recipient' && missingBlankBefore)
            ? await readTextStrict(target) : rangeText;
          const fresh = expected === undefined ? { state: 'unknown' as const }
            : await readNumberingSettled(target, expected);
          if (expected === undefined || fresh.state === 'unknown' || (numbering.state === 'numbered'
            ? fresh.state !== 'numbered' || fresh.kind !== numbering.kind || fresh.label !== numbering.label
            : fresh.state === 'numbered')) {
            skipNumbering(index);
            return emptyStyleWriteResult();
          }
          const splitAt = headingSplitAt(kind, expected);
          const faceless = splitAt !== undefined;
          let next = await writeStyle(target, kind, false, 'all', faceless, paragraphHanging);
          if (
            rangeForRead !== target &&
            (!next.font || !next.paragraphFormat)
          ) {
            next = mergeStyleWriteResults(
              next,
              await writeStyle(rangeForRead, kind, false, 'all', faceless, paragraphHanging),
            );
          }
          let usedDocRange = false;
          if (!next.font || !next.paragraphFormat) {
            const backupRange = await ensureDocRange();
            if (isObjectLike(backupRange)) {
              const documentRangeForWrite = await maybeAwait(backupRange);
              if (isObjectLike(documentRangeForWrite)) {
                perf.fallbackPasses = bumpCount(perf.fallbackPasses);
                next = mergeStyleWriteResults(
                  next,
                  await writeStyle(documentRangeForWrite, kind, false, 'all', faceless, paragraphHanging),
                );
                usedDocRange = true;
              }
            }
          }
          // 段距单段补写：只要未走完整的文档级 Range 全量写，就把段距白名单
          // 经当前段的文档级 Range 再写一次（无条件；「接受但不落盘」在桥上
          // 无法识别，不能以接受结果跳过）。通道不可用即跳过，不失败关闭。
          if (!usedDocRange) {
            const backupRange = await ensureDocRange();
            if (isObjectLike(backupRange)) {
              const documentRangeForWrite = await maybeAwait(backupRange);
              if (isObjectLike(documentRangeForWrite)) {
                perf.fallbackPasses = bumpCount(perf.fallbackPasses);
                const spacingOk = await writeSpacingWhitelist(documentRangeForWrite);
                next = { ...next, spacing: next.spacing || spacingOk };
              }
            }
          }
          const completed = await completeNativeParagraphFormat(target, next, false, paragraphRightIndent, paragraphHanging);
          if (splitAt !== undefined && !(await writeHeadingSpans(target, expected, splitAt, kind))) {
            headingSpansSkipped += 1;
            return { ...completed, font: false };
          }
          return completed;
        };

        let coverage: StyleWriteResult;
        if (kind === 'recipient' && missingBlankBefore) {
          // 主送插空段也是 Text 写：先排空待合并正文与未同步批次。
          await flushPendingFormatRun();
          // 插入空段前若已重新定位，用新 Range 写（旧 Range 的偏移已失效）。
          failStage = 'recipient-blank';
          const prevBefore = index > 1 ? await liveRangeForParagraph(index - 1) : undefined;
          const nextBefore = await liveRangeForParagraph(index + 1);
          // Use the classified text, never a newly observed recipient or an invalidated Range.
          const expectedRecipient = leadingTextChanged ? rangeText.replace(LEADING_SPACE_SPAN, '') : rangeText;
          const blankInsert = styleTarget === undefined || (index > 1 && prevBefore === undefined)
            ? 'skipped' : await prependCarriageReturn(styleTarget, expectedRecipient);
          if (blankInsert === 'inserted') {
            lastTextChangeAt = Date.now();
            await waitForEngineSettle(applicationCandidates);
            const atIndex = await liveRangeForParagraph(index);
            const atNext = await liveRangeForParagraph(index + 1);
            const prevAfter = prevBefore !== undefined ? await liveRangeForParagraph(index - 1) : undefined;
            const prevOk = prevBefore === undefined || (prevAfter !== undefined && prevAfter.text === prevBefore.text);
            const nextAfterSplit = await liveRangeForParagraph(index + 2);
            const splitOk = prevOk
              && atIndex !== undefined && (atIndex.text === '\r' || atIndex.text === '')
              && atNext !== undefined && atNext.text === expectedRecipient
              && (nextBefore === undefined
                ? nextAfterSplit === undefined
                : nextAfterSplit !== undefined && nextAfterSplit.text === nextBefore.text);
            // Non-native public-API bridges may update Range.Text in place without
            // splitting Paragraphs.Item; verified native builds always require splitOk.
            const inPlaceOk = nativeInitialHost === undefined && prevOk
              && atIndex !== undefined && atIndex.text === `\r${expectedRecipient}`
              && (nextBefore === undefined
                ? atNext === undefined
                : atNext !== undefined && atNext.text === nextBefore.text);
            if (splitOk) {
              pendingRecipientSkipText = normalizeRecipientLineText(expectedRecipient);
              await completeNativeParagraphFormat(atIndex.range, emptyStyleWriteResult(), true);
              if (await readTextStrict(atNext.range) !== expectedRecipient) throw GROUP_STRICT_ERROR;
              rangeForRead = atNext.range;
              docRangeSource = atNext.range;
              docRange = undefined;
              failStage = 'paragraph';
              coverage = await writeCoverage(atNext.range);
              countedForSync = true;
            } else if (inPlaceOk) {
              if (await readTextStrict(atIndex.range) !== atIndex.text) throw GROUP_STRICT_ERROR;
              rangeForRead = atIndex.range;
              docRangeSource = atIndex.range;
              docRange = undefined;
              failStage = 'paragraph';
              coverage = await writeCoverage(atIndex.range);
              countedForSync = true;
            } else {
              throw GROUP_STRICT_ERROR;
            }
          } else {
            const currentRecipient = blankInsert === 'already' ? await liveRangeForParagraph(index) : undefined;
            if (currentRecipient !== undefined && currentRecipient.text === expectedRecipient) {
              rangeForRead = currentRecipient.range;
              docRangeSource = currentRecipient.range;
              docRange = undefined;
              failStage = 'paragraph';
              coverage = await writeCoverage(currentRecipient.range);
              countedForSync = true;
            } else {
              titleGapSkipped = true;
              rangeForRead = undefined;
              docRangeSource = undefined;
              docRange = undefined;
              coverage = emptyStyleWriteResult();
            }
          }
        } else if (styleTarget === undefined) {
          // 空格已删除但重新定位失败：失败关闭，不再向失效 Range 写样式。
          await flushPendingFormatRun();
          coverage = emptyStyleWriteResult();
        } else if (
          // 主送、署名与附注逐段写：署名右缩进因段而异，只走单段原生补写。
          (kind === 'body' || (nativeBuildSupported && nativeInitialHost !== undefined &&
            kind !== 'recipient' && kind !== 'signature' && kind !== 'note')) &&
          leadingSpaceResult === 'none' &&
          // 三级标题要加粗、标题与正文同段要分段写字体：都逐段写，不入组。
          // 附件说明按段写悬挂缩进，也不入组。
          kind !== 'h3' && kind !== 'attachment' && kind !== 'caption' && headingSplitAt(kind, rangeText) === undefined &&
          isRegularParagraphRawText(rangeText) &&
          // 超长单段（>8192）不入待合并队列：原样走逐段路径，严格兑现
          // 组原文总长度上限。
          rangeText.length <= GROUP_CHARS_CAP
        ) {
          // 合并候选：入队待合并正文（有界），不在本段立即写样式。
          const join = await groupJoinCandidate(index, styleTarget, rangeText, kind, numbering);
          if (join.action === 'join') {
            if (
              pendingFormatRun.length >= GROUP_MEMBER_CAP ||
              pendingFormatChars + rangeText.length > GROUP_CHARS_CAP
            ) {
              await flushPendingFormatRun();
            }
            pendingFormatRun.push(join.member);
            pendingFormatChars += rangeText.length;
            coverage = emptyStyleWriteResult();
            // 满组即处理：不缓存全文，队列始终有界。
            if (
              pendingFormatRun.length >= GROUP_MEMBER_CAP ||
              pendingFormatChars >= GROUP_CHARS_CAP
            ) {
              await flushPendingFormatRun();
            }
          } else if (join.action === 'tableYes') {
            // 段内等待期间出现明确表格正信号：整段跳过，绝不落回逐段写表格。
            await flushPendingFormatRun();
            targeted = false;
            applied -= 1;
            counts.total -= 1;
            coverage = emptyStyleWriteResult();
          } else {
            // 不能并入：先排空既有队列，再走逐段写路径。排空含屏障 await，
            // 期间宿主可能改动文字/位移：队列非空时写前重新定位并核对进入
            // 等待前的原文与边界，失效不写。
            const flushedPending = pendingFormatRun.length > 0;
            const baseline = flushedPending
              ? await captureRelocateBaseline(rangeForRead)
              : undefined;
            await flushPendingFormatRun();
            if (flushedPending) {
              const freshTarget =
                baseline === undefined
                  ? undefined
                  : await relocateAfterPendingFlush(index, baseline);
              if (freshTarget === undefined) {
                styleTarget = undefined;
                rangeForRead = undefined;
                docRangeSource = undefined;
                docRange = undefined;
              } else {
                styleTarget = freshTarget.range;
                rangeForRead = freshTarget.range;
                docRangeSource = freshTarget.range;
                docRange = undefined;
              }
            }
            coverage =
              styleTarget === undefined
                ? emptyStyleWriteResult()
                : await writeCoverage(styleTarget);
            countedForSync = styleTarget !== undefined;
          }
        } else {
          // 非 body（标题/主送/日期/四级标题）或需要文字修改的段：先排空
          // 待合并队列再写，绝不跨保护边界组写。排空含屏障 await，期间宿主
          // 可能改动文字/位移：队列非空时写前重新定位并核对进入等待前的
          // 原文与边界（文字已成功变动的段以变动后已重新定位的快照为准），
          // 失效不写。
          const flushedPending = pendingFormatRun.length > 0;
          const baseline = flushedPending
            ? await captureRelocateBaseline(rangeForRead)
            : undefined;
          await flushPendingFormatRun();
          if (kind === 'recipient') {
            // 主送不与正文共用在途批次：写主送样式前先排空正文批次
            //（插空段路径的排空由 Text 写前屏障完成）。
            await flushFormatBatch();
          }
          if (flushedPending) {
            const freshTarget =
              baseline === undefined
                ? undefined
                : await relocateAfterPendingFlush(index, baseline);
            if (freshTarget === undefined) {
              styleTarget = undefined;
              rangeForRead = undefined;
              docRangeSource = undefined;
              docRange = undefined;
            } else {
              styleTarget = freshTarget.range;
              rangeForRead = freshTarget.range;
              docRangeSource = freshTarget.range;
              docRange = undefined;
            }
          }
          coverage =
            styleTarget === undefined
              ? emptyStyleWriteResult()
              : await writeCoverage(styleTarget);
          countedForSync = styleTarget !== undefined;
        }

        recordCounts(counts, coverage);
      } catch (error) {
        // A single paragraph failure never aborts the bounded batch; the
        // pending format batch is flushed below so no boundary carries
        // unsynced writes.
        paragraphThrew = true;
        if (error === GROUP_STRICT_ERROR || error === DEADLINE_ERROR || isExpired()) {
          // 组写或严格原生写已开始但必要字段/命令失败：立刻丢弃未落盘的待合并正文、
          // 不逐段重放、不继续写后续段，按既有 apply-failed 失败关闭（页面锁定）。
          strictAborted = true;
          pendingFormatRun.length = 0;
          pendingFormatChars = 0;
          return applyFailed(error === GROUP_STRICT_ERROR ? error : DEADLINE_ERROR);
        }
      } finally {
        // 只有实际完成单段写的段才计入批次；入队待合并的段由
        // flushPendingFormatRun 在实际写单段/组后准确记账。
        if (targeted && countedForSync) targetedSinceSync += 1;
        if (paragraphThrew && !strictAborted) {
          // 异常路径不得遗留待合并正文（严格失败时已清空队列，严禁再触发任何写入）。
          await flushPendingFormatRun();
        }
        // 主送计入后立即排空：主送不并入正文 3 段批次，已同步的主送也不
        // 会把计数带入下一批（否则主送之后正文只 2 段就提前同步）。异常、
        // 跳过边界（非 targeted 段）和每 STYLE_SYNC_EVERY 个纯格式段同样
        // 必须排空，异常路径也不会遗留主送待写；文字写路径已在写前屏障
        // 中排空。待合并正文在途时不按 3 段计数提前 flush，由屏障统一
        // 排空（防止每 3 段就拆散在途组）。
        if (
          !strictAborted &&
          (paragraphThrew ||
            !targeted ||
            kind === 'recipient' ||
            (pendingFormatRun.length === 0 && targetedSinceSync >= STYLE_SYNC_EVERY))
        ) {
          await flushFormatBatch();
        }
      }
    }
    // 遍历结束：先排空待合并正文（组写或逐段回退，内部含屏障），再排空
    // 可能残余的格式批次。closePending 抛出组写严格失败标记时由外层
    // catch 按既有 apply-failed 关闭。
    failStage = 'finish';
    await flushPendingFormatRun();
    await flushFormatBatch();

    // Settles the engine, then waits up to 3 s for the editor's command queue and blocking lock to clear.
    const waitForEditorIdle = async (): Promise<void> => {
      await waitForEngineSettle(applicationCandidates);
      const host = nativeInitialHost;
      const apiRef = host?.data.api;
      const hasCommands = apiRef ? readLive(apiRef, 'hasCommands') : undefined;
      const hasBlocking = apiRef ? readLive(apiRef, 'hasBlocking') : undefined;
      for (let waited = 0; waited < 3000 && (typeof hasCommands === 'function' || typeof hasBlocking === 'function'); waited += 50) {
        try {
          const busy = (typeof hasCommands === 'function' && hasCommands.call(apiRef) === true)
            || (typeof hasBlocking === 'function' && hasBlocking.call(apiRef) === true);
          if (!busy) break;
        } catch { break; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    // 自动编号段的行距（2.1.67，2026-11-04 test 公文实测）：首次套用改了编号段
    // 的缩进后，编辑器按编号重排会把这些段的行距清回未设置（写入时已核对为固定
    // 28 磅，排版稳定后读回为空）。排版稳定后读原生段落属性，对行距不是固定
    // 28 磅、无隐藏修订的普通编号段经已核对的行距命令（opType 13，与空段同一
    // 路径）补写；写前写后核对文字与字符格式不变、写后核对行距，不符即锁定。
    const refixNumberedLineSpacing = async (): Promise<void> => {
      if (!nativeBuildSupported || !numberingBuildSupported || !nativeInitialHost || !nativeInitialDoc) return;
      const app = nativeInitialHost, doc = nativeInitialDoc;
      let executor: NativeSpacingHost['view']['uilManager']['editHandler']['cmdExecutor'];
      let exec: unknown;
      try {
        executor = app.view.uilManager.editHandler.cmdExecutor;
        exec = executor.exec;
        if (typeof exec !== 'function') return;
      } catch { return; }
      try {
        const listed = doc.getDataLogic('final').collectPapxs(0, doc.getMainTextLength())
          .some(p => { const id = nativeValue(p.prop, 'list_id'); return id !== undefined && id !== -1; });
        if (!listed) return;
      } catch { return; }
      await waitForEngineSettle(applicationCandidates);
      const editable = (): boolean =>
        nativeEditableContext()
        && app.view.uilManager.editHandler.cmdExecutor === executor
        && executor.exec === exec;
      const fixed = (prop: NativeParagraph['prop']): boolean => {
        const line = nativeValue(prop, 'line_spacing');
        return readLive(line, 'rule') === 'exact' && readLive(line, 'value') === 560;
      };
      // Character runs of the paragraph: the command must leave them untouched.
      const charSnapshot = (logic: NativeLogic, pos: number, len: number): string | undefined => {
        const collect = readLive(logic, 'collectChpxs');
        if (typeof collect !== 'function') return undefined;
        const runs: unknown = collect.call(logic, pos, len);
        return Array.isArray(runs) && runs.length > 0
          ? JSON.stringify(runs, (key, value: unknown) => key === 'mixMarks' ? undefined : value) : undefined;
      };
      let targets: { pos: number; len: number; text: string; chars: string }[];
      try {
        const logic = doc.getDataLogic('final');
        const prime = readLive(logic.specHidden, 'prime') as { getText: (p: number, l: number) => string };
        targets = [];
        for (const p of logic.collectPapxs(0, doc.getMainTextLength())) {
          const id = nativeValue(p.prop, 'list_id');
          if (id === undefined || id === -1 || fixed(p.prop)) continue;
          // Only numbering the paragraph pass recognized as a heading label (same engine check).
          const service = (app as NumberingHost).data.autonum;
          if (service?.doc !== doc || service.dataLogic !== logic) continue;
          const node = service.getAutoNumNodeByPos(p.pos);
          if (!node || node.isVirtual || node.pos !== p.pos || node.end !== p.pos + p.len || node.rawListId !== id
            || node.level !== nativeValue(p.prop, 'list_level') || fromLabel(service.formatAutoNumNode(node)).state !== 'numbered') continue;
          const text = logic.specHidden.getText(p.pos, p.len).text;
          if ((nativeValue(p.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(p.prop, 'para_type') ?? 0) !== 0
            || p.prop.table_row !== undefined || !text.endsWith('\r') || text.slice(0, -1).includes('\r')
            || hasInlineObject(text) || text.trim() === '' || prime.getText(p.pos, p.len) !== text || p.len > 8192) continue;
          const chars = charSnapshot(logic, p.pos, p.len);
          if (chars === undefined) continue;
          targets.push({ pos: p.pos, len: p.len, text, chars });
          if (targets.length > 200) return;
        }
      } catch { return; }
      const send = exec as (command: unknown) => unknown;
      let wrote = false;
      for (const target of targets) {
        const current = (): NativeParagraph | undefined => {
          const logic = doc.getDataLogic('final');
          const prime = readLive(logic.specHidden, 'prime');
          const getRaw = readLive(prime, 'getText');
          const p = logic.collectPapxs(target.pos, 1)[0];
          return p !== undefined && p.good === true && p.pos === target.pos && p.len === target.len
            && (nativeValue(p.prop, 'nest_level') ?? 0) === 0 && (nativeValue(p.prop, 'para_type') ?? 0) === 0
            && p.prop.table_row === undefined
            && typeof getRaw === 'function' && getRaw.call(prime, target.pos, target.len) === target.text
            && logic.specHidden.getText(target.pos, target.len).text === target.text
            && charSnapshot(logic, target.pos, target.len) === target.chars ? p : undefined;
        };
        if (!editable() || !inNativeMainBody(target.pos, target.pos + target.len)
          || !hasNoNativeControls(target.pos, target.len) || current() === undefined) continue;
        assertBeforeMutation();
        wrote = true;
        if (send.call(executor, { name: 'formatOp', param: { pos: target.pos, len: target.len, opType: 13,
          rule: 4, value: 28, unit: 0, rgs: [{ pos: target.pos, len: target.len }] } }) !== true) throw GROUP_STRICT_ERROR;
        const after = current();
        if (after === undefined || !fixed(after.prop)) throw GROUP_STRICT_ERROR;
      }
      // Later steps (table fit) need an editor with no pending commands.
      if (wrote) await waitForEditorIdle();
    };
    // 附件说明对齐（2.1.67，用户 2026-11-03 要求）：“附件：1.×××”第一行可能被
    // 编辑器压缩标点（实测冒号由 16 磅压到 13.1 磅），按字数算的缩进会让“2.”
    // 与“1.”、回行与附件名称首字差约 0.2 字。已核对构建在格式写完、排版稳定后
    // 读该行的实际排版位置（编辑器版面数据，只读），按“1.”与名称首字的实际
    // 位置重设“附件：”段与其后“N.”段的左缩进和首行缩进（只改段落属性）。
    // 含隐藏修订的行核对原始文本和字符运行。新版允许跳过已删除的前置空段，
    // 命令仅指向后面的可见附件行，其他跨段情形仍保留按字数的缩进。
    const alignAttachments = async (): Promise<void> => {
      if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return;
      const app = nativeInitialHost, doc = nativeInitialDoc;
      let editor: NativeSpacingHost['view']['uilManager']['editHandler'];
      let executor: NativeSpacingHost['view']['uilManager']['editHandler']['cmdExecutor'];
      let exec: unknown;
      const editable = (): boolean =>
        nativeEditableContext()
        && app.view.uilManager.editHandler === editor
        && editor.cmdExecutor === executor
        && executor.exec === exec
        && typeof exec === 'function';
      const hasNoControls = hasNoNativeControls;
      const preservation = (logic: NativeLogic, start: number, len: number, deletedPrefix = 0): string | undefined => {
        try {
          const end = start + len;
          const prime = readLive(logic.specHidden, 'prime');
          const getText = readLive(prime, 'getText'), collect = readLive(logic, 'collectChpxs');
          if (typeof getText !== 'function' || typeof collect !== 'function') return undefined;
          const raw: unknown = getText.call(prime, start, len);
          const chars: unknown = collect.call(logic, start, len);
          if (typeof raw !== 'string' || raw.length !== len || !raw.endsWith('\r') || raw.slice(deletedPrefix, -1).includes('\r')
            || !Array.isArray(chars) || !chars.length || chars.length > 10000) return undefined;
          let position = start;
          for (const c of chars as NativeParagraph[]) {
            if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len)
              || c.len <= 0 || c.pos + c.len > end || !c.prop) return undefined;
            position += c.len;
          }
          if (position !== end) return undefined;
          const snapshot = JSON.stringify([raw, chars], (key, value: unknown) => key === 'mixMarks' ? undefined : value);
          return snapshot.length <= 1_000_000 ? snapshot : undefined;
        } catch { return undefined; }
      };
      interface AttachmentEntry { pos: number; len: number; text: string; hidden: boolean; mergedBreak: boolean }
      interface Block { lead: AttachmentEntry; items: AttachmentEntry[] }
      const blocks = (): Block[] | undefined => {
        try {
          const logic = doc.getDataLogic('final');
          const all = logic.collectPapxs(0, doc.getMainTextLength());
          const prime = readLive(logic.specHidden, 'prime') as { getText: (p: number, l: number) => string };
          const found: Block[] = [];
          let current: Block | undefined;
          // Same list rule as the paragraph pass: across blank lines only the next number continues.
          let next: number | undefined;
          let gap = false;
          for (const p of all) {
            const topLevel = (nativeValue(p.prop, 'nest_level') ?? 0) === 0 && (nativeValue(p.prop, 'para_type') ?? 0) === 0
              && p.prop.table_row === undefined;
            const text = logic.specHidden.getText(p.pos, p.len).text;
            // 整段删除修订（无可见字符与段标）不打断附件列表，与逐段遍历及实时检查一致。
            if (topLevel && text === '') continue;
            const raw = prime.getText(p.pos, p.len);
            const body = topLevel && typeof raw === 'string' && !hasInlineObject(raw) && !hasInlineObject(text)
              && text.endsWith('\r') && !text.slice(0, -1).includes('\r');
            const hidden = raw !== text;
            // 删掉附件之间的空行后，被删的段落标记 `\r` 并入下一行（2026-11-06 真机）：底层跨两个段落，不写。
            const mergedBreak = typeof raw !== 'string' || !raw.endsWith('\r') || raw.slice(0, -1).includes('\r');
            const line = text.replace(/\r$/u, '').trim();
            if (body && !mergedBreak && /^附件[:：]\s*[0-9０-９]+[.．](?![0-9０-９])/u.test(line)) {
              current = { lead: { pos: p.pos, len: p.len, text, hidden, mergedBreak: false }, items: [] };
              found.push(current);
              next = attachmentOrdinal(line.replace(/^附件[:：]\s*/u, ''));
              if (next !== undefined) next += 1;
              gap = false;
            } else if (current && body && /^[0-9０-９]+[.．](?![0-9０-９])/u.test(line) && (!gap || attachmentOrdinal(line) === next)) {
              // 保留同组次序。下方逐行检查隐藏段标是否仅来自前置空行，再决定可写区间。
              current.items.push({ pos: p.pos, len: p.len, text, hidden, mergedBreak });
              next = (attachmentOrdinal(line) ?? 0) + 1;
              gap = false;
            } else if (current && body && line === '') gap = true;
            else current = undefined;
          }
          return found;
        } catch { return undefined; }
      };
      const leadRawOffsets = (entry: AttachmentEntry): readonly number[] | undefined => {
        if (!entry.hidden) return Array.from({ length: entry.text.length }, (_, i) => i);
        const chars = nativeVisibleChars(entry.pos, entry.pos + entry.len, entry.text);
        return chars !== undefined && chars.length === entry.text.length ? chars.map(c => c.at - entry.pos) : undefined;
      };
      // Distance (twips) of each laid-out character of the first line from the text left edge.
      const firstLineX = (pos: number, len: number): number[] | undefined => {
        try {
          const typo = readLive(app.data, 'typoinfo');
          const collect = readLive(typo, 'collectTextLines');
          if (typeof collect !== 'function') return undefined;
          const lines = collect.call(typo, { begin: pos, end: pos + len }) as unknown;
          const groups = Array.isArray(lines) ? readLive(lines[0], 'glyphGroupInfos') : undefined;
          if (!Array.isArray(groups)) return undefined;
          const xs: number[] = [];
          for (const group of groups) {
            let x = readLive(group, 'x');
            const widths = readLive(group, 'widths') as ArrayLike<number> | undefined;
            if (typeof x !== 'number' || !Number.isFinite(x) || widths === undefined || typeof widths.length !== 'number') return undefined;
            for (let k = 0; k < widths.length; k += 1) {
              const w = widths[k];
              if (typeof w !== 'number' || !Number.isFinite(w) || w < 0) return undefined;
              xs.push(Math.round(x * 15));
              x += w;
            }
          }
          return xs;
        } catch { return undefined; }
      };
      const found = blocks();
      if (found === undefined || found.length === 0) return;
      try {
        editor = app.view.uilManager.editHandler;
        executor = editor.cmdExecutor;
        exec = executor.exec;
        if (typeof exec !== 'function') return;
      } catch { return; }
      const send = exec as (command: unknown) => unknown;
      await waitForEngineSettle(applicationCandidates);
      let wrote = false;
      for (const block of found) {
        const leadLine = block.lead.text.replace(/\r$/u, '');
        const lead = leadLine.length - leadLine.trimStart().length;
        const afterColon = leadLine.slice(lead).replace(/^附件[:：]\s*/u, '');
        const ordinalAt = leadLine.length - afterColon.length;
        const ordinal = /^[0-9０-９]+[.．]/u.exec(afterColon)?.[0] ?? '';
        const offsets = ordinal !== '' ? leadRawOffsets(block.lead) : undefined;
        const rawStartAt = offsets?.[lead], rawOrdinalAt = offsets?.[ordinalAt], rawNameAt = offsets?.[ordinalAt + ordinal.length];
        let rawLead: unknown;
        try {
          const prime = readLive(doc.getDataLogic('final').specHidden, 'prime') as { getText: (p: number, l: number) => string };
          rawLead = prime.getText(block.lead.pos, block.lead.len);
        } catch { rawLead = undefined; }
        const hasSurrogateRaw = (value: string): boolean => {
          for (let i = 0; i < value.length; i += 1) {
            const code = value.charCodeAt(i);
            if (code >= 0xd800 && code <= 0xdfff) return true;
          }
          return false;
        };
        if (typeof rawLead !== 'string' || rawLead.length !== block.lead.len
          || rawStartAt === undefined || rawOrdinalAt === undefined || rawNameAt === undefined
          || hasSurrogateRaw(rawLead.slice(0, rawNameAt))) continue;
        const xs = firstLineX(block.lead.pos, block.lead.len);
        const start = xs?.[rawStartAt], ordinalX = xs?.[rawOrdinalAt], nameX = xs?.[rawNameAt];
        if (start === undefined || ordinalX === undefined || nameX === undefined || !(start < ordinalX && ordinalX < nameX)
          || nameX > 6400) continue;
        const perUnit = (nameX - ordinalX) / lineWidth(ordinal);
        const targets = [{ ...block.lead, left: nameX, first: start - nameX },
          ...block.items.map(item => {
            const own = /^[0-9０-９]+[.．]/u.exec(item.text.trim())?.[0] ?? '';
            const left = Math.round(ordinalX + perUnit * lineWidth(own));
            return { ...item, left, first: ordinalX - left };
          })];
        for (const target of targets) {
          const matches = (): boolean => {
            const p = doc.getDataLogic('final').collectPapxs(target.pos, 1)[0];
            return p !== undefined && p.pos === target.pos && p.len === target.len
              && nativeValue(p.prop, 'left_indent_chars') === 0 && nativeValue(p.prop, 'first_line_indent_chars') === 0
              && nativeValue(p.prop, 'left_indent_abs') === target.left && nativeValue(p.prop, 'first_line_indent_abs') === target.first;
          };
          if (matches()) continue;
          const logic = doc.getDataLogic('final');
          const prefix = target.len - target.text.length;
          const deletedBlanks = (): boolean => {
            if (!target.mergedBreak) return true;
            if (!upgradedLayout || !target.hidden || prefix < 1 || prefix > 3 || !Number.isSafeInteger(prefix)
              || !target.text.endsWith('\r') || target.text.slice(0, -1).includes('\r')) return false;
            const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
            const final = readLive(utils, 'isRevisionHiddenMode');
            if (typeof final !== 'function' || final.call(utils) !== true) return false;
            const prime = readLive(logic.specHidden, 'prime');
            const get = readLive(prime, 'getText');
            if (typeof get !== 'function' || get.call(prime, target.pos, target.len) !== '\r'.repeat(prefix) + target.text
              || logic.specHidden.getText(target.pos, prefix).text !== '') return false;
            const chars = nativeVisibleChars(target.pos, target.pos + target.len, target.text);
            return chars !== undefined && chars.every((c, i) => c.at === target.pos + prefix + i);
          };
          const skip = target.mergedBreak ? prefix : 0;
          const pos = target.pos + skip, len = target.len - skip;
          const safeTarget = (): boolean => {
            if (!editable() || !inNativeMainBody(target.pos, target.pos + target.len) ||
              !hasNoControls(target.pos, target.len) || doc.getDataLogic('final') !== logic) return false;
            const p = logic.collectPapxs(target.pos, 1)[0];
            return p?.good === true && p.pos === target.pos && p.len === target.len &&
              (nativeValue(p.prop, 'nest_level') ?? 0) === 0 && (nativeValue(p.prop, 'para_type') ?? 0) === 0 &&
              p.prop.table_row == null && logic.specHidden.getText(target.pos, target.len).text === target.text && deletedBlanks();
          };
          if (!safeTarget()) {
            attachmentAlignSkipped += 1;
            continue;
          }
          const before = target.hidden ? preservation(logic, target.pos, target.len, skip) : undefined;
          if (target.hidden && before === undefined) { attachmentAlignSkipped += 1; continue; }
          assertBeforeMutation();
          wrote = true;
          for (const [opType, value] of [[101, target.left], [102, target.first]] as const) {
            if (!safeTarget()) throw GROUP_STRICT_ERROR;
            assertBeforeMutation();
            if (send.call(executor, { name: 'formatOp', param: { pos, len, opType, value: value / 20,
              unit: 0, rgs: [{ pos, len }] } }) !== true) throw GROUP_STRICT_ERROR;
            if (skip && (!safeTarget() || preservation(logic, target.pos, target.len, skip) !== before)) throw GROUP_STRICT_ERROR;
          }
          const afterLogic = doc.getDataLogic('final');
          if (!safeTarget() || !matches()
            || (before !== undefined && preservation(afterLogic, target.pos, target.len, skip) !== before)) {
            throw GROUP_STRICT_ERROR;
          }
        }
      }
      // The table step requires no pending editor commands: let these settle first.
      if (wrote) await waitForEditorIdle();
    };
    // 收尾各步按原文档对象读写：编辑器已换文档对象时一律不做（见 editorDocumentReplaced）。
    const reloadedNow = (): boolean => {
      if (!editorReloaded && editorDocumentReplaced()) editorReloaded = true;
      return editorReloaded;
    };
    failStage = 'attachment';
    failParagraph = 0;
    if (!reloadedNow()) await alignAttachments();
    failStage = 'table-fit';
    failParagraph = 0;
    if (!reloadedNow()) {
      // 表格适配要求无待处理命令与阻塞锁；无附件时 alignAttachments 不会写也不会等，
      // 此处统一等待前序段落格式命令排空后再进入表格适配（2026-12-02 实测 10 表全跳过）。
      if (documentTableCount > 0 && nativeBuildSupported) await waitForEditorIdle();
      if (!reloadedNow()) await applyTableAutoFit();
    }
    // Last: table fitting needs an editor without pending commands (实测补写在前会让表格适配跳过).
    failStage = 'numbered-line';
    failParagraph = 0;
    if (!reloadedNow()) await refixNumberedLineSpacing();
    if (stoppedForReadOnly) return applyFailed(GROUP_STRICT_ERROR);
    return {
      ok: true,
      applied,
      counts,
      summary: summarizeCounts(counts),
      performance: performanceSummary(),
    };
  } catch (error) {
    return applyFailed(error);
  }
}
