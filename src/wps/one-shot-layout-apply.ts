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
  | 'api-unsupported'
  | 'apply-failed'
  | 'target-ambiguous'
  // Background only: the editor now holds another document; nothing was injected.
  | 'target-changed'
  | 'inject-failed'
  | 'unknown';

export type LayoutApplyOutcome =
  | OneShotLayoutApplyOutcome
  | { ok: false; errorCode: OneShotLayoutApplyErrorCode };

/** Self-contained injected function. Keep free of module-scope references. */
export async function executeOneShotLayoutApply(
  tablePrefixes?: readonly string[],
  // 仅当已保存 docx 成功完整解析且段落前缀未截断时为 true（0 表格亦可）。
  // 该证据允许「桥内表格信号未知」的正文段参与连续正文合并；明确的桥内
  // 表格正信号始终禁止合并。缺省/非 true 一律按无证据处理（向后兼容）。
  tableScanComplete?: boolean,
  // Legacy wire argument, ignored since 2.1.24; global style writes are disabled.
  _styleSpacingNames?: readonly string[],
): Promise<LayoutApplyOutcome> {
  void _styleSpacingNames;
  // 已保存 docx 中表格单元格段的前缀（与检查同一数据源/同一种 24 字前缀）。
  // 前缀是检查链路现成的合并键；冲突面仅限「正文段与表格段前 24 字完全相同」，
  // 公文场景可忽略。空数组时回退到桥内 Information/Tables 探测。
  // 上限与 LAYOUT_PARAGRAPH_SAFETY_CAP 一致（self-contained 不可 import，硬编码同值）。
  const tablePrefixSet = new Set(
    (Array.isArray(tablePrefixes) ? tablePrefixes : []).slice(0, 10000),
  );
  const scanComplete = tableScanComplete === true;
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
  // 组写必要字段/命令失败时的唯一控制流标记：已开始组写后不逐段重放，
  // 由遍历按既有 apply-failed 失败关闭（页面锁定）。必须在函数内声明，
  // 保持注入函数 self-contained。
  const GROUP_STRICT_ERROR = { groupStrictFailure: true };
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

  // 序号标题：与实时检查、已保存检查同一组规则（全角/半角括号与数字，
  // 含百千零〇；“1.5亿元”这类小数开头不算三级标题）。
  const headingKindOf = (value: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined =>
    /^[零〇一二三四五六七八九十百千]+、/u.test(value) ? 'h1'
      : /^[（(][零〇一二三四五六七八九十百千]+[）)]/u.test(value) ? 'h2'
        : /^[0-9０-９]+[.．](?![0-9０-９])/u.test(value) ? 'h3'
          : /^[（(][0-9０-９]+[）)]/u.test(value) ? 'h4' : undefined;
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
  const roleLine = (value: string): string | undefined =>
    value.includes('\u0007') ? undefined : value.replace(/[\r\n]+/gu, ' ').trim();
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
  // 标题回行分段：上一行未以文种词结尾时，紧随的短行可能是续行。续行的
  // 最后一行必须以文种词结尾（见 continuesTitle），避免把标题后的短句当标题。
  const endsWithDocumentType = (value: string): boolean =>
    /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事)$/u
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
  const signatureRightIndent = (signature: string, date: string): number =>
    Math.max(0, Math.round((4 + (lineWidth(roleLine(date) ?? '') - lineWidth(roleLine(signature) ?? '')) / 2) * 100) / 100);

  type ParagraphKind = 'h1' | 'h2' | 'h3' | 'h4' | 'title' | 'recipient' | 'date' | 'signature' | 'note' | 'body';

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
      return { font: '黑体', size: 16, alignment: 'left', firstLineIndent: 2 };
    }
    if (kind === 'h2') {
      return {
        font: '楷体_GB2312',
        size: 16,
        alignment: 'left',
        firstLineIndent: 2,
      };
    }
    if (kind === 'recipient') {
      return {
        font: '仿宋_GB2312',
        size: 16,
        alignment: 'left',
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
    if (kind === 'note') {
      // 附注（联系人）：居左空二字。
      return { font: '仿宋_GB2312', size: 16, alignment: 'left', firstLineIndent: 2 };
    }
    return {
      font: '仿宋_GB2312',
      size: 16,
      alignment: kind === 'body' ? 'justify' : 'left',
      firstLineIndent: 2,
    };
  };

  // 组写中只有成文日期带固定右缩进（4 字）；署名逐段写，不入组。
  const groupRightIndent = (kind: ParagraphKind): number | undefined => kind === 'date' ? 4 : undefined;

  const assign = (holder: unknown, property: string, value: unknown): boolean => {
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
      if (!isObjectLike(holder)) return false;
      let method: unknown;
      try {
        method = (holder as Record<string, unknown>)[property];
      } catch {
        return false;
      }
      if (typeof method !== 'function') return false;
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
  const waitForEngineSettle = async (
    applicationCandidates: readonly unknown[],
  ): Promise<void> => {
    let owner: unknown;
    let method: unknown;
    for (const candidate of applicationCandidates) {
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
  const nativeBuildMatches = (): boolean => {
    try {
      const paths = new Set(performance.getEntriesByType('resource').map((entry) =>
        new URL(entry.name).pathname.split('/').pop(),
      ));
      return [
        'index-pc.e0da7130.chunk.zh-CN.js',
        'doc_application_pc.cb443fd7.chunk.zh-CN.js',
        'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js',
        'uilManager_pc.eecedca4.chunk.zh-CN.js',
      ].every((name) => paths.has(name));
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
  const nativeBuildSupported = scanComplete && nativeBuildMatches();
  const nativeRuntime = globalThis as { APP?: NativeSpacingHost };
  const nativeInitialHost = nativeRuntime.APP;
  const nativeInitialDoc = nativeInitialHost?.data?.doc;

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
    return (field: string): boolean => {
      try {
        if (nativeRuntime.APP !== app || app.data.doc !== doc || readLive(globalThis, 'WPSOpenApi') !== api) return false;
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
        if (position !== end) return false;
        const every = (key: string, value: unknown): boolean => ps.every(p => nativeValue(p.prop, key) === value);
        if (field === 'before' || field === 'after') return ps.every(p => nativeZeroSide(p.prop, field));
        if (field === 'indent') return every('first_line_indent_chars', style.firstLineIndent * 100)
          && (style.firstLineIndent !== 0 || every('first_line_indent_abs', 0));
        if (field === 'alignment') return every('horizontal_align_mode', { left: 1, center: 2, right: 3, justify: 4 }[style.alignment]);
        if (field === 'widow') return every('widow_control', false);
        if (field === 'line') return ps.every(p => {
          const line = nativeValue(p.prop, 'line_spacing');
          return readLive(line, 'rule') === 'exact' && readLive(line, 'value') === 560;
        });
        const collect = readLive(logic, 'collectChpxs');
        if (typeof collect !== 'function') return false;
        const chars: unknown = collect.call(logic, start, end - start);
        const utils = readLive(readLive(doc, 'viewSettings'), 'utils');
        const isHidden = readLive(utils, 'isRevisionHiddenChp');
        if (!Array.isArray(chars) || chars.length === 0 || chars.length > 10000 || typeof isHidden !== 'function') return false;
        const vector = readLive(readLive(readLive(doc, 'fonttable'), 'naked_fonts'), 'vector');
        let tested = 0; position = start;
        for (const c of chars as NativeParagraph[]) {
          if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len) || c.len < 1 || c.pos + c.len > end) return false;
          position += c.len;
          const hidden = !!isHidden.call(utils, c.prop);
          if (hidden || !logic.specHidden.getText(c.pos, c.len).text.trim()) continue;
          tested++;
          if (field === 'size' && nativeValue(c.prop, 'font_size_normal') !== style.size * 20) return false;
          if (field === 'char-spacing' && nativeValue(c.prop, 'spacing') !== 0) return false;
          if (field === 'scaling' && nativeValue(c.prop, 'character_scale') !== 100) return false;
          if (field === 'font') for (const key of ['font_name_asia_east', 'font_name_ascii']) {
            const id = nativeValue(c.prop, key);
            if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0 || id >= 65536 || !Array.isArray(vector)
              || readLive(readLive(vector[id], 'private'), 'name') !== style.font) return false;
          }
        }
        return tested > 0 && position === end && ['font', 'size', 'char-spacing', 'scaling'].includes(field);
      } catch { return false; }
    };
  };

  // 2026-09-28: current host omits Range.ListFormat. Its own numbering
  // service supplies the rendered label; never insert it into Range.Text.
  type NumberingRead = { state: 'unavailable' | 'none' | 'unknown' }
    | { state: 'numbered'; label: string; kind: 'h1' | 'h2' | 'h3' | 'h4' };
  const numberingCounts = { recognized: 0, skipped: 0 };
  // 落款空行调整结果（见 normalizeSignatureSpacing）；未识别到落款单位时保持 undefined。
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

  type TableHost = NativeSpacingHost & {
    isWebMode: () => boolean;
    openApi: { getTableCount: () => number; getTableRange: (index: number) => { pos: number; len: number } };
    data: {
      doc: {
        sections: { getSection: (pos: number) => {
          getPageWidth: () => number; getPageMargin: () => { left: number; right: number };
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
        || typeof text !== 'string' || text.length !== end - start
        || await readNumber(range, 'Start') !== start || await readNumber(range, 'End') !== end
        || await readTextStrict(range) !== text) return false;
      const app = nativeInitialHost as TableHost;
      const doc = app.data.doc;
      const logic = doc.getDataLogic('final') as NativeLogic & {
        collectChpxs: (pos: number, len: number) => NativeParagraph[];
      };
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
      const safe = (): boolean => {
        const target = app.openApi.getTableRange(index);
        const body = doc.getBodyRange(start);
        const info = app.data.selection.selInfo.getSelectionInfo();
        return nativeRuntime.APP === app && app.data.doc === nativeInitialDoc && app.data.doc === doc
          && doc.getDataLogic('final') === logic && app.data.api === api
          && app.view.uilManager.editHandler === editor && editor.cmdExecutor === executor
          && executor.sendCommandBlock === send && typeof send === 'function'
          && api.commandCallbacks === callbacks && callbacks instanceof Map
          && app.isReadOnly() === false && app.isWebMode() === false
          && app.restrictEditHandler.isRestrictProtectOn === false && api.isConnected() === true
          && api.hasBlocking() === false && api.hasCommands() === false
          && app.openApi.getTableCount() === tableCount && target.pos === start && target.len === end - start
          && doc.getMainTextLength() === mainLength && body.begin === 0 && body.end === mainLength && end <= mainLength
          && doc.contentControls.collect(start, end - start).length === 0
          && doc.sections.getSection(start) === section && doc.sections.getSection(end - 1) === section
          && section.getColumnsCount() === 1 && section.getGutterMargin() === 0
          && section.getMultiPages() === 0 && section.getTextFlow() === 0
          && Number.isSafeInteger(pageWidth) && pageWidth > 0 && width() === pageWidth
          && app.data.selection.selContext.isInHeaderFooter === false
          && ['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
            'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
            'isIncludeUnEditableControl', 'isOutOfEditableArea'].every(key => info[key] === false)
          && logic.specHidden.getText(start, end - start).text === text;
      };
      const snapshot = (): { format: string; widths: number[] } | undefined => {
        const paragraphs = logic.collectPapxs(start, end - start);
        if (!Array.isArray(paragraphs) || !paragraphs.length || paragraphs.length > 10000) return;
        let position = start;
        const widths: number[] = [];
        const formats: unknown[] = [];
        for (const p of paragraphs) {
          if (p.good !== true || p.pos !== position || !Number.isSafeInteger(p.len) || p.len <= 0
            || p.pos + p.len > end || p.prop.nest_level !== 1
            || (p.prop.para_type !== undefined && p.prop.para_type !== 0
              && p.prop.para_type !== 1 && p.prop.para_type !== 2)) return;
          const { table_row: row, ...props } = p.prop;
          if (p.prop.para_type === 2) {
            if (!isObjectLike(row)) return;
            const grid = readLive(row, 'rgdxa');
            const cells = readLive(row, 'tableCells');
            if (!Array.isArray(grid) || grid.length < 2 || !grid.every(Number.isSafeInteger)
              || !grid.every((v, i) => i === 0 || v > grid[i - 1]) || !Array.isArray(cells)) return;
            widths.push(grid[grid.length - 1] - grid[0]);
            formats.push({ cells: cells.length });
            // WPS tracks width changes on the invisible row marker. Its
            // revision contains the previous table_row and a new timestamp;
            // it is not a cell paragraph's text or paragraph formatting.
            delete props.revision;
          } else if (row !== undefined) return;
          formats.push({ pos: p.pos, len: p.len, props });
          position += p.len;
        }
        if (position !== end || widths.length === 0) return;
        const chars = logic.collectChpxs(start, end - start);
        if (!Array.isArray(chars) || !chars.length || chars.length > 10000) return;
        position = start;
        for (const c of chars) {
          if (c.good !== true || c.pos !== position || !Number.isSafeInteger(c.len)
            || c.len <= 0 || c.pos + c.len > end || !c.prop) return;
          position += c.len;
        }
        if (position !== end) return;
        // In-memory only. mixMarks is a derived cache, not character/paragraph formatting.
        const format = JSON.stringify([formats, chars], (key, value: unknown) => {
          if (key === 'mixMarks') return undefined;
          if (value && typeof value === 'object' && !Array.isArray(value)) {
            const object = value as Record<string, unknown>;
            return Object.fromEntries(Object.keys(object).sort().map(k => [k, object[k]]));
          }
          return value;
        });
        return { format, widths };
      };
      if (!safe() || callbacks.has('autoAdjustTable')) return false;
      const before = snapshot();
      if (!before) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let resolveReply!: (reply: unknown) => void;
      const reply = new Promise<unknown>(resolve => { resolveReply = resolve; });
      const callback = (result: unknown): void => { resolveReply(result); };
      let waiting = true;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(GROUP_STRICT_ERROR), 5000);
        });
        // No awaits between the last validation and dispatch.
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
        await Promise.race([(async () => {
          while (waiting) {
            if (nativeRuntime.APP !== app || app.data.doc !== doc || api.isConnected() !== true) {
              throw GROUP_STRICT_ERROR;
            }
            if (safe()) {
              const after = snapshot();
              if (after?.format === before.format && after.widths.every(w => Math.abs(w - pageWidth) <= 2)) return;
            }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
        })(), timeout]);
        return true;
      } finally {
        waiting = false;
        if (timer !== undefined) clearTimeout(timer);
        if (callbacks.get('autoAdjustTable') === callback) callbacks.delete('autoAdjustTable');
      }
    } catch {
      if (issued) throw GROUP_STRICT_ERROR;
      return false;
    }
  };

  const completeNativeParagraphFormat = async (
    holder: unknown,
    result: StyleWriteResult,
    blankOnly = false,
    // Right indent in characters (成文日期 4, 署名 centered on the date).
    rightIndentChars?: number,
  ): Promise<StyleWriteResult> => {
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
      if (blankOnly && (!/^[ \t\u3000]*\r$/u.test(text) || text.length !== end - start)) return result;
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
          // Inspected build: table cell/row paragraphs carry nesting/para_type.
          if ((props.nest_level !== undefined && props.nest_level !== 0)
            || (props.para_type !== undefined && props.para_type !== 0)
            || props.table_row !== undefined) return undefined;
          const part = logic.specHidden.getText(paragraph.pos, paragraph.len).text;
          if (!part.endsWith('\r') || part.slice(0, -1).includes('\r')
            || tablePrefixSet.has(part.trim().slice(0, 24))) return undefined;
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
        if (!verifiedParagraphs()) throw GROUP_STRICT_ERROR;
        issued = true;
        const accepted = exec.call(executor, { name: 'formatOp', param });
        const after = verifiedParagraphs();
        if (accepted !== true || param.pos !== start || param.len !== end - start
          || !after || !after.every(matches)) throw GROUP_STRICT_ERROR;
      };
      const fixedLine = ({ prop }: NativeParagraph): boolean => {
        const line = nativeValue(prop, 'line_spacing');
        return readLive(line, 'rule') === 'exact' && readLive(line, 'value') === 560;
      };
      if (blankOnly) {
        if (!initial.every(fixedLine)) dispatch({ pos: start, len: end - start, opType: 13,
          rule: 4, value: 28, unit: 0, rgs: [{ pos: start, len: end - start }] }, fixedLine);
        result = { ...result, lineSpacing: { success: true } };
      }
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
      const hidden = text.length !== end - start;
      const widowOff = ({ prop }: NativeParagraph): boolean => nativeValue(prop, 'widow_control') === false;
      const currentWidow = verifiedParagraphs();
      if (!currentWidow) throw GROUP_STRICT_ERROR;
      let widowVerified = currentWidow.every(widowOff);
      if (!currentWidow.every(widowOff)
        && currentWidow.every(p => typeof nativeValue(p.prop, 'widow_control') === 'boolean')) {
        // A paragraph-only operation across hidden revisions is allowed only
        // with an unchanged raw stream and complete character-format snapshot.
        // No snapshot leaves MAIN or survives this command.
        const before = hidden ? preservation() : undefined;
        if (!hidden || before !== undefined) {
          dispatch({ pos: start, len: end - start, opType: 115, value: false,
            rgs: [{ pos: start, len: end - start }] }, widowOff);
          if (hidden && preservation() !== before) throw GROUP_STRICT_ERROR;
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
          const before = hidden ? preservation() : undefined;
          if (!hidden || before !== undefined) {
            dispatch({ pos: start, len: end - start, opType: 103, value: rightTarget / 100, unit: 4,
              rgs: [{ pos: start, len: end - start }] }, rightSet);
            if (hidden && preservation() !== before) throw GROUP_STRICT_ERROR;
            rightVerified = true;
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
        const before = hidden ? preservation() : undefined;
        if (hidden && before === undefined) return result;
        const param: { pos: number; len: number; opType: number; value: number; unit: number;
          isAuto: boolean; rgs: { pos: number; len: number }[] } = { pos: start, len: end - start, opType, value: 0, unit: 0,
          isAuto: false, rgs: [{ pos: start, len: end - start }] };
        issued = true;
        // Use the normal executor (permission/composition/transaction checks),
        // never its low-level model setters, UI selection methods or replay flag.
        const accepted = exec.call(executor, { name: 'formatOp', param });
        const after = verifiedParagraphs();
        if (accepted !== true || param.pos !== start || param.len !== end - start || !after
          || !after.every(({ prop }) => nativeZeroSide(prop, side))
          || (hidden && preservation() !== before)) throw GROUP_STRICT_ERROR;
      }
      // Recheck both sides after the second command, not the retained PF proxy.
      const final = verifiedParagraphs();
      if (!final || (blankOnly && !final.every(fixedLine)) || (widowVerified && !final.every(widowOff))
        || (rightVerified && !final.every(rightSet))
        || !final.every(({ prop }) => ['before', 'after'].every((side) =>
          nativeZeroSide(prop, side)))) throw GROUP_STRICT_ERROR;
      return { ...result, spacing: true };
    } catch {
      // Before dispatch an unsupported host is optional. Once attempted, even
      // a false/unknown result stops the whole apply; no fallback or replay.
      if (issued) throw GROUP_STRICT_ERROR;
      return result;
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
          omit('font') || assign(font, 'Name', style.font),
          omit('font') || assign(font, 'NameFarEast', style.font),
          omit('size') || assign(font, 'Size', style.size),
        ]),
        ...(fields === 'specific' ? [] : [
          omit('char-spacing') || assign(font, 'Spacing', 0),
          omit('scaling') || assign(font, 'Scaling', 100),
        ]),
      ];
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
      if (fields !== 'common' && !indentWritten) {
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
      ...(signatureSpacing === undefined ? [] : [`落款空行:${
        signatureSpacing === 'adjusted' ? '已调整' : signatureSpacing === 'compliant' ? '已符合' : '未调整'}`]),
      ...(numberingCounts.recognized + numberingCounts.skipped > 0
        ? [`自动编号:识别${String(numberingCounts.recognized)}段/未能确认${String(numberingCounts.skipped)}段（未确认段跳过）`] : []),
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

    // 落款空行（用户 2026-10-03 要求）：落款单位与正文之间空 3 行，落款单位、
    // 成文日期、联系人之间不空行。仅已核对构建且完整 DOCX 表格扫描时，按原生
    // 模型的可见文字识别；全部段标增删在格式写入之前、自下而上完成。每次写前
    // 严格复核原生文字与 Range.Text，写后重读并核对可见行序列；派发后任何不符
    // 都按 apply-failed 锁定，不重放。
    const normalizeSignatureSpacing = async (): Promise<void> => {
      if (!nativeBuildSupported || !nativeInitialHost || !nativeInitialDoc) return;
      const app = nativeInitialHost;
      const doc = nativeInitialDoc;
      // tail: start of the trailing visible run ending at the paragraph mark when
      // every hidden character precedes it (undefined when visible text is split).
      interface Line { pos: number; end: number; kind: 'blank' | 'text' | 'barrier'; text: string; raw: string; clean: boolean; tail: number | undefined }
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
      // Visible lines of the main text. Fully hidden paragraphs are omitted;
      // a paragraph whose mark is hidden but text is visible is a barrier.
      const visibleLines = (): Line[] | undefined => {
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
            let visible = '';
            let clean = true;
            let tail: number | undefined = p.pos;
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
              if (part !== raw.slice(begin, end)) { clean = false; tail = undefined; }
              visible += part;
            }
            if (visible.length === 0) continue;
            const table = (nativeValue(p.prop, 'nest_level') ?? 0) !== 0 || (nativeValue(p.prop, 'para_type') ?? 0) !== 0
              || p.prop.table_row !== undefined || visible.includes('\u0007');
            const ownRaw = raw.slice(p.pos, stop);
            const kind: Line['kind'] = table || !visible.endsWith('\r') || visible.slice(0, -1).includes('\r')
              || tablePrefixSet.has(visible.trim().slice(0, 24)) ? 'barrier'
              : /^[ \t\u3000]*\r$/u.test(visible) ? 'blank' : 'text';
            lines.push({ pos: p.pos, end: stop, kind, text: visible.replace(/\r$/u, '').trim(), raw: ownRaw, clean,
              tail: tail !== undefined && raw.slice(tail, stop) === visible ? tail : undefined });
          }
          return lines;
        } catch { return undefined; }
      };
      interface Block { bodyEnd: number; gap: number[]; first: number; last: number; inner: number[] }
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
          blocks.push({ bodyEnd, gap: gap.reverse(), first, last, inner: inner.sort((a, b) => a - b) });
        }
        return blocks;
      };
      // Token view of a block region: body end, blanks and block lines.
      const tokens = (lines: Line[], from: number, to: number): string[] =>
        lines.slice(from, to + 1).map(line => line.kind === 'blank' ? '\u0000' : `${line.kind}:${line.text}`);

      const initial = visibleLines();
      if (initial === undefined) return;
      const blocks = findBlocks(initial);
      if (blocks.length === 0) return;
      type Operation = { at: number; kind: 'delete' } | { at: number; kind: 'insert'; count: number };
      const plans: { block: Block; operations: Operation[] }[] = [];
      for (const block of blocks) {
        const extra = block.gap.length > 3 ? block.gap.slice(3) : [];
        const operations: Operation[] = [...block.inner, ...extra].map(at => ({ at, kind: 'delete' as const }));
        if (block.gap.length < 3) operations.push({ at: block.first, kind: 'insert', count: 3 - block.gap.length });
        const region = initial.slice(block.bodyEnd, block.last + 1);
        // Only visible whitespace-only paragraphs are removed, and the marks are
        // inserted before a signature line without hidden content.
        // Blank lines lose only their visible spaces and mark; hidden revision
        // text in front of them (a deleted passage) is left untouched.
        const allowed = operations.every(op => op.kind === 'delete'
          ? initial[op.at]!.kind === 'blank' && initial[op.at]!.tail !== undefined
            && /^[ \t\u3000]*\r$/u.test(initial[op.at]!.raw.slice(initial[op.at]!.tail! - initial[op.at]!.pos))
          : initial[op.at]!.clean)
          && region.every(line => line.kind !== 'barrier')
          && doc.contentControls.collect(initial[block.bodyEnd]!.pos, initial[block.last]!.end - initial[block.bodyEnd]!.pos).length === 0;
        if (!allowed) { signatureSpacing = 'skipped'; return; }
        if (operations.length > 0) plans.push({ block, operations: operations.sort((a, b) => b.at - a.at) });
      }
      if (plans.length === 0) { signatureSpacing = 'compliant'; return; }
      // Earlier format/margin writes settle before the first text write.
      await waitForEngineSettle(applicationCandidates);
      let issued = false;
      try {
        // Bottom-up: later blocks first, and within a block the lowest line first,
        // so positions above every pending operation stay valid.
        for (const { block, operations } of plans.sort((a, b) => b.block.bodyEnd - a.block.bodyEnd)) {
          let expected = tokens(initial, block.bodyEnd, block.last);
          for (const op of operations) {
            const lines = visibleLines();
            if (lines === undefined) throw GROUP_STRICT_ERROR;
            const target = lines[op.at];
            const original = initial[op.at]!;
            if (tokens(lines, block.bodyEnd, block.bodyEnd + expected.length - 1).join('\u0001') !== expected.join('\u0001')
              || target === undefined || target.raw !== original.raw || target.pos !== original.pos) throw GROUP_STRICT_ERROR;
            const local = op.at - block.bodyEnd;
            let range: unknown;
            let before: string;
            let replacement: string;
            if (op.kind === 'delete') {
              if (target.tail === undefined || target.tail !== original.tail) throw GROUP_STRICT_ERROR;
              range = await maybeAwait(buildDocumentRange(target.tail, target.end));
              before = target.raw.slice(target.tail - target.pos);
              replacement = '';
              expected = [...expected.slice(0, local), ...expected.slice(local + 1)];
            } else {
              const width = /[\uD800-\uDBFF]/u.test(target.raw[0] ?? '') ? 2 : 1;
              range = await maybeAwait(buildDocumentRange(target.pos, target.pos + width));
              before = target.raw.slice(0, width);
              replacement = `${'\r'.repeat(op.count)}${before}`;
              expected = [...expected.slice(0, local), ...Array.from({ length: op.count }, () => '\u0000'), ...expected.slice(local)];
            }
            if (!isObjectLike(range) || await readTextStrict(range) !== before || !editable()) throw GROUP_STRICT_ERROR;
            issued = true;
            if (!assign(range, 'Text', replacement)) throw GROUP_STRICT_ERROR;
            await waitForEngineSettle(applicationCandidates);
            const after = visibleLines();
            if (after === undefined
              || tokens(after, block.bodyEnd, block.bodyEnd + expected.length - 1).join('\u0001') !== expected.join('\u0001')) {
              throw GROUP_STRICT_ERROR;
            }
          }
        }
      } catch {
        // Nothing written yet: leave the spacing alone. After a write, stop.
        if (issued) throw GROUP_STRICT_ERROR;
        signatureSpacing = 'skipped';
        return;
      }
      signatureSpacing = 'adjusted';
    };
    await normalizeSignatureSpacing();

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
    // 'no' 明确不在；'unknown' 桥内读不到可靠信息（Information 与
    // Tables.Count 均不可用）。现有 readIsInTable 把未知作 false，不可直接
    // 当可合并证据，合并判定必须用本函数；'yes' 始终禁止合并，'unknown'
    // 仅在 tableScanComplete 证据存在时才允许参与合并。
    // 汇总规则：遍历全部实际可读层（live 引用与 resolved 快照）的
    // Information 与 Tables.Count 信号，任一 yes 胜过全部 no——不得因某一
    // 层返回 false 提前 return 掩盖其他层的正信号；负数/小数/非数
    // Tables.Count 是无效值，不得当作 no。
    const readTableSignal = async (range: unknown): Promise<'yes' | 'no' | 'unknown'> => {
      // On the inspected build, unsaved table structure also vetoes a range.
      // A missing native value is never used as evidence of a non-table range.
      if (nativeBuildSupported && nativeInitialHost && nativeInitialDoc) {
        try {
          const start = await readNumber(range, 'Start');
          const end = await readNumber(range, 'End');
          if (nativeRuntime.APP === nativeInitialHost && nativeInitialHost.data.doc === nativeInitialDoc
            && start !== undefined && end !== undefined && Number.isSafeInteger(start)
            && Number.isSafeInteger(end) && start >= 0 && end > start) {
            const rows = nativeInitialDoc.getDataLogic('final').collectPapxs(start, end - start);
            if (rows.some(({ prop }) => prop && ((prop.nest_level !== undefined && prop.nest_level !== 0)
              || (prop.para_type !== undefined && prop.para_type !== 0) || prop.table_row !== undefined))) return 'yes';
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
      return sawNo ? 'no' : 'unknown';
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
      !rawText.includes('\u0007');
    // 合并候选判定：可信 Start/End（非负 safe integer、end>start、长度相
    // 符，绝不把小数 offset floor 后当合法边界）、可靠非表格证据（无
    // tableScanComplete 证据时未知按逐段处理）、index 与 offset 都严格连
    // 续。明确表格正信号返回 'tableYes'（调用方整段跳过，绝不落回逐段
    // 写表格）；其余不可并入返回 'standalone'（先排空队列再逐段写）。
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
      // 已知表格正信号始终禁止合并，且必须整段跳过；无已保存 docx 完整解
      // 析证据时，只有实际读到可靠非表格信息才允许合并。
      if (signal === 'yes') return { action: 'tableYes' };
      if (!scanComplete && signal !== 'no') return { action: 'standalone' };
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
    // （绝不 floor 小数，绝不复用旧 offset）；同时重读表格信号与表格前缀，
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
        // 复读时重新检查表格信号与 prefix：从非表格变成表格、或原文命中
        // 表格前缀的成员一律不写。
        if ((await readTableSignal(range)) === 'yes') return undefined;
        if (
          tablePrefixSet.size > 0 &&
          tablePrefixSet.has(readPrefix(member.rawText))
        ) {
          return undefined;
        }
        const current = await readTextStrict(range);
        if (current !== member.rawText) return undefined;
        const numbering = await readAutomaticNumbering(range, current);
        if (numbering.state === 'unknown' || (member.numbering.state === 'numbered'
          ? numbering.state !== 'numbered' || numbering.kind !== member.numbering.kind
            || numbering.label !== member.numbering.label
          : numbering.state === 'numbered')) {
          numberingCounts.skipped += 1;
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
    flushPendingFormatRun = async (): Promise<void> => {
      const members = pendingFormatRun;
      if (members.length === 0) return;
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
    /** Returns true only when a `\r` is (now) present before the text. */
    const prependCarriageReturn = async (range: unknown): Promise<boolean> => {
      for (const holder of await rangeHolders(range)) {
        if (typeof (holder as { then?: unknown }).then === 'function') continue;
        const current = await readText(holder);
        if (typeof current !== 'string' || current.length === 0) continue;
        if (current.startsWith('\r')) return true;
        // 段标插入也是 Text 写：先排空未同步的纯格式批次。屏障 await 期间
        // 宿主可能改动文字，赋值前必须严格复读；变化或不可读不覆盖本候选。
        await flushBeforeTextWrite();
        const reconfirmed = await readTextStrict(holder);
        if (reconfirmed === undefined || reconfirmed !== current) continue;
        if (assign(holder, 'Text', `\r${reconfirmed}`)) return true;
      }
      return false;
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
        const text = await readText(live);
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
    const findRecipientRangeAfterInsert = async (
      fromIndex: number,
    ): Promise<unknown> => {
      const last = Math.max(fromIndex + 3, fromIndex);
      for (let paragraphIndex = fromIndex; paragraphIndex <= last; paragraphIndex += 1) {
        const found = await liveRangeForParagraph(paragraphIndex);
        if (found !== undefined && isRecipientLine(found.text)) return found.range;
      }
      return undefined;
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
      // 屏障后表格信号复核：readTableSignal 明确 yes，或现有已保存 docx
      // 表格前缀命中，都返回 undefined 不写；unknown 不当作 yes（与已批准
      // 的逐段兼容规则一致，只拦明确正信号，不扩大到未知）。
      if ((await readTableSignal(relocated.range)) === 'yes') return undefined;
      if (
        tablePrefixSet.size > 0 &&
        tablePrefixSet.has(readPrefix(current))
      ) {
        return undefined;
      }
      return { range: relocated.range };
    };
    let consecutiveMiss = 0;
    let previousParagraphRef: unknown;
    let previousWalkText: string | undefined;
    let previousWalkStart: number | undefined;
    for (let index = 1; index <= SAFETY_CAP; index += 1) {
      let targeted = false;
      // 本段的样式写是否真的同步完成（单段路径）；入队待合并的段不在此
      // 处记账，由 flushPendingFormatRun 在实际写单段/组后准确记账。
      let countedForSync = false;
      let paragraphThrew = false;
      let kind: ParagraphKind = 'body';
      try {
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
        if (documentTableCount > 0) {
          if (await readIsInTable(liveRange)) {
            await flushPendingFormatRun();
            continue;
          }
        }
        if ((await readTableSignal(liveRange)) === 'yes') {
          await flushPendingFormatRun();
          continue;
        }

        // Keep the live range for writes, but use a resolved range only when
        // the live proxy itself does not expose Text/Start/End.
        let rangeForRead: unknown = liveRange;
        let rangeText = await readText(rangeForRead);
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
        if (prefix.length === 0) {
          lastParagraphWasEmpty = true;
          const baseline = await captureRelocateBaseline(rangeForRead);
          await flushPendingFormatRun();
          await flushFormatBatch();
          if (baseline) {
            const fresh = await relocateAfterPendingFlush(index, baseline);
            if (fresh) {
              const result = await completeNativeParagraphFormat(fresh.range, emptyStyleWriteResult(), true);
              if (result.lineSpacing.success) targetedSinceSync += 1;
            }
          }
          continue;
        }
        // 已保存 docx 判定为表格内的段落：一概不改（与表格策略一致）。
        if (tablePrefixSet.size > 0 && tablePrefixSet.has(prefix)) {
          lastParagraphWasEmpty = false;
          await flushPendingFormatRun();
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
        const numbering = await readAutomaticNumbering(rangeForRead, rangeText);
        if (numbering.state === 'unknown') {
          numberingCounts.skipped += 1;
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
        } else if (!titleDetected && !ordinal) {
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
        // 只删掉部分空格仍算未清理，但文字已经变了，与全部删除一样要重新定位。
        const leadingTextChanged = leadingSpaceResult === 'success' || leadingSpaceResult === 'partial';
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

        const writeCoverage = async (target: unknown): Promise<StyleWriteResult> => {
          // Recheck after flushing earlier paragraphs: numbering can change
          // without changing the text or its coordinates.
          const expected = leadingTextChanged || (kind === 'recipient' && missingBlankBefore)
            ? await readTextStrict(target) : rangeText;
          const fresh = expected === undefined ? { state: 'unknown' as const }
            : await readAutomaticNumbering(target, expected);
          if (fresh.state === 'unknown' || (numbering.state === 'numbered'
            ? fresh.state !== 'numbered' || fresh.kind !== numbering.kind || fresh.label !== numbering.label
            : fresh.state === 'numbered')) {
            numberingCounts.skipped += 1;
            return emptyStyleWriteResult();
          }
          let next = await writeStyle(target, kind);
          if (
            rangeForRead !== target &&
            (!next.font || !next.paragraphFormat)
          ) {
            next = mergeStyleWriteResults(
              next,
              await writeStyle(rangeForRead, kind),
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
                  await writeStyle(documentRangeForWrite, kind),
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
          return completeNativeParagraphFormat(target, next, false, paragraphRightIndent);
        };

        let coverage: StyleWriteResult;
        if (kind === 'recipient' && missingBlankBefore) {
          // 主送插空段也是 Text 写：先排空待合并正文与未同步批次。
          await flushPendingFormatRun();
          // 插入空段前若已重新定位，用新 Range 写（旧 Range 的偏移已失效）。
          const blankInserted = await prependCarriageReturn(styleTarget ?? liveRange);
          if (blankInserted) {
            // 插入成功：记住该主送段文本，遍历再次遇到时跳过这一次。
            pendingRecipientSkipText = normalizeRecipientLineText(rangeText);
          }
          await waitForEngineSettle(applicationCandidates);
          if (blankInserted) {
            const blank = await liveRangeForParagraph(index);
            if (blank) await completeNativeParagraphFormat(blank.range, emptyStyleWriteResult(), true);
          }
          const freshRange = await findRecipientRangeAfterInsert(index);
          if (isObjectLike(freshRange)) {
            // 插入使此前所有 Range 失效：写 freshRange 前同步把读回目标与
            // 文档级回退来源切到 freshRange，绝不向旧代理/旧 offset 写。
            rangeForRead = freshRange;
            docRangeSource = freshRange;
            docRange = undefined;
            coverage = await writeCoverage(freshRange);
            countedForSync = true;
          } else {
            // 插入段标后旧 Range（含空格删除后的 styleTarget）都可能失效；
            // 找不到新主送段则全部样式目标与回退来源失效，失败关闭。
            rangeForRead = undefined;
            docRangeSource = undefined;
            docRange = undefined;
            coverage = emptyStyleWriteResult();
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
        if (error === GROUP_STRICT_ERROR) {
          // 组写已开始但必要字段/命令失败：不逐段重放、不继续写后续段，
          // 按既有 apply-failed 失败关闭（页面锁定）。finally 的排空仍执行。
          return { ok: false, errorCode: 'apply-failed' };
        }
      } finally {
        // 只有实际完成单段写的段才计入批次；入队待合并的段由
        // flushPendingFormatRun 在实际写单段/组后准确记账。
        if (targeted && countedForSync) targetedSinceSync += 1;
        if (paragraphThrew) {
          // 异常路径不得遗留待合并正文（组写严格失败标记时队列已在
          // closePending 开头清空，此处为 no-op；若此处组写再遇严格失败，
          // 标记由 finally 向上传播，仍按 apply-failed 关闭）。
          await flushPendingFormatRun();
        }
        // 主送计入后立即排空：主送不并入正文 3 段批次，已同步的主送也不
        // 会把计数带入下一批（否则主送之后正文只 2 段就提前同步）。异常、
        // 跳过边界（非 targeted 段）和每 STYLE_SYNC_EVERY 个纯格式段同样
        // 必须排空，异常路径也不会遗留主送待写；文字写路径已在写前屏障
        // 中排空。待合并正文在途时不按 3 段计数提前 flush，由屏障统一
        // 排空（防止每 3 段就拆散在途组）。
        if (
          paragraphThrew ||
          !targeted ||
          kind === 'recipient' ||
          (pendingFormatRun.length === 0 && targetedSinceSync >= STYLE_SYNC_EVERY)
        ) {
          await flushFormatBatch();
        }
      }
    }
    // 遍历结束：先排空待合并正文（组写或逐段回退，内部含屏障），再排空
    // 可能残余的格式批次。closePending 抛出组写严格失败标记时由外层
    // catch 按既有 apply-failed 关闭。
    await flushPendingFormatRun();
    await flushFormatBatch();
    await applyTableAutoFit();
    return {
      ok: true,
      applied,
      counts,
      summary: summarizeCounts(counts),
      performance: performanceSummary(),
    };
  } catch {
    return { ok: false, errorCode: 'apply-failed' };
  }
}
