# DocReview 网页版全面项目审查报告（只读）

- **审计日期**：2026-12-26
- **2026-12-27 修复复核**　以下风险、数据与放行结论记录审计时的状态。后续修复、独立回归及当前验收范围见[修复任务记录](../archive/tasks/web-audit-fixes-20261227.md)。第 8 节 V-08 已在隔离 Chrome 中完成，V-01 至 V-07 仍需测试副本或真实测试账号。
- **审计范围**：**仅网页版与共享层**（Chrome MV3 扩展 `entrypoints/`、`src/`、`config/`、构建/门禁脚本 `scripts/`、网页版测试 `tests/`（不含 `tests/wps-desktop/`，但含 `tests/wps-desktop/boundary.test.ts`）、相关文档与工作区状态）。按用户指令，本轮**不包含** `wps-desktop/` 内部实现。
- **基线版本**：`package.json` 与 `.output/chrome-mv3/manifest.json` 均为 `2.1.69`；工作区基于 `main` 分支 `HEAD 5f6945b`，含未提交修改与未跟踪文件。
- **审查方式**：只读源码深审 + 3 路并行只读子代理交叉扫查 + 主审逐条核对源码 + `.tmp-audit/` 最小复现探针与微基准（探针已于报告生成前彻底删除）。本轮**不修改任何源码、测试、配置或既有文档**，不执行 `git add/commit/push/checkout/reset`，不联网调用真实 OA 或模型接口。
- **隐私与脱敏声明**：报告中不出现真实公文正文、API Key、Token、完整鉴权头、真实 OA URL、`documentId`、`sessionId`、`frameId` 或 `fingerprint`；已批准 OA/WPS 地址统一表述为「已批准 OA 固定源」，复现输入均为显式虚构字面量。

---

## 1. 执行摘要与放行结论

### 总体评价

DocReview `2.1.69` 网页版的**静态工程基线健康**（ESLint 零警告、TypeScript 零错误、128 个网页测试文件 / 2,335 项测试全绿、731 项场景回归全绿、MV3 构建门禁与 310 秒长请求生命周期回归全部通过），来源策略（`sender-policy.ts`）、凭据隔离（`TRUSTED_CONTEXTS` + `redirect: 'error'` + `credentials: 'omit'`）、常驻 MAIN 脚本只读约束和主流程写锁机制基础扎实。

但在对抗式深审（TOCTOU、超时迟到回执、不可信 MAIN 返回值、畸形文档输入、SSE 状态机、规则一致性）下，本轮**记录了 2 项 P0、6 项 P1、19 项 P2、6 项 P3，共 33 项发现**（含 23 项复现和 10 项静态判定）。2026-12-27 复核后调整了 A-08、A-10 定级及 A-03/A-06 建议。核心薄弱面集中在 3 处：
1. 近期增量功能（冻结编号卡、`clearLeadingSpaces`、`prependCarriageReturn`、4 条原生 `formatOp` 通道）绕开了既有守卫或丢弃了定位锚点；
2. 跨段原生写入、分片写入、侧栏预览刷新存在 `await` 后的 TOCTOU 时间窗，且多个后台入口未像 `layout-apply` 一样过滤 MAIN 伪造的后台专属错误码；
3. `widthFixes`（全半角）在重复裸域名查询下存在 $O(n^2)$ 退化与中文语境误吞，增量 SSE 流式路径仍绕过前次审计 `A-09`。

### 放行结论

- **暂不建议扩大真实公文试用范围**，当前仅适合在受控测试副本上使用；**建议先完成批次 1（A-01、A-02、A-03、A-04、A-05、A-07）消除正文误写与受控区域写入风险，再推进批次 2（A-06、A-08、A-09、A-11–A-20），完成后再评估扩大试用。**
- 桌面版 `wps-desktop/` 不在本轮审查范围内，不对其做放行结论。

### 严重程度统计

| 级别 | 数量 | 含义 |
|---|---:|---|
| **P0（阻断）** | **2** | 可能误改/破坏公文正文、隐藏修订或受控内容 |
| **P1（高危）** | **6** | 写锁绕过、TOCTOU 窗口、守卫缺失、主线程二次复杂度退化 |
| **P2（中危）** | **19** | 竞态、代理对错位、流式结束判定分叉、规则分叉、边界错锁、诊断误导/漏脱敏、门禁正则盲区 |
| **P3（低危）** | **6** | 次要边界、文案与诊断标签小缺口、测试可移植性、死代码与巨型函数、文档与工作区卫生 |
| **合计** | **33** | 已复现确认 23 项，静态代码确证 10 项（按总表逐项统计；A-21 为缓存层复现，其余复合条目详见第 5 节） |

### Top 5 最紧迫问题

1. **A-01（P0）**：已冻结为文字的编号修改卡丢弃 `lineText` 与 `located.line`，`findPreferredOccurrences` 按独立词匹配可能静默改错无关段落（已复现确认，系 12-26 #01 同类遗漏）。
2. **A-02（P0）**：`clearLeadingSpaces` 与 `prependCarriageReturn` 绕过 `trackedViewOk()`、`contentControls` 或隐藏删除修订守卫，在非最终视图仍发文字写入、在受控控件内改字、整段重写时抹除段首隐藏删除修订（4 个子场景均已复现确认）。
3. **A-03（P1）**：`docreview-write`、`docreview-numbering-convert`、`docreview-numbering-read`、`docreview-reveal` 未过滤不可信 MAIN 返回的后台专属错误码 `target-changed`/`target-ambiguous`，可绕过 `writeLocked` 写锁；此外须禁止使用零宽 `restoreRange` 执行恢复写入（但应保留合法纯删除返回零宽 `restoreRange`）（已复现确认）。
4. **A-04 / A-05（P1）**：`one-shot-write.ts` 的原生跨段写入与逐处分片写入在多次 `await` 后缺少零 `await` 同步复核，可在格式/修订/外部文本变化后继续写入甚至伪报成功（均已复现确认）。
5. **A-07（P1）**：`nativeHeadingBold`、`nativeCharacterReset`、`refixNumberedLineSpacing` 及非隐藏行的 `alignAttachments` 漏检 `contentControls`、`getBodyRange` 与完整 `selInfo` 可编辑标记，直接向受控区域派发 `formatOp`（已复现确认）。

---

## 2. 基线检查与工作区状态表

运行环境：Node `v24.21.0`，`corepack pnpm 11.23.0`（`pnpm_config_verify_deps_before_run=false`），隔离 Chrome `159.0.8154.113`。

### 2.1 基线命令结果

| 检查命令 | 结果 | 耗时 | 计数 / 摘要 |
|---|---|---:|---|
| `pnpm lint`（`eslint . --max-warnings 0`） | 通过 | 3.36 s | 0 warnings / 0 errors |
| `pnpm typecheck`（`tsc --noEmit`） | 通过 | 2.98 s | 0 errors |
| `vitest run --exclude 'tests/wps-desktop/**'` | 通过 | 80.93 s | 128 个文件 / 2,335 项通过；0 `.skip` / `.only` / `.todo` |
| `vitest run tests/wps-desktop/boundary.test.ts` | 通过 | 0.11 s | 1 个文件 / 17 项通过 |
| `pnpm test:scenarios` | 通过 | 80.96 s | 20 个文件 / 731 项通过；脚本所列路径均存在 |
| `node scripts/review-benchmark.mjs --self-check` | 通过 | 0.03 s | 12/12 合成案例，precision=1，recall=1，failed=0（注：`pnpm eval:review -- --self-check` 在 pnpm 11 会把字面 `--` 传给脚本导致 `ENOENT`） |
| `node scripts/desktop-boundary-gate.mjs` | 通过 | < 1 s | `WPS desktop boundary holds.`（但存在 A-27 正则盲区） |
| `node scripts/main-world-write-gate.mjs` | 通过 | < 1 s | exit 0（但存在 A-27 正则盲区） |
| `pnpm build`（`wxt build && node scripts/verify-build.mjs`） | 通过 | 1.11 s | `.output/chrome-mv3` 共 28 个文件 / 1.11 MB；固定 ID `eggpallcomdofimbkpkcfghieabkeold`、`minimum_chrome_version: "111"`；12 枚厂商图标与许可文件齐全；产物内零 `.DS_Store`/`.map`/`.env` |
| `node scripts/model-lifecycle-regression.mjs` | 通过 | 311.57 s | 隔离 Chrome `159.0.8154.113`，`streamMs: 310000`，`workerDebuggerAttached: false`；4/4 用例（`review-delayed`/`review-stream`/`chat-delayed`/`chat-stream`）均 `ok: true, closedEarly: false` |
| `pnpm test:ui`（`node scripts/browser-regression.mjs`） | **未覆盖（缺环境依赖）** | — | `Error: Cannot find module 'playwright'`（仓库不装 playwright 且未设 `DOCREVIEW_PLAYWRIGHT_PATH`，按红线未安装） |
| `git diff --check` | 网页通过 | < 1 s | 网页文件零空白告警；唯一告警位于范围外的 `tests/wps-desktop/ribbon.test.ts:80`（文件末尾多空行） |

> 注：本轮未运行 `pnpm desktop:build` 和 `pnpm desktop:sync-report`（按用户指令排除桌面版范围）。运行 `pnpm build` 已按当前工作区重生成 `.output/chrome-mv3`。

### 2.2 工作区健康状态

- **Git 状态**：`HEAD 5f6945b`（`main`），`182 files changed, 17,450 insertions(+), 8,171 deletions(-)`；`git status --short` 统计：`M 167`、`D 15`、`?? 111`。
- **生产代码静态扫描**（`src/` 与 `entrypoints/`，排除 `src/testing/`）：
  - `console.*`：**0 处**；
  - `experiments/` 或 `src/testing/` 生产导入：**0 处**；
  - `: any` / `as any`：**0 处**；`as unknown as`：**15 处**（多为注入函数读取 `globalThis` 或 WXT `browser.storage.local` 类型适配）。
- **已删除文件引用核查**：网页生产代码、测试及 `wps-desktop/sync-map.json` 中 **0 处悬空导入**；仅 `docs/adr/ADR-004-layout-datasource-docx.md:4` 与 `docs/research/layout-performance-plan.md:67` 保留历史文字提及。
- **未跟踪网页生产 / 资源 / 脚本文件（必须纳入提交，否则干净检出无法构建或运行）**：
  - 源码：`src/layout/docx-archive.ts`、`src/review/numbering-messages.ts`、`src/review/provider/{claude-proxy-thinking,codex-thinking,discovery-credential,model-list-store}.ts`、`src/ui/{InterfaceIcon.tsx,chat-compose.ts,profile-draft.ts,secret-draft.ts}`、`src/wps/{one-shot-numbering-convert,one-shot-numbering-read}.ts`
  - 静态资源：`public/provider-icons/bailian.svg`、`public/third-party/react-LICENSE.txt`
  - 脚本与配置示例：`scripts/main-world-write-gate.{mjs,d.mts}`、`scripts/desktop-sync.{mjs,d.mts}`、`docs/pilot/claude-local-proxy.{md,example.yaml}`
  - 网页测试与夹具（17 项）：`tests/entrypoints/main-reader.test.ts`、`tests/fixtures/native-numbering-editor.ts`、`tests/layout/{heading-run-in,numbering-xml,settle-barrier,unread-paragraphs,width-rule-consistency}.test.ts`、`tests/review/provider/{claude-local-http.test.mjs,claude-proxy-thinking.test.ts,codex-thinking.test.ts,model-access.test.ts,model-list-store.test.ts}`、`tests/ui/{chat-compose,profile-draft,secret-draft}.test.ts`、`tests/wps/{one-shot-numbering,split-write}.test.ts`
- **脏文件**：工作区存在 **13 个 `.DS_Store`**（`.DS_Store`、`.agents/.DS_Store`、`.agents/skills/.DS_Store`、`.agents/skills/chrome-extensions/.DS_Store`、`.output/.DS_Store`、`docs/.DS_Store`、`docs/archive/.DS_Store`、`entrypoints/.DS_Store`、`experiments/.DS_Store`、`public/.DS_Store`、`src/.DS_Store`、`tests/.DS_Store`、`wps-desktop/.DS_Store`）。

---

## 3. 十大安全不变量核对矩阵（网页版与共享层）

| # | 安全不变量（`PROJECT.md` §4） | 网页版 / 共享层执行点 | 主要测试 | 结论 |
|---|---|---|---|---|
| 1 | AI 只能建议/讨论；文本或版式写入须用户明确操作 | `wps-reader.content.tsx`（接受、一键接受、套用检查 `isTrusted`）；`Sidebar.tsx` 透传原生 `isTrusted` | `tests/entrypoints/reveal-accept.test.ts` | **部分缺口**：入口拦截正常，但 `A-02`/`A-07` 允许版式路径改写非最终视图/受控区域 |
| 2 | 模型结果先过 Schema；文本位置只由本地快照与 Resolver 计算 | `gateway-schema.ts`、`local-resolver.ts`、`source-locate.ts`、`numbering-context.ts` | `gateway-schema.test.ts`、`local-resolver.test.ts`、`numbering-context.test.ts` | **违规风险（A-01、A-26）**：冻结编号卡丢弃定位行导致改错段落；`isBackgroundResponse` 未调用 `validateGatewayResponse` |
| 3 | 写前校验 session/fingerprint/Range/原文，写后复读；不明即 `uncertain` 并锁死 | `one-shot-write.ts`、`one-shot-numbering-convert.ts`、`one-shot-layout-apply.ts`、`apply-lock.ts`、`wps-reader.content.tsx` | `one-shot-write.test.ts`、`reveal-accept.test.ts`、`background-write.test.ts` | **存在缺口（A-03、A-04、A-05、A-06、A-19、A-20）**：MAIN 可伪造后台码绕过写锁；TOCTOU 窗口；`payload-invalid` 误锁 |
| 4 | WPS 写入只定向一个文档，禁止写路径 `allFrames`；MAIN 不常驻通用写命令 | `background.ts:213-250`（`documentIds: [frame.documentId]`）；`wps-reader-main.content.ts` + `wps-read.ts` 只读 `Content.Text` | `background-write.test.ts`、`main-reader.test.ts`、`main-world-write-gate.mjs` | **代码一致，门禁有盲区（A-27）**：常驻 MAIN 本身只读，但门禁正则可被方括号/可选调用绕过 |
| 5 | Background 重启不重放写事务，不持久化正文、对话或版式快照 | 无后台事务账本；存储仅限档案/凭据/generation/模型列表/Device pending/授权时间 | `background-write.test.ts` | **一致**（`M4` 文档旧述“后台内存 ledger 去重”已漂移，见第 7 节） |
| 6 | OA URL、`documentId`/`sessionId`/`frameId`、`fingerprint` 不发给模型 | `api-adapters.ts`、`chat.ts`、`gateway-contract.ts`、`deepseek-adapter.ts` | `fake-review-gateway.test.ts`、`chat.test.ts` | **一致**；但诊断侧 `A-25` 存在误填 UUID Key/内网主机名泄露风险 |
| 7 | Key/token 只存 `storage.local`（`TRUSTED_CONTEXTS`）；Device pending 只存 `storage.session`；禁止 `storage.sync`；消息按类型限定来源 | `storage-access.ts`、`background.ts:112,724`、`popup/App.tsx:79`、`sender-policy.ts`、`device-auth.ts` | `storage-access.test.ts`、`sender-policy.test.ts`、`content-storage-gate.mjs` | **代码一致，门禁有盲区（A-27）**：16 类消息与 `sender-policy.ts` 精确匹配；存储访问闸门漏检 `?.` 与方括号 |
| 8 | Provider 失败不得静默换家；敏感 POST 禁止重定向；运行时权限按 exact origin 检查 | `redirect-locked-fetch.ts`（`redirect: 'error'`、`credentials: 'omit'`）；`provider-store.ts`；`origin-pruning.ts` | `redirect-locked-fetch.test.ts`、`origin-pruning.test.ts` | **一致**（`A-10` 涉及异常流被接受为正常完成，需修复） |
| 9 | 对话不得直接写 WPS；版式不得调用模型；文本与版式 transaction 分开 | 对话仅发 `docreview-chat`；版式注入函数零网络调用；`mutationOwner` 互斥 | `reveal-accept.test.ts` | **部分缺口（A-16、A-28）**：`startLayoutApply` 不等 `liveReadBusy`、`afterApplyRetryTimer` 绕过 `mutationOwner`、超时的 `reveal` 无 `deadlineAt` |
| 10 | 不依赖 WPS Undo/Redo 保证一致性 | `one-shot-write.ts`、`one-shot-numbering-convert.ts`、`one-shot-layout-apply.ts` 零 Undo/Redo 调用 | `one-shot-write.test.ts`、`one-shot-numbering.test.ts` | **一致** |

> 注：本表按要求仅覆盖网页版与共享层，桌面版列未纳入本轮审查。

---

## 4. 全部发现总表（按 P0 → P3 排序）

| 编号 | 级别 | 归属端 | 维度 | 位置 | 一句话问题 | 可信度 |
|---|---|---|---|---|---|---|
| A-01 | P0 | 网页版 | 2, 3 | `wps-reader.content.tsx:1968-1986`; `numbering-context.ts:246-259`; `source-locate.ts:36-53` | 冻结编号修改卡丢弃 `lineText`/`located.line`，独立匹配静默改错无关段落（12-26 #01 同类遗漏） | 已复现确认 |
| A-02 | P0 | 网页版 | 1, 4 | `one-shot-layout-apply.ts:1305-1525,4933-4968` | `clearLeadingSpaces` 与 `prependCarriageReturn` 绕过修订视图、内容控件或隐藏删除守卫 | 已复现确认 |
| A-03 | P1 | 网页版 | 1, 2, 3, 6 | `background.ts:318,344,359,397`; `messages.ts:1193-1283`; `numbering-messages.ts:121-122,148-151` | 不可信 MAIN 结果可伪造后台专属错误码绕过写锁；须禁零宽范围发起恢复写入（合法纯删除零宽结果保留） | 已复现确认 |
| A-04 | P1 | 网页版 | 1, 2 | `one-shot-write.ts:844-901,931-985,1005-1031,1176-1177` | 原生跨段写入多 `await` TOCTOU 且写后漏检字符格式/视图/内容控件 | 已复现确认 |
| A-05 | P1 | 网页版 | 1, 2 | `one-shot-write.ts:1185-1225` | 逐处分片写入 `hunks` 循环在 `await rangeFn/Text` 前取 `traceState()`，写前未同步复核 | 已复现确认 |
| A-06 | P1 | 网页版 | 1, 2, 5 | `wps-reader.content.tsx:1231-1241` | `refreshShownText()` 缺 `confirmWpsTarget`（跨文档污染已复现）；旧读覆盖已完成写入待验证 | 静态代码确证 |
| A-07 | P1 | 网页版 | 1, 4 | `one-shot-layout-apply.ts:2679-2785,2812-2885,5736-6010` | 4 条原生 `formatOp` 写入通道漏检 `contentControls`、`getBodyRange` 与完整 `selInfo` | 已复现确认 |
| A-08 | P2 | 网页版 | 4 | `one-shot-layout-apply.ts:5967`; `one-shot-live-layout-read.ts:630,817` | `/[\uD800-\uDFFF]/u` 放过所有合法代理对，致附件缩进错位与字体检查漏判（W07 同类陷阱） | 已复现确认 |
| A-09 | P1 | 共享层/网页版 | 4, 10 | `one-shot-live-layout-read.ts:217-290,354-384`; `one-shot-layout-apply.ts:720-793,857-887` | `widthFixes` 面对重复裸域名查询呈 $O(n^2)$ 退化（28K 实测 2.36–2.51 s，100 KiB 实测 19.4 s） | 已复现确认 |
| A-10 | P2 | 共享层 | 7 | `api-adapters.ts:616-619,718-733,761-769,852-860,899-900`; `deepseek-adapter.ts:271-283,353-366` | 增量 SSE 与整包解析不一致（接受裸 `[DONE]`）；需对照 `M6:54` 区分默认严格与兼容模式 | 已复现确认 |
| A-11 | P2 | 共享层/网页版 | 4 | `one-shot-live-layout-read.ts:273-279,325,354-384`; `one-shot-layout-apply.ts:776-782,828,857-887` | `widthFixes` 网址/邮箱误匹配吞噬正常中文半角标点与全角数字 | 已复现确认 |
| A-12 | P2 | 网页版 | 4 | `one-shot-layout-apply.ts:2723-2755,2812-2833,5386-5420` | `nativeCharacterReset`/`nativeHeadingBold` 忽视改字后原生滞后且前者静默返回 `'none'` | 已复现确认 |
| A-13 | P2 | 网页版 | 4 | `one-shot-live-layout-read.ts:679-688,763-772,1206-1215`; `one-shot-layout-apply.ts:3648-3651,3708-3713,5309-5355` | 实时检查与套用存在 3 处规则分叉（4+ 结束语空行、无标题附件、NBSP 空段） | 已复现确认 |
| A-14 | P2 | 网页版 | 4 | `one-shot-layout-apply.ts:5195` | 删去 ≥4 空段后 `index >= reportedCount - 2` 失守，越界项误报编号未确认 | 已复现确认 |
| A-15 | P2 | 网页版 | 4, 5 | `one-shot-layout-apply.ts:2387-2416` | `fitNativeTable` 的 60 秒轮询循环忽略 `deadlineAt` | 已复现确认 |
| A-16 | P2 | 网页版 | 4, 5 | `wps-reader.content.tsx:874-875,920-942,975-978,1070-1076,1215`; `Sidebar.tsx:1235` | `liveReadBusy`/`mutationOwner` 并发竞态与未核对构建 8 次重复复查放大 | 静态代码确证 |
| A-17 | P2 | 网页版 | 2 | `one-shot-reveal.ts:233-251,499-526` | 未排版页含隐藏删除修订时 `executeOneShotReveal` 提前返回 `stage: 'content'` | 已复现确认 |
| A-18 | P2 | 网页版 | 3 | `one-shot-numbering-read.ts:150,159-163`; `one-shot-numbering-convert.ts:260-266,370-376` | 编号读取漏校 `validListId`（12-26 #04 遗漏）；编号转换孤立高代理吞 `\r` | 已复现确认 |
| A-19 | P2 | 共享层/网页版 | 2, 6 | `local-resolver.ts:75-86`; `wps-reader.content.tsx:2097-2127`; `messages.ts:1485-1492` | `expandedSuggested` 可超 2048，触发注入前 `payload-invalid` 却误锁页 | 已复现确认 |
| A-20 | P2 | 网页版 | 2 | `one-shot-write.ts:952-955,970-978` | `verifyNativeBoundary` 按 LF 长度切分，CRLF 拆段写入后必失败锁页 | 已复现确认 |
| A-21 | P2 | 网页版 | 7, 8 | `popup/App.tsx:396-412,429-455`; `model-discovery-cache.ts:44-63`; `provider-store.ts:838-848` | OAuth 刷新触发 `storage.onChanged` 导致手动模型发现结果被静默丢弃 | 已复现确认（缓存层） |
| A-22 | P2 | 共享层 | 7, 8 | `review-ui.ts:216-234,259-260` | `/\blength\b/u` 误将上游上下文超限归类为输出截断，反建议提高输出上限 | 已复现确认 |
| A-23 | P2 | 网页版 | 8 | `popup/App.tsx:113-131,666-673`; `background-handler.ts:511-513` | `deviceFailureText` 读错字段致 6 条提示成死代码，缺 `'expired'`；`startOAuth` 缺空值校验 | 静态代码确证 |
| A-24 | P2 | 网页版 | 8 | `popup/App.tsx:790-802,1054` | `reauthorize()` 绕过 `runAction` 互斥锁，授权等待期可并发覆盖草稿 | 静态代码确证 |
| A-25 | P2 | 共享层 | 1, 9 | `diagnostics.ts:32-37` | `MODEL_ID_SECRET_LIKE` 放行 UUID Key（方舟等）及无 scheme 内网 IP:端口 | 已复现确认 |
| A-26 | P2 | 共享层/网页版 | 6 | `messages.ts:165-167,1159-1169,1407-1409,1550-1571`; `wps-reader.content.tsx:1487,1514` | `isBackgroundResponse` 未验核稿 Schema；`parseChatRequest` 触发 getter；`isPlainObject` 缺原型校验 | 已复现确认 |
| A-27 | P2 | 工程与文档 | 12, 13 | `desktop-boundary-gate.mjs:35-43`; `content-storage-gate.mjs:9`; `verify-build.mjs:139`; `main-world-write-gate.mjs:10-15` | 3 个安全门禁存在正则绕过盲区（无分号 `export type`、`?.`/方括号存储与写调用） | 已复现确认 |
| A-28 | P3 | 网页版 | 2 | `background.ts:383-391`; `one-shot-reveal.ts:11-16,38-40,283-360,676`; `wps-reader.content.tsx:2196-2201,2293-2298,2354-2363,2413-2414` | `reveal` 缺 `deadlineAt`；延时复读缺会话校验；编号转换缺 W02 同步最终门禁 | 静态代码确证 |
| A-29 | P3 | 网页版/共享层 | 2, 3, 4, 7 | `one-shot-write.ts:558-586`; `numbering-context.ts:153-168`; `one-shot-numbering-convert.ts:396-399`; `one-shot-layout-apply.ts:4126,4181-4215`; `one-shot-live-layout-read.ts:641-665,928-945`; `model-capabilities.ts:25,48-51,59`; `redirect-locked-fetch.ts:195-242`; `deepseek-adapter.ts:269-280` | 非关键边界细节、元数据与适配器分叉、非 200 流式事件/用量重复上报 | 静态代码确证 |
| A-30 | P3 | 网页版 | 8, 9 | `wps-reader.content.tsx:1012-1015,1087-1097,2447-2449,2539`; `popup/App.tsx:125`; `diagnostics.ts:199-208` | 侧栏误报网络错误/旧保存提示/旧错条、`sendChat` 限制更严、`diagnostics.ts` 漏提新标签 | 静态代码确证 |
| A-31 | P3 | 网页版 | 14 | `model-list-store.test.ts:19-74`; `live-layout-read.test.ts:274`; `apply-lock.test.ts:22-56` | Node 22 测试不可移植、恒真断言、mock 循环及多处反向回归缺口 | 静态代码确证 |
| A-32 | P3 | 网页版/共享层 | 15 | `one-shot-weboffice-read.ts`; `layout/values.ts:21-61`; `write-transaction.ts:141,186`; `one-shot-layout-apply.ts` (6,042 行); `wps-reader.content.tsx` (2,823 行) | 死代码、原生上限常量分叉及超巨型函数（前次 `A-15` 未修） | 静态代码确证 |
| A-33 | P3 | 工程与文档 | 16 | `PROJECT.md:28`; `M4:137`; `M6:112,124`; `ADR-001:28,41`; `LICENSE.txt:3`; 工作区 | 文档/证据/许可日期漂移与大量未提交生产文件、13 个 `.DS_Store`（前次 `A-14` 未修） | 静态代码确证 |

---

## 5. 分维度深度审查详情（维度 1–16）

> **说明**：每一条复现输出均来自本轮在 `.tmp-audit/` 运行的临时 Vitest 探针（运行结束后已彻底删除）；所有测试输入均为显式虚构合成数据。

### 维度 1：十大安全不变量核验

已核查第 3 节矩阵所列全部执行点；安全策略整体框架严密，`sender-policy.ts`、常驻 MAIN 脚本只读、`storage.local` 的 `TRUSTED_CONTEXTS` 约束、敏感 POST 禁用重定向与 Cookie 隔离均落地。违反或削弱不变量的具体缺陷见维度 2、3、4、6、9、13 的 **A-01、A-02、A-03、A-04、A-05、A-06、A-07、A-16、A-19、A-25、A-27、A-28**。

### 维度 2：WPS 文本读取、定位与安全写入（M2 / M4 / ADR-002）

**已核查通过项**：常驻 MAIN 只读（`wps-read.ts`、`revision-stable-read.ts`）；单次写入 `numberingGuard` 零 `await` 实时原生核对（W04 修复有效）；`executeOneShotWrite` 与 `executeOneShotNumberingConvert` 已接入 `deadlineAt`（W03 修复有效）；`acceptAllIssues` 取消、仅跳过确认未派发结构拒绝项的逻辑一致。

#### A-01（P0 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：2, 3 ｜ **同类波及面**：单条接受与任何经冻结编号后进入普通 `resolveIssues` 的编号修改卡（12-26 #01 遗漏）
- **位置**：`entrypoints/wps-reader.content.tsx:1968-1986,2004-2020`；`src/review/core/numbering-context.ts:246-259`；`src/review/core/source-locate.ts:36-53`
- **问题**：已冻结为文字的编号修改卡丢弃 `change.lineText` 与 `located.line`，`findPreferredOccurrences` 按独立词匹配静默改错无关段落。
- **触发场景与复现路径**：文档原为第 1 行 `[auto: 一、]总则`、第 2 行 `[auto: 二、]A10方案`、第 3 行 `见三、A1`。模型生成卡 0（改第 3 行 `三、A1`→`二、A1`）、卡 1（改第 1 行并连带把第 2 行冻结为文字 `二、A10方案`）、卡 2（`oldLabel: '二、', newLabel: '（二）', rest: 'A1', lineText: 'A10方案'`）。先后接受卡 0、卡 1 后再接受卡 2：`locateNumberingChange` 正确定位 `{ line: 2, typed: true }`，但 `wps-reader.content.tsx:1984` 置 `numberingChange: undefined` 后仍把短摘录 `二、A1` 交给 `resolveIssues`；因第 2 行 `二、A10方案` 后紧跟 `'0'` 未过 `isStandaloneMatch`，第 3 行 `见二、A1` 成为唯一独立命中，最终静默改坏第 3 行。
- **证据**：临时探针输出：
  `REPRO A-01: { located: { line: 2, typed: true }, resolvedStart: 14, resolvedText: '见二、A1', line2Start: 6, wrongLine3Start: 14 }`（`located` 指向第 2 行起始 6，`resolveIssues` 却落到第 3 行起始 14）。
- **建议最小修复与必补测试**：在 `wps-reader.content.tsx:1984` 用 `fullBody = change.lineText ?? change.rest` 构造 `originalText = oldLabel + fullBody`、`suggestedText = newLabel + fullBody`，并在 `resolveIssues` 后硬校验 `resolved.normalizedRange.start` 等于 `freshSnapshot.normalizedText` 中 `located.line` 的行首偏移，不符则在派发前拒绝。在 `tests/entrypoints/reveal-accept.test.ts` 与 `tests/review/core/numbering-context.test.ts` 补上述 3 行劫持反向用例。

#### A-03（P1 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：1, 2, 3, 6 ｜ **同类波及面**：同时影响 `write`、`numbering-convert`、`numbering-read`、`reveal`（`layout-apply` 已于前次 A-08 修复）
- **位置**：`entrypoints/background.ts:318,344,359,397`；`src/review/messages.ts:1193-1283`（含 `:1226` 零宽 `restoreRange`）；`src/review/numbering-messages.ts:121-122,148-151`；`entrypoints/wps-reader.content.tsx:2139-2145,2381-2385`
- **问题**：不可信 MAIN 结果可伪造后台专属错误码 `target-changed`/`target-ambiguous`/`inject-failed`，使写路径清掉 `dispatched = false` 绕过 `writeLocked`；`restoreRange` 允许零宽（`range.end < range.start`）。
- **触发场景与复现路径**：被篡改或异常的 MAIN 注入在写入后返回 `{ ok: false, errorCode: 'target-changed' }` 或 `'target-ambiguous'`。后台未区分来源直接转发，页面走“注入前拒绝”分支清零 `dispatched` 而不锁页。
- **证据**：临时探针断言全部 4 个解析器均放行 `target-changed` 与 `target-ambiguous`；`REPRO A-03: { zeroWidth: { ok: true, textAfter: '甲乙', restoreRange: { start: 1, end: 1 } } }`。
- **建议最小修复与必补测试**：为 4 个解析器增加 `fromMain: true` 模式（或拆出独立 `parseMain*`），拒绝后台专属错误码并分别兜底为 `verify-failed`（写/转换）、`inject-failed`（编号读）、`api-unsupported`（定位）；**2026-12-27 修正**：`messages.ts:1226` **保留** `range.end < range.start` 以允许合法纯删除返回零宽 `restoreRange: { start: n, end: n }`，改为在侧栏恢复派发前拒绝 `restoreRange.end <= restoreRange.start` 并直接进入 `uncertain`。在 `tests/entrypoints/background-write.test.ts` 补 4 个入口的伪造错误码用例，在 `tests/entrypoints/reveal-accept.test.ts` 补纯删除零宽结果通过与恢复拦截用例。

#### A-04（P1 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：1, 2 ｜ **同类波及面**：原生跨段合并/拆段/删空段
- **位置**：`src/wps/one-shot-write.ts:844-901,931-985,1005-1031,1176-1177`
- **问题**：原生跨段写入在 `inspectNativeBoundary` 后经过多次 `await` 缺乏零 `await` 同步复核，且写后 `verifyNativeBoundary` 漏查字符格式、视图模式和内容控件。
- **触发场景与复现路径**：在 `Range(0, 7)` 异步返回期间，第 2 段 `bold` 变为 `true`（或切到非隐藏视图、插入内容控件、出现自动编号）。`:1177` 仍直接执行合并，且 `verifyNativeBoundary` 只核对 `mapping.text` 与段落签名，竟返回 `{ ok: true }`。
- **证据**：临时探针输出：
  `REPRO A-04: { rangeCalls: 7, mutated: true, writes: 1, res: { ok: true, textAfter: '第一段第二段\r末段\r', restoreRange: { start: 0, end: 6 } } }`。
- **建议最小修复与必补测试**：在 `:1031`（最后一次 `await range.Text` 之后、`:1177` 之前，零 `await`）同步重跑 `nativeModel()`、重核 `raw`、段落签名、`characterSignature`、`isRevisionHiddenMode()`（修订模式时）及 `contentControls.collect()`，不符返回写前 `boundary-unsupported`。补 `tests/wps/native-boundary-write.test.ts` 异步中途变粗/加编号/加控件用例。

#### A-05（P1 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：1, 2 ｜ **同类波及面**：`splitEdit` 所有逐处写入（含后续 hunk）
- **位置**：`src/wps/one-shot-write.ts:1185-1225`
- **问题**：分片写入 `hunks` 循环在 `await rangeFn`/`await target.Text` 前获取 `traceState()`，赋值前未同步复核文档整体状态。
- **触发场景与复现路径**：修订文档 2 处修改，取第 1 处 `Range(8, 9)` 期间段落外文字 `'标题旧'` 改为 `'标题新'`。单处写入路径会在赋值前拒写，但分片写入直接执行 `target.Text = '处'` 后再因 `keptAround` 失败而锁页。
- **证据**：临时探针输出：
  `REPRO A-05: { mutated: true, writes: [ { start: 8, end: 9, text: '处' } ], res: { ok: false, errorCode: 'verify-failed' } }`。
- **建议最小修复与必补测试**：在 `await target.Text` 之后、`assigned = true` 之前同步调用 `traceState()`，要求 `raw` 与 `mask` 均与先前 `state` 完全一致（首处赋值前另要求 `revision.current()` 为真）。在 `tests/wps/split-write.test.ts` 补对应 TOCTOU 用例。

#### A-06（P1 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：1, 2, 5 ｜ **同类波及面**：12-26 #02（`startReview`）与 W08（`sendChat`）的同类遗漏
- **位置**：`entrypoints/wps-reader.content.tsx:1231-1241`
- **问题**：`refreshShownText()`（侧栏 `pointermove` 或套用收尾触发）提交新快照前既不核对 `confirmWpsTarget(owner)`，也不比对读取前 `rawText`。
- **触发场景与复现路径**：① WPS iframe 在 `document-invalidated` 到达前已从 Doc A 切到 Doc B，悬停侧栏即可把 Doc B 正文提交进 Doc A 会话（旧目标/卡片/版式报告仍挂 Doc A；**用户独立复核已复现**）；② `requestFreshRead()` 读到旧文 `T1` 挂起期间发生写入并提交 `T2` 的回滚路径（因现有 `requestFreshRead()` 串行队列与 `commitSnapshot()` 代际保护，**独立复核未复现，列为待验证防御性风险**）。
- **证据**：`wps-reader.content.tsx:1238-1240` 在 `await requestFreshRead()` 后直接执行 `if (await owner.commitSnapshot(fresh.text)) render()`，无 `confirmWpsTarget` 与 `owner.snapshot().rawText === beforeRead` 判定（对照同文件 `sendChat` 的防回滚判断）。
- **建议最小修复与必补测试**：保存 `beforeRead = before.rawText`；复读后先调 `confirmWpsTarget(owner)`（`changed` 即失效会话，`unknown` 即返回），再核 `isCurrentDocument && mutationOwner === null && !layoutApplyBusy && !layoutBusy && owner.snapshot().rawText === beforeRead` 后提交。补 `tests/entrypoints/reveal-accept.test.ts` 两类场景测试。

#### A-17（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：2
- **位置**：`src/wps/one-shot-reveal.ts:233-251,499-526`
- **问题**：未排版页含隐藏删除修订时，`executeOneShotReveal` 在原始 `contentText` 中提前返回 `stage: 'content'`，使 `:499` 的 `readRevisionSnapshot` 不可达。
- **证据**：临时探针（`Content.Text` 含 `'应当旧措辞及时办理。'`、无 `forEachHintInRange`）：
  `REPRO A-17: { ok: false, errorCode: 'range-mismatch', stage: 'content' }`。另 `:512` 在 EOL 重定位时拒绝重复摘录，即使定位只需跳至首处。
- **建议最小修复与必补测试**：把 `readRevisionSnapshot(contentText)` 提前到 `:233` 之前，当 `revision !== null` 时跳过原始 `contentText` 提前返回，并允许修订路径跳转首个命中。补 `cached = false` 的 `one-shot-reveal.test.ts` 用例。

#### A-19（P2 · 已复现确认）
- **归属端**：共享层/网页版 ｜ **维度**：2, 6
- **位置**：`src/review/core/local-resolver.ts:75-86`；`entrypoints/wps-reader.content.tsx:2097-2127`；`src/review/messages.ts:1485-1492`
- **问题**：`resolveIssues` 未约束 `expandedSuggested.length <= 2048`，导致合法候选扩边后被后台 `parseWriteRequest` 在注入前拒收为 `payload-invalid`，而 `runAcceptIssue` 无条件把 `!rawResponse.ok` 判作 `uncertain` 锁死页面。
- **证据**：临时探针（`originalText` 2040 ASCII，`suggestedText` 2048 ASCII，含非独立重复项致扩边 1 字）：
  `REPRO A-19: { origLen: 2041, suggLen: 2049, parseWriteRequest: { ok: false } }`。
- **建议最小修复与必补测试**：`local-resolver.ts:85` 拒绝 `expandedSuggested.length > MAX_SOURCE_CONTEXT`；`runAcceptIssue` 派发前检查 `rawOriginal.length <= 2048 && writeSuggested.length <= 2048`；收到后台明确注入前 `payload-invalid` 时清零 `dispatched = false` 不锁页。

#### A-20（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：2
- **位置**：`src/wps/one-shot-write.ts:952-955,970-978`
- **问题**：`verifyNativeBoundary` 按归一化 LF 长度 `afterVisible.length` 切分 `mapping.text`，在 CRLF 文档拆段时成功写入后再复核必失败锁页（`:953` 合并同样误判）。
- **证据**：临时探针（`'甲乙\r\n丙\r\n'` 拆段 `'甲乙'`→`'甲\n乙'`）：
  `REPRO A-20: { writes: [ { start: 0, end: 1, text: '甲\r\n' } ], rawAfter: '"甲\\r\\n乙\\r\\n丙\\r\\n"', res: { ok: false, errorCode: 'verify-failed' } }`。
- **建议最小修复与必补测试**：参考同文件 `:1266-1270`，按 `\r\n` 步长 2、其他字符步长 1 计算 `beforeSpanEnd` 与 `afterSpanEnd`。补 CRLF 拆/合段用例。

#### A-28（P3 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：2
- **位置**：`entrypoints/background.ts:383-391`；`src/wps/one-shot-reveal.ts:11-16,38-40,283-360,676`；`entrypoints/wps-reader.content.tsx:2196-2201,2293-2298,2354-2363,2413-2414`
- **问题**：① `executeOneShotReveal` 未接 `deadlineAt`，30 秒超时后迟到的 `Range.Select()`/`SetRange()` 仍可能抢走选区干扰后续写入；② 3 处 300ms 结算等待后未再检 `isCurrentDocument`，失效会话仍发读请求消耗 `RequestIdLedger`；③ `runNumberingConversion` 在 `:2362` 置 `dispatched = true` 前缺少 `runAcceptIssue` 那样的 W02 同步最终门禁。
- **建议最小修复与必补测试**：给 `OneShotRevealArgs` 补 `deadlineAt`；300ms 睡醒后与派发编号转换前各补同步守卫。

### 维度 3：自动编号读取、核稿映射与编号转换（2.1.59 / 2.1.69）

**已核查通过项**：`one-shot-numbering-convert.ts` 对 `list_id`/`baseList`、去编号命令自带字段、`contentControls` 写前重核、`isMatchingNumberingConvertPlan` 双端校验与 `labelsBefore` 核对到位；已保存 DOCX 编号解析（`docx-archive.ts`、`numbering-xml.ts`、`docx-numbering*.ts`）有界防炸弹、防域/文本框/移动修订/循环。本维度缺陷见 **A-01**（P0）、**A-03**（P1），以及下述 **A-18**（P2）和 **A-29**（P3，含 `numberingWritePlan` 拆段越界索引与缩进可读性晚检）。

#### A-18（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：3 ｜ **同类波及面**：12-26 #04（`one-shot-numbering-convert.ts`）的读取端遗漏
- **位置**：`src/wps/one-shot-numbering-read.ts:150,159-163`；`src/wps/one-shot-numbering-convert.ts:260-266,370-376`
- **问题**：① `numbering-read` 未复用 `validListId`，若 `list_id` 与 `node.rawListId` 同时为 `-1`、`""`、空白或控制字符仍返 `ok: true`；② `numbering-convert` 对段首高代理未验证其后存在可见低代理且非 `\r`，误取 `width = 2` 吞入段落标记 `\r`。
- **证据**：临时探针输出：
  - `REPRO A-18a: { ok: true, paragraphs: [ { line: 1, level: 0, label: '一、', pattern: '%1、' } ], tableLines: [] }`（`list_id = -1`）
  - `REPRO A-18b: { writes: [ { start: 0, end: 2, text: '（一）\ud840\r' } ], convRes: { ok: true, converted: [ [Object] ] } }`（段首孤立高代理 `\uD840` 吞入 `\r`）
- **建议最小修复与必补测试**：在 `one-shot-numbering-read.ts` 引入 `validListId` 并同时校验 `listId` 与 `node.listId`；在 `one-shot-numbering-convert.ts` 预检阶段按 UTF-16 码元拒绝孤立代理或后续低代理不可见/越界。

### 维度 4：实时版式检查与公文版式套用（M7 / M8 / M9 / ADR-004 现状）

**已核查通过项**：2.1.60 起格式检查仅依据当前编辑器；`LAYOUT_APPLY_FAIL_STAGES` 13 项阶段在 MAIN/消息/诊断间完全对齐；`apply-lock.ts` 严格区分写前错误集与锁页集；注入函数自包含且无页面全局缓存（前次 A-12 已修）；长文编辑器中途重载 `editorDocumentReplaced` 中断逻辑正确；核心正则（表题、文种词、落款日期/署名/联系人/结束语、同段标题分割、附件缩进与颜色）在实时检查与套用间基本同步。

#### A-02（P0 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：1, 4 ｜ **同类波及面**：所有套用触发的段首空格清理与主送前补空行
- **位置**：`src/wps/one-shot-layout-apply.ts:1305-1525`（`clearLeadingSpaces`，尤 `:1374-1402,1480,1501-1515`）、`:4933-4968`（`prependCarriageReturn`，尤 `:4950-4964`）
- **问题**：`clearLeadingSpaces` 与 `prependCarriageReturn` 绕过 `trackedViewOk()`、`contentControls` 或隐藏删除修订守卫。
- **触发场景与复现路径**：
  - (a) 修订开启且非最终视图（`track: true, finalView: false`）+ `'  正文。\r'`：`clearLeadingSpaces` 不检 `trackedViewOk()` 直接发起文本删除；在真实非最终视图下删除痕仍可见，将触发 `leading-spaces@N:s` 锁页。
  - (b) 最终视图 + 段首隐藏删除 `'删'` 后接可见空格（`'删  正文。\r'`）：子范围不匹配后落入整段重写 `holder.Text = '正文。\r'`，抹除隐藏修订 `'删'`。
  - (c) 最终视图 + 无空行主送段含隐藏删除 `'旧'`（`'旧各部门：\r'`）：`prependCarriageReturn` 只比对可见投影 `expected` 而不检 `end - start === expected.length`，直接整段重写 `'\r各部门：\r'`，抹除 `'旧'`。
  - (d) `contentControls` 非空（`controls: true`）：`clearLeadingSpaces` 仍改写受控区域内空格。
- **证据**：临时探针 4 项子测试全部复现：
  - `REPRO A-02a: { ok: true, textWrites: [ '' ], ... }`（非最终视图仍派发文字写入）
  - `REPRO A-02b: { res: true, after: '正文。\r', hidden: undefined }`（`'删'` 与 `hidden` 丢失）
  - `REPRO A-02c: { res: true, afterTexts: [ '关于做好有关工作的通知\r', '\r', '各部门：\r', '正文。\r' ] }`（`'旧'` 丢失）
  - `REPRO A-02d: { textWrites: [ '' ], after: '受控正文。\r' }`（受控文本被改写）
- **建议最小修复与必补测试**：把 `trackedViewOk` 与 `editable()`/`hasNoControls` 提升为共享守卫，接入 `clearLeadingSpaces` 与 `prependCarriageReturn`；已核对构建上只要 `end - start !== paragraphText.length` 就禁止整段重写（改按 `nativeVisibleChars` 或 `signatureAnchor` 定位首个可见字符）。在 `tests/layout/signature-spacing.test.ts` 补 4 个反向用例。

#### A-07（P1 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：1, 4
- **位置**：`src/wps/one-shot-layout-apply.ts:2679-2712`（`nativeVisibleChars`）、`:2723-2785`（`nativeHeadingBold`）、`:2812-2885`（`nativeCharacterReset`）、`:5736-5825`（`refixNumberedLineSpacing`）、`:5827-6010`（`alignAttachments`，尤 `:5836-5846,5993`）
- **问题**：4 条原生 `formatOp` 写入通道漏检 `contentControls`、`getBodyRange` 与完整 `selInfo` 可编辑标记（`alignAttachments` 仅在 `target.hidden === true` 时才检查 `hasNoControls`）。
- **证据**：临时探针在 `controls: true` 下运行套用，输出：
  `REPRO A-07 opTypes dispatched with controls=true: [ 0, 9, 55, 56, 101, 102 ]`（加粗、字色、缩放、字距、附件左右/首行缩进全部直接派发；`refixNumberedLineSpacing` 同缺 `contentControls` 检查）。
- **建议最小修复与必补测试**：抽统一 `nativeEditableContext()` + `hasNoControls(pos, len)` + `inMainBody(pos, end)` 供 4 处无条件调用；在 `nativeVisibleChars` 与 `refixNumberedLineSpacing` 的 `current()` 补 `ps[0].good === true` 及表格标记拒绝。

#### A-08（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：4 ｜ **同类波及面**：与 12-14 W07 同类 RegExp `/u` 代理对陷阱
- **位置**：`src/wps/one-shot-layout-apply.ts:5967`；`src/wps/one-shot-live-layout-read.ts:630,817`
- **问题**：`/[\uD800-\uDFFF]/u` 在 `/u` 标志下将合法代理对（如 CJK Ext-B `𠀀`、Emoji）解码为单码点而返回 `false`，导致 `alignAttachments` 索引 `xs` 偏移写入错误缩进、`live-font` 未将星平面字符标为未知。
- **证据**：临时探针验证 `/[\uD800-\uDFFF]/u.test('附件：𠀀1.') === false`；
  - `REPRO A-08 live-font on astral char`: `status: 'match'`（`:630` 未压入 `undefined`）
  - `REPRO A-08 alignAttachments indent cmds`: `[ [101, 96], [102, -64], [101, 96], [102, -16], [101, 97.5], [102, -97.5], [101, 97.5], [102, -30] ]`（未跳过，且因按 9 个字形宽索引 UTF-16 偏移导致写入错误缩进）。
- **建议最小修复与必补测试**：改为逐码元扫描（`c >= 0xd800 && c <= 0xdfff`）或去掉 `/u` 标志（同时匹配星平面范围）。补含 `𠀀` 的附件隐藏删除与实时字体检查用例。

#### A-09（P1 · 已复现确认）
- **归属端**：共享层/网页版 ｜ **维度**：4, 10 ｜ **同类波及面**：`one-shot-live-layout-read.ts` 与 `one-shot-layout-apply.ts` 两份拷贝同时受影响
- **位置**：`src/wps/one-shot-live-layout-read.ts:217-290,354-384`；`src/wps/one-shot-layout-apply.ts:720-793,857-887`
- **问题**：`widthFixes` 在重复裸域名查询参数加中文轻分隔符（如 `a.cn?x，`.repeat(N)）时，`tentative = true` 扫至文末后回退 `lastCommitted`，外层对每个 `?` 重复扫描，呈 $O(n^2)$ 退化。
- **证据**：离线微基准实测（`executeOneShotLiveLayoutRead`）：

  | `N`（重复次数） | 字符长度 | 耗时（ms） | 相对翻倍倍率 |
  |---:|---:|---:|---:|
  | 500 | 3,500 | 68.9 ms | — |
  | 1,000 | 7,000 | 163.3 ms | 2.37× |
  | 2,000 | 14,000 | 618.5 ms | 3.79× |
  | 4,000 | 28,000 | **2,510.4 ms** | **4.06×** |

  100 KiB 同类输入独立复测实测耗时 **19.4 秒**（初版“超过 30 秒”为外推估算，已按实测修正；仍远在 1,000,000 字符上限之内）。
- **建议最小修复与必补测试**：对 `tentative` 前瞻增加硬上限或记录已失败探测的最远偏移，确保每个字符在试探态最多扫描常数次。将 `"a.cn?x，".repeat(3000)` 纳入 `tests/layout/width-rule-consistency.test.ts`（断言 < 50 ms）。

#### A-11（P2 · 已复现确认）
- **归属端**：共享层/网页版 ｜ **维度**：4
- **位置**：`src/wps/one-shot-live-layout-read.ts:273-279,325,354-384`；`src/wps/one-shot-layout-apply.ts:776-782,828,857-887`
- **问题**：`widthFixes` 的 `isNonAsciiIdn` 涵盖全部汉字与全角数字，导致裸域名、邮箱回溯及 `tentative` 遇 `/` 三类规则吞噬正常中文半角标点与全角数字，造成漏检漏改。
- **证据**：临时探针输出：
  - `'工作已完成.是否同意?请批示,谢谢!'` → `{ status: 'mismatch', observed: '半角标点1处' }`（漏 `.`、`?`、`,`，仅检出 `!`）
  - `'请于２０２６年前发至office@example.com。'` → `{ status: 'match', observed: '符合' }`（4 个全角数字全漏）
  - `'请访问https://a.com/x，如:1/2比例，请核实!'` → `{ status: 'mismatch', observed: '半角标点1处' }`（漏 `:`，仅检出 `!`）
- **建议最小修复与必补测试**：将全角 ASCII（`0xff01..0xff5e`）排除出 `isNonAsciiIdn`；无 scheme/www 的国际化裸域名收紧为真实中文 TLD 白名单；邮箱左回溯遇汉字后停在 `.` 或不再混接 ASCII；`tentative` 模式遇冒号等散文标点即断开。

#### A-12（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：4
- **位置**：`src/wps/one-shot-layout-apply.ts:2723-2755,2812-2833,5386-5420`
- **问题**：`clearLeadingSpaces` 后原生模型可能滞后 60–120 ms，但 `nativeHeadingBold` 与 `nativeCharacterReset` 未做沉降重试，且 `nativeCharacterReset` 在 `nativeVisibleChars` 返回 `undefined` 时静默返回 `'none'` 不计入未完成警告。
- **证据**：临时探针（`nativeLagMs: 120, idleHost: true`，`'  正文。\r'` 设颜色 `#333333`）：
  `REPRO A-12: { res: { ok: true, summary: '...字体:4/4' }, colorAfter: '#333333' }`（颜色未改，摘要亦无 `字体颜色:未完成`）。
- **建议最小修复与必补测试**：参照 `readNumberingSettled` 增加 `nativeVisibleCharsSettled`（`Date.now() - lastTextChangeAt < 2000` 时有界重试至多 1 秒），在 `nativeHeadingBold` 与 `nativeCharacterReset` 中复用；无法读取且跳过时计入相应 `Skipped` 计数。

#### A-13（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：4
- **位置**：`src/wps/one-shot-live-layout-read.ts:679-688,763-772,1206-1215`；`src/wps/one-shot-layout-apply.ts:3648-3651,3708-3713,5309-5355`
- **问题**：实时检查与套用存在 3 处规则分叉，导致套用后反复复查仍持续报错或误排。
- **证据**：临时探针输出：
  - 结束语前 4 空行：`live: 'mismatch'（'正文后空3行；落款内空0行；结束语前空4行'）`，而 `apply` 因 `closing.length < 3` 截断置零，零文本写入（注：合成宿主在后续段落步骤报 `paragraph@13:s`，实际未删 4 行）。
  - 无主标题文档 `['一、工作情况\r', '附件：1.方案\r', '2.台账\r']`：`apply` 输出 `countsTitle: { detected: 1 }`，将 `'附件：1.方案'` 套作 22 磅居中公文标题，而 `live-read` 判为 `attachment`。
  - NBSP 空段 `'\u00a0\r'` 位于正文与落款之间：`apply` 把它当 `kind: 'text'`，输出 `afterCount: 10, writes: [ '\r\r\r某' ]`（额外多插 3 个空行，而 `live-read` 忽略该段）。
- **建议最小修复与必补测试**：对齐结束语空行上限（超过 3 行若拒绝删除应标记 `signatureSpacing = 'skipped'` 而非 `'compliant'`）；`apply` 中 `^附件[:：]` 与 `isTableCaption` 改为按 `applied > 1` 判定并对 `!titleDetected` 排除日期/联系人/主送/结束语；`visibleLines` 将未匹配可删正则但 `trim() === ''` 的段归为 `'barrier'` 或双端统一纳入 `\u00a0`。

#### A-14（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：4
- **位置**：`src/wps/one-shot-layout-apply.ts:5195`
- **问题**：`rangeBeyondDocument` 仅在 `index >= reportedCount - 2` 时调用；当 `normalizeDocumentWhitespace` 删除 ≥4 个空段且宿主 `Paragraphs.Count` 保持旧值时，越界旧项绕过检查并误报自动编号无法确认。
- **证据**：临时探针（`reportedCount: rows.length + 4` 且越界项返回超出文档末尾 Range）：
  `REPRO A-14: { summary: '自动编号:识别0段/未能确认3段（未确认段跳过），编号未确认:第5、6、7段，标题空行:已删除2行...' }`。
- **建议最小修复与必补测试**：记录 `normalizeDocumentWhitespace` 删除段落总数并放宽阈值，或在 `readNumberingSettled` 返回 `'unknown'` 时先补查一次 `rangeBeyondDocument`（常态零额外桥调用）。

#### A-15（P2 · 已复现确认）
- **归属端**：网页版 ｜ **维度**：4, 5
- **位置**：`src/wps/one-shot-layout-apply.ts:2387-2416`
- **问题**：`fitNativeTable` 的 60 秒轮询循环缺少 `assertBeforeDeadline()`（对比 `applyInheritedMargins:2196` 已有检查），导致 `deadlineAt` 到期后孤立轮询继续跑满 60 秒，并使后台 270 秒先超时而丢失 `table-fit@N:s` 诊断阶段。
- **证据**：临时探针（fake timers，`deadlineAt: +2500ms`，宽幅不收敛且不触发夹逼）：
  - `10000ms` 时：`{ settled: false, sendCalls: 1 }`
  - 最终耗时 `60150ms` 才返回 `{ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' }`。
- **建议最小修复与必补测试**：在 `:2388` 循环顶部加 `assertBeforeDeadline()`，并将 `timeout` 上限按剩余 `deadlineAt - Date.now()` 截断。

#### A-16（P2 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：4, 5
- **位置**：`entrypoints/wps-reader.content.tsx:874-875,920-942,975-978,1070-1076,1215`；`src/ui/Sidebar.tsx:1235`
- **问题**：① `startLayoutApply` 只等 `freshReadsIdle()` 不等 `liveReadBusy`，可在周期实时复查进行中并发注入套用；且套用结束时若 `liveReadBusy === true`，`.finally(() => refreshShownText(true))` 会提前与延后的复查并发；② `afterApplyRetryTimer` 与 `startLayoutRead()`（及 `Sidebar.tsx:1235` 按钮）未检查 `mutationOwner !== null`，可在文字写入期间并发发起读取与 `PageSetup` 桥调用；③ 未核对构建上 `live.length === 1`（仅 `live-state`）仍触发 `docreview-layout-read` 再重试 3 轮（共 8 次实时读 + 4 次 `PageSetup` 读）。
- **建议最小修复与必补测试**：`startLayoutApply` 前等待 `liveReadBusy` 清空；`startLayoutRead()` 与重试回调遇 `mutationOwner !== null` 时延迟或拒绝；`liveUnavailableReason === 'build-unverified'` 时不做 `retryAfterApply()`。

### 维度 5：会话管理、竞态与 MV3 Service Worker 生命周期（ADR-003）

**已核查通过项**：核稿复读串行排队（`requestFreshRead` 单在途 + 10 秒期限）；`ModelTasks` 按 `(tabId, documentId)` 归属 + 90 秒租约 + `AbortController` 回收；310 秒长流式生命周期回归 4/4 通过（`workerDebuggerAttached: false`）；`FrameRegistry`、`RequestIdLedger` 容量耗尽锁存到位；`storage.local`/`storage.session` 零 `storage.sync`/IndexedDB/localStorage。本维度缺陷见 **A-06**（P1）、**A-15**（P2）、**A-16**（P2）。

### 维度 6：跨上下文消息边界与信任校验

**已核查通过项**：`MESSAGE_CONTEXT` 与 `parseRequestMessage` 16 项消息类型 1:1 严格对齐；设置类消息严格限定扩展自身 `popup.html`/`options.html`；页面类消息与 `docreview-review-progress` 端口严格限定已批准 OA 固定源、`frameId === 0`、有效 `tabId` 与非空 `documentId`；无 `onMessageExternal` 与 `externally_connectable`。本维度缺陷见 **A-03**（P1），以及下述 **A-26**（P2）。

#### A-26（P2 · 已复现确认）
- **归属端**：共享层/网页版 ｜ **维度**：6
- **位置**：`src/review/messages.ts:165-167,1159-1169,1407-1409,1550-1571`；`entrypoints/wps-reader.content.tsx:1487,1514`
- **问题**：① `parseReviewResponse` 只校验 `isPlainObject(record.value)`，未调用 `validateGatewayResponse`，使 `isBackgroundResponse` 未履约其 TS 类型守卫（**范围限定**：生产适配器 `deepseek-adapter.ts:297` 已执行 Schema 校验，本项属纵深防御不足）；② `parseChatRequest` 未校验自有数据属性描述符，会执行 `content` getter；③ `messages.ts` 的 `isPlainObject` 缺原型校验（未像 `numbering-messages.ts:36-38` 限定 `Object.prototype` / `null`）。
- **证据**：临时探针输出：`REPRO A-26: { okBg: true, getterCalled: true, chatOk: true }`（输入 `{ ok: true, value: { junk: 1 } }` 及带 getter 的 `chat` 消息）。
- **建议最小修复与必补测试**：在 `parseReviewResponse` 内调用 `validateGatewayResponse`；`parseChatRequest` 改用 `hasExactOwnDataKeys(item, ['role', 'content'])`；收紧 `messages.ts` 的 `isPlainObject` 原型检查。

### 维度 7：多模型接入、认证、权限与流式协议（M6 / ADR-001）

**已核查通过项**：全部 4 个一次性升级迁移标记在 Background 与 Popup 均触发 `invalidateInitialization()`；`provider-store.ts` 锁序一致（`registry` → `credential:{id}`）并在锁内比对乐观基线；`origin-pruning.ts` 遇存储损坏/非数组、待处理 OAuth/Device 及 10 分钟保护窗均失败关闭；`device-auth.ts` 与 `redirect-locked-fetch.ts` 均防重定向、省略 Cookie 并严格脱敏上游错误。本维度缺陷见 **A-10**（P2）、**A-21**（P2）、**A-22**（P2）及 **A-29**（P3）。

#### A-10（P2 · 已复现确认）
- **归属端**：共享层 ｜ **维度**：7 ｜ **同类波及面**：DeepSeek、GLM Coding Plan、百炼 Token Plan、Kimi、MiniMax 及任何 `compat.stream: true` 的 `openai-completions` 接入（需对齐 `docs/contracts/M6-model-registry.md:54` 旧兼容策略）
- **位置**：`src/review/provider/api-adapters.ts:616-619,718-733,761-769,852-860,899-900`；`src/review/provider/deepseek-adapter.ts:158-164,271-283,353-366`
- **问题**：整包 SSE 解码器已按 `A-09` 拒绝无 `finish_reason: "stop"` 的裸 `[DONE]`，但生产实时增量 SSE 路径（`consumeCompletionsSseData` + `completionsAssemblyBody`）在遇到裸 `[DONE]` 时仍构造无 `finish_reason` 的 JSON 对象，随后被 `extractReview`/`openaiChoiceContent` 当作正常完成接受。注：`docs/contracts/M6-model-registry.md:54` 明确保留了缺结束字段的旧兼容响应，因此定级调整为 **P2**，须区分内置严格协议与自定义兼容模式。
- **证据**：临时探针使用 `preset-glm-coding-plan` 与仅含内容切片 + `data: [DONE]`（无 `finish_reason`）的 SSE 流：
  `REPRO A-10: { revOk: true, chatOk: true }`（核稿与对话均意外成功）。注：`tests/review/provider/deepseek-adapter.test.ts:575-597` 夹具同样遗漏了 `finish_reason: 'stop'`。
- **建议最小修复与必补测试**：在 `completionsAssemblyBody` 中要求 `state.finishReason !== 'stop'` 时返回 `undefined`，对齐整包解码器；更新 `deepseek-adapter.test.ts:575-597` 夹具并补充核稿/对话两条裸 `[DONE]` 失败断言。

#### A-21（P2 · 已复现确认缓存层）
- **归属端**：网页版 ｜ **维度**：7, 8
- **位置**：`entrypoints/popup/App.tsx:396-412,429-455`；`src/review/provider/model-discovery-cache.ts:44-63`；`src/review/provider/provider-store.ts:838-848`
- **问题**：在过期 OAuth/ChatGPT/SuperGrok 档案点击「手动更新模型列表」时，后台刷新 Token 会推进 `providerSecretGen:{id}`；Popup 的 `storage.onChanged` 立即触发 `modelCache.invalidate(id)` 并递增序列号，随后返回的成功模型列表被丢弃（或因 `bindingKeys.current` 仍持旧代际而被写入旧键并被下次 `reload` 删除）。
- **证据**：临时探针（`invalidate('p1')` 于 `load()` 挂起期间触发）：`REPRO A-21: { res: undefined }`（Popup 完整交错需静态代码与后续隔离 Chrome 用例核验）。
- **建议最小修复与必补测试**：发现响应返回实际凭据代际（或非敏感绑定版本）且 `storage.onChanged` 后区分「本页刚发起刷新引发的同账号续期」与「用户切换/断连/改 Key」，避免自杀式丢弃刚拉回的成功模型列表。

#### A-22（P2 · 已复现确认）
- **归属端**：共享层 ｜ **维度**：7, 8
- **位置**：`src/review/core/review-ui.ts:216-234,259-260`
- **问题**：`reviewFailureDetailKind` 用宽泛正则 `/\blength\b/u` 匹配任意上游错误文本，将「上下文窗口超限」误判为「输出截断」，反建议用户「提高输出上限」。
- **证据**：临时探针输出：
  `REPRO A-22: { kind: 'length', msg: 'AI 的输出达到长度上限，结果不完整。请在设置中提高输出上限或降低思考档位后重试。' }`（输入 `"This model's maximum context length is 128000 tokens"`）。
- **建议最小修复与必补测试**：将 `:230` 收紧为精确匹配适配器产生的本地标记 `detail === 'length-cap' || detail === 'length'`，并对 `context length` 错误单独归类提示缩减正文/切换更大上下文模型。

### 维度 8：前端 UI、并发草稿、交互体验与用户语言规范

**已核查通过项**：`secret-draft.ts`（Key 草稿绑定 `(profileId, authBinding, editToken)`）、`profile-draft.ts`（多标签三方合并）、`chat-compose.ts`（4000 UTF-16 码元上限、IME 组合态防护、草稿不丢失、20000 字代理安全截断提示）、`Sidebar.tsx` 主流程文案（剔除 `[source-*]` 内部标签）设计清晰。本维度缺陷见 **A-21**（P2），以及下述 **A-23**（P2）、**A-24**（P2）、**A-30**（P3）。

#### A-23（P2 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：8
- **位置**：`entrypoints/popup/App.tsx:113-131,666-673`；`src/review/background-handler.ts:511-513`
- **问题**：`background-handler.ts:511-513` 对所有设备码失败均设 `error: 'unauthorized'` 并把真实原因放在 `detail`，但 `deviceFailureText()` 只读取 `parsed.error`，导致 `AUTH_FAILURE_TEXT` 中 6 条设备码专用文案沦为死代码（一律显示“登录凭据无效”），且漏配 `'expired'` 映射；此外 `startOAuth`（`:666-672`）未对 `sendMessage` 返回做空值校验，也忽略了 `response.detail`。
- **建议最小修复与必补测试**：改为 `parsed.detail ?? parsed.error`，补充 `expired: '设备码已过期，请重新获取'`，对 `startOAuth` 响应做严格对象与枚举白名单校验，并补充单测。

#### A-24（P2 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：8
- **位置**：`entrypoints/popup/App.tsx:790-802,1054`
- **问题**：`reauthorize()` 未经 `runAction(...)` 互斥门禁，在权限弹窗挂起期间 `operationBusy` 仍为 `false`，用户可切换或编辑其他档案，授权返回后 `reloadRef.current(profile.id)` 会并发覆写当前草稿。
- **建议最小修复与必补测试**：将 `reauthorize` 包裹进 `runAction`（保持 `requestOrigins(...)` 在首个 `await` 前同步调用以保留 Chromium 用户激活），并补延迟 `permissions.request` 的互斥回归测试。

#### A-30（P3 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：8, 9
- **位置**：`entrypoints/wps-reader.content.tsx:1012-1015,1087-1097,2447-2449,2539`；`entrypoints/popup/App.tsx:125`；`src/ui/diagnostics.ts:199-208`
- **问题**：① `startLayoutRead` catch 块仍报“请检查网络后重试”及 `'network-error'`（2.1.60 起格式检查纯本地 IPC，无网络）；② `runNumberingConversion` 成功文案仍含“请核对后在 OA 中保存。”（与 2.1.67 去除侧栏保存提示决定不一致）；③ `startLayoutApply` 未清旧 `layoutError`；④ `sendChat` 要求 `sessionTargets` 非空（较 `startReview` 仅读模式更严）；⑤ `authFailureText` 回落输出原始英文代码 `code.slice(0, 40)`；⑥ `diagnostics.ts` 漏提 2.1.66–2.1.69 新增套用摘要标签（`全角半角`、`标题加粗`、`字距缩放`、`字体颜色`、`附件对齐`、`附件空行`等）。
- **建议最小修复与必补测试**：逐项对齐纯中文文案与 2.1.67/2.1.69 约定，在 `startLayoutApply` 清零 `layoutError`，并补齐诊断标签提取与断言。

### 维度 9：诊断信息白名单与隐私防泄漏

**已核查通过项**：除 `A-25` 和 `A-30⑥` 外，所有已发出的错误码、`write.stage`/`write.reason`/`write.cause`、`numbering.*`/`numberingConvert.*`/`reveal.*`、`LAYOUT_APPLY_FAIL_STAGES` 均已登记在 `src/ui/diagnostics.ts` 白名单中；`layoutDiagnostics` 不含自由文本、字体名、段落详情或锚点；HTTP 降级复制（隐藏 `textarea`）安全且用完即移除。

#### A-25（P2 · 已复现确认）
- **归属端**：共享层 ｜ **维度**：1, 9
- **位置**：`src/ui/diagnostics.ts:32-37`
- **问题**：`MODEL_ID_SECRET_LIKE = /:\/\/|^(?:sk|ak|pk|rk|key)[-_]|[A-Za-z0-9]{24,}/iu` 无法拦截 UUID v4 格式 API Key（连续字母数字最长仅 12 位，如火山方舟等厂商 Key）及不含 scheme 的内网 `host:port/path`。
- **证据**：临时探针输出（虚构 UUID 与 RFC 5737 示例地址）：
  `REPRO A-25: { uuid: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef', host: '192.0.2.10:8089/v1' }`。
- **建议最小修复与必补测试**：增加 UUID 正则、IPv4(+端口/路径) 与长连字符十六进制/随机串拒收规则，并在 `tests/ui/diagnostics.test.ts` 补反向用例。

### 维度 10：性能、算法复杂度与资源消耗

**已核查通过项**：`local-resolver.ts` / `source-locate.ts` 的 `expandToUniqueSlice` 有界（`MAX_UNIQUE_EXPAND=64`）；`splitEdit` 以 `(n+1)*(m+1) <= 1_000_000` 兜底；`one-shot-layout-apply.ts` 合并分组上限 16 段 / 8192 字。核心已实证性能缺陷为 **A-09**（P1，`widthFixes` 裸域名查询 $O(n^2)$）；另有 `one-shot-live-layout-read.ts` 在大文档未让出时无条件分配 `evidence`/`projections` 以及让出后同步全量 `JSON.stringify` 校验（归入 **A-29** 观察项）。

### 维度 11：WPS 桌面版专项深度审查

**按用户指令（只查网页版），本轮不审计 `wps-desktop/` 内部代码、安装/发布脚本、调试接口或 Chromium 104 兼容细节。** 网页侧与桌面版共享层的边界门禁见维度 12。

### 维度 12：双端共享边界与同步一致性（仅网页侧边界）

**已核查通过项**：`node scripts/desktop-boundary-gate.mjs` 与 `vitest run tests/wps-desktop/boundary.test.ts`（17/17）通过，`src/` 共享模块未混入扩展 API 或 WXT 导入。但边界门禁脚本自身存在正则绕过盲区，见维度 13 的 **A-27**。

### 维度 13：权限、构建门禁、打包产物、依赖与许可证

**已核查通过项**：`.output/chrome-mv3/manifest.json`（`manifest_version: 3`、固定 ID、`minimum_chrome_version: "111"`、`permissions: storage/scripting/webNavigation/identity`、零 `<all_urls>` / `web_accessible_resources` / `externally_connectable`）合规；生产依赖仅 `react`/`react-dom` `19.2.8`；28 个打包文件无 `.env`/`.map`/`.DS_Store`，含 12 枚厂商图标与 `react-LICENSE.txt`（仅 `public/provider-icons/LICENSE.txt` 日期漂移，见 A-33）。

#### A-27（P2 · 已复现确认）
- **归属端**：工程与文档 ｜ **维度**：12, 13
- **位置**：`scripts/desktop-boundary-gate.mjs:35-43`；`scripts/content-storage-gate.mjs:9`；`scripts/verify-build.mjs:139`；`scripts/main-world-write-gate.mjs:10-15`
- **问题**：3 个安全门禁存在正则绕过盲区（**范围限定**：属工程静态防护覆盖不足，不能据此认定当前生产代码已发生越权写入或越界存储访问）：① `desktop-boundary-gate.mjs` 的 `TYPE_ONLY_STATEMENT`（`[^;]*?` 配 `/s` 跨行）会让无分号 `export type` 吞掉下一行真正的运行时 `import`；`stripComments` 也不感知字符串/正则字面量内的 `/*`；② `content-storage-gate.mjs` 与 `verify-build.mjs` 漏检 `storage?.local` 和 `storage['local']`；③ `main-world-write-gate.mjs` 漏检方括号赋值（`r['Text'] = 'x'`）、可选调用（`d.Save?.()`）、属性别名赋值（`const f = r.Font; f.Name = ...`）。
- **证据**：临时探针全部绕过成功：
  - `findDesktopBoundaryViolations` 对 `"export type X = 1\nimport { y } from '../../src/wps/y'"` 返回 `[]`；
  - `assertNoContentScriptStorage` 对 `"browser.storage?.local.get('k')"` 和 `"browser.storage['local'].get('k')"` 均未抛错；
  - `assertMainWorldReadOnly` 对 `"r['Text'] = 'x'"` 和 `"d.Save?.()"` 均未抛错。
- **建议最小修复与必补测试**：`desktop-boundary-gate.mjs` 改用项目已安装的 `typescript` AST（`ts.createSourceFile`）解析运行时导入与标识访问；后两个闸门补齐 `?.`、方括号形式，并禁止常驻 MAIN 脚本引用 `.Font`/`.ParagraphFormat`/`.PageSetup` 任意属性。

### 维度 14：测试质量、回归覆盖与盲区分析

#### A-31（P3 · 静态代码确证）
- **归属端**：网页版 ｜ **维度**：14
- **位置**：`tests/review/provider/model-list-store.test.ts:19,30,40,56,74`；`tests/layout/live-layout-read.test.ts:274`；`tests/layout/apply-lock.test.ts:22-56`
- **问题**：① `model-list-store.test.ts` 未注入 `createInMemoryProviderLock()`，依赖 Node 24 原生 `navigator.locks`，在 `package.json:6` 声明的最低引擎 Node `22.13` 下将失败关闭；② `live-layout-read.test.ts:274` 断言 `expected !== '楷体_GB2312'` 为恒真断言（即便误判为 `h2`，`expected` 实为 `'楷体_GB2312不加粗'`）；③ `apply-lock.test.ts:22-56` 对错误码数组 `void error` 未真正验证错误码到 `stage` 的映射；④ 缺少对应 **A-01–A-27** 的反向失败断言（尤其伪造后台码、TOCTOU、隐藏删除+空格/主送、`contentControls` 派发 `formatOp`、代理对、$O(n^2)$、裸 `[DONE]`、CRLF 拆段等）。
- **建议最小修复**：为 `model-list-store.test.ts` 注入内存锁；修正恒真断言与 mock 循环；随各修复批次补齐反向回归用例。

### 维度 15：代码健康与结构可维护性

#### A-29（P3 · 静态代码确证）
- **归属端**：网页版/共享层 ｜ **维度**：2, 3, 4, 7
- **位置**：`src/wps/one-shot-write.ts:558-586`；`src/review/core/numbering-context.ts:153-168`；`src/wps/one-shot-numbering-convert.ts:396-399`；`src/wps/one-shot-layout-apply.ts:4126,4181-4215`；`src/wps/one-shot-live-layout-read.ts:665,641-656,928-945`；`src/review/provider/model-capabilities.ts:25,48-51,59`；`src/review/auth/redirect-locked-fetch.ts:195-242`；`src/review/provider/deepseek-adapter.ts:269-280`
- **问题集合（非关键边界与一致性细节）**：
  1. `one-shot-write.ts:558-586` 计算 `coveredSpan` 未做代理对回溯（跨隐藏删除修订修改 Emoji/罕见字时可能误拒绝为 `coordinates`）；
  2. `numberingWritePlan`（`numbering-context.ts:153-168`）拆段时 `after.length > before.length`，会把下方无关的自动编号段行号误判为 `knownAuto`；
  3. `one-shot-numbering-convert.ts:396-399` 在去编号写完后（`mutated = true`）才校验全部 6 个缩进键可读性，宜提前到写前预检并仅校验受影响轴；
  4. `joinAttachmentLead`（`:4126`）用 `findIndex` 只合并首个 `附件：` 块，`removeAttachmentBlanks` 用单一 `[regionStart, regionEnd]` 跨全部附件列表（中间有表格/控件会连带阻塞两侧）；
  5. `one-shot-live-layout-read.ts:665` 遇 `para_type === undefined` 判表格未知（而 `fitNativeTable` 允许），且让出后同步全量校验在大文档存在卡顿隐患；
  6. `modelCapabilities()` 对自定义 `openai-responses` 忽略 `thinkingFormat`（如 `'none'` 仍展示 6 档），对 `google-generative-ai` 宣称 `json-request` 但 `buildReviewBody` 未发送 `responseMimeType`；
  7. `redirect-locked-fetch.ts:195-242` 对非 200 流式响应仍触发 `onChunk`/`emitSseDataLines`，且 `deepseek-adapter.ts:269-280` 在非 200 分支重复调用 `emitUsage`。

#### A-32（P3 · 静态代码确证 · 前次 `A-15` 未修）
- **归属端**：网页版/共享层 ｜ **维度**：15
- **位置**：`src/wps/one-shot-weboffice-read.ts`（558 行）；`src/layout/values.ts:21-61`；`src/review/core/write-transaction.ts:141,186`；`src/wps/one-shot-layout-apply.ts`（6,042 行）；`entrypoints/wps-reader.content.tsx`（2,823 行）
- **问题**：① 死代码：`one-shot-weboffice-read.ts` 零生产引用（仅同名旧测试）、`ParagraphKind`/`ParagraphMetrics` 无生产调用、`shrinkRangeExcludingBreaks`/`locateUniqueRawRange` 零生产调用、2 个测试仍在删除已移除的 `globalThis.__docreviewLiveLayoutV2`、`tests/layout/style-run-plan.test.ts` 仅测 `experiments/` 原型；② 多份复制的原生快照上限漂移：`collectChpxs` 上限混用 `50_000` 与 `100_000`，`getMainTextLength` 混用 `500_000` 与 `1_000_000`（`revision-stable-read.ts` 为 `500_000`）；③ 两个超巨型单函数持续诱发平行逻辑漂移（如 `widthFixes`、角色识别与守卫漏接，即本轮 A-02/A-07/A-08/A-09/A-11/A-13 反复出现的根源）。
- **建议最小修复**：先清理零引用死代码、统一原生上限常量并抽共享纯函数；巨型文件按阶段拆分为有独立单测的子模块（`executeOneShotLayoutApply` 注入入口保持自包含构建/打包方案）。

### 维度 16：文档、证据、版本号与交付卫生一致性

#### A-33（P3 · 静态代码确证 · 前次 `A-14` 未修）
- **归属端**：工程与文档 ｜ **维度**：16
- **位置**：见第 7 节详表及第 2.2 节工作区状态
- **问题**：多处契约/ADR/许可日期与代码现状漂移，且工作区长期堆积 182 项未提交修改、20+ 个未跟踪网页生产/脚本/资产文件和 13 个 `.DS_Store`。
- **建议最小修复**：按第 7 节同步文档与 `public/provider-icons/LICENSE.txt`；清理 `.DS_Store` 并按功能批次梳理提交（提交前经用户确认）。

---

## 6. 网页版 ↔ 桌面版交叉排查表（网页侧边界视角）

按用户指令，本轮未审计 `wps-desktop/` 内部实现，但**以下 8 项缺陷位于共享层或网页/桌面共用规则中**，将来向桌面版同步或排障时须一并排查：

| 编号 | 共享模块 / 共用规则 | 同步桌面版时需核查点 |
|---|---|---|
| A-01 | `src/review/core/numbering-context.ts` + 接受时冻结编号卡逻辑 | 桌面版 `numbering-convert` / `review-controller` 冻结编号后是否同样丢弃 `lineText`/`located.line` |
| A-09 | `widthFixes` 规则（共享口径） | 桌面版 `live-rules.ts` / 排版全半角扫描若复用同版 `widthFixes`，同样存在 $O(n^2)$ 退化 |
| A-10 | `src/review/provider/api-adapters.ts`、`deepseek-adapter.ts` | 桌面版共用此适配器，修复后直接受益；须重跑桌面端流式回归 |
| A-11 | `widthFixes` 中文网址/邮箱规则 | 核查桌面版全半角规则是否同步复制了 `isNonAsciiIdn` / 邮箱左回溯 |
| A-19 | `src/review/core/local-resolver.ts` | 桌面版共用 `resolveIssues`，同样可能产生 `expandedSuggested > 2048` |
| A-22 | `src/review/core/review-ui.ts` | 桌面版共用错误归类文案，修复后双端同时受益 |
| A-25 | `src/ui/diagnostics.ts`（及桌面侧诊断白名单） | 确认桌面版 `wps-desktop/src/debug/diagnostics.ts` 的型号脱敏规则是否同样放行 UUID / 内网 IP |
| A-27 | `scripts/desktop-boundary-gate.mjs` | 直接保护共享层不被误引入扩展 API，升级为 TS AST 对双端边界均有益 |

---

## 7. 文档、证据与代码不一致清单

### 7.1 文档有、代码无

| 文档位置 | 文档说法 | 代码现状 |
|---|---|---|
| `docs/contracts/M6-model-registry.md:112`、`docs/adr/ADR-001-model-gateway.md:41` | Agent Plan 可在 Responses / Completions 间选择 | `preset-ark-agent-plan` 仅定义了 `openai-completions` |
| `PROJECT.md:28`、`docs/contracts/M4-text-write.md:137` | 仍写“修改区间不得覆盖已删除修订” | 2.1.67 / 2026-11-04 用户决定允许覆盖选区内旧删除修订（`ADR-002:32`、`M4:139`、`CHANGELOG.md:72` 已更新，`PROJECT.md:28` 与 `M4:137` 滞后冲突） |
| `docs/adr/ADR-001-model-gateway.md:28` | “模型发现结果只在 Popup 内存用于选项” | 2.1.69 已将最近一次成功的 id/名称列表持久化至 `storage.local`（`providerModelLists`，同文件第 42 行已补注，旧句未标废止） |
| `docs/contracts/M6-model-registry.md:124` | 声称三款方舟预设均用 `thinkingFormat: deepseek` | `preset-ark-api` 实际为 `thinkingFormat: 'none'` |

### 7.2 代码有、文档漏

| 代码位置 | 代码行为 | 缺失文档 |
|---|---|---|
| `src/wps/one-shot-live-layout-read.ts`、`one-shot-layout-apply.ts` | `widthFixes` 仅限非 ASCII IDN / 邮箱与 `tentative` 逻辑（含本轮发现的副作用） | `M7`/`M8` 未明确中文裸域名 TLD 与全角数字豁免边界 |
| `entrypoints/wps-reader.content.tsx:803-806` | 格式检查已完全不再读已保存 DOCX（2.1.60） | 函数顶部 JSDoc 仍保留 M7R 旧描述 |
| `src/review/core/write-transaction.ts:210` | `Accept/write` 已改为经 `resolveIssues` / `source-locate` | 注释仍称“仍使用 `locateUniqueRawRange`” |
| `public/provider-icons/bailian.svg` | 2026-12-14 新增百炼图标（`third-party-notices.md:17` 已记） | `public/provider-icons/LICENSE.txt:3` 仍只写 `Retrieved: 2026-09-30` |

### 7.3 版本与证据偏差

| 核对项 | 状态 | 说明 |
|---|---|---|
| 网页版版本号 | **一致** | `package.json:3`、`config/manifest.ts`、`.output/chrome-mv3/manifest.json`、`PROJECT.md:7`、`docs/tasks/current.md`、`CHANGELOG.md` 均为 `2.1.69`（`PROJECT.md` 已于 12-26 同步，修复了 12-14 的 `2.1.65` 偏差） |
| 真实 OA 证据边界 | **需注意** | `docs/evidence/poc.md` 已明确记录字体颜色（2026-12-10 仅静态与只读采样）、方舟 Coding Plan、百炼 Token Plan、跨段删除合并/拆段、隐藏删除修订定位等尚未真机验收；切勿把本轮合成通过外推为真实 OA 已验证 |
| `pnpm eval:review -- --self-check` | **命令漂移** | `package.json` + pnpm 11 传字面 `--` 致脚本报 `ENOENT`，应改用 `node scripts/review-benchmark.mjs --self-check` 或去掉 `--` |

---

## 8. 需现场验证清单（真实 OA 测试副本 / 真实账号）

1. **V-01（关联 A-01）**：在测试副本构造含自动编号“一、”“二、”（其中第二段为 `A10方案`）和第三段手写“见三、A1”的公文，触发编号修改卡先后接受，核对是否只改目标行而不误改第三段（修复 A-01 后验收）。
2. **V-02（关联 A-02 / A-07）**：在测试副本中放入内容控件、段首隐藏删除修订接可见空格、以及无空行且含隐藏删除修订的主送行，点击「套用标准格式」，核对受控内容与隐藏删除修订零改动、无误锁页。
3. **V-03（关联 A-08）**：在附件说明“附件：”后插入含 CJK Ext-B 生僻字（如 `𠀀`）的隐藏删除修订，核对检查与套用是否按预期跳过或精确对齐而不发生缩进偏移。
4. **V-04（关联 2.1.69 字体颜色）**：按 `poc.md` 2026-12-10 待办，在含 `#333333`、黑色与“自动”颜色的测试副本执行「套用标准格式」，手动保存刷新后复查「字体颜色」项是否为黑色且自动色与隐藏修订未被改写。
5. **V-05（关联 A-12 / A-13 / A-14）**：在修订开启测试副本对带段首空格且字色非黑的段落套用，复查字色是否同步修正；测试结束语前 4 空行、无主标题带 `附件：` 文档与删 ≥4 空段后是否不再误报编号未确认。
6. **V-06（关联 A-21 / A-23）**：使用已过期的 ChatGPT / SuperGrok 测试账号点击「手动更新模型列表」，核对刷新 Token 后列表是否直接更新而非静默丢失；测试取消/过期设备码的提示文字是否为纯中文准确原因。
7. **V-07（关联方舟 Coding Plan / 百炼 Token Plan）**：用真实套餐专属 Key 验证连接、思考强度参数、`glm-5` 系列输出上限钳制与 `/models` 手动更新过滤结果。
8. **V-08（关联 `browser-regression.mjs`）**：在装有 Playwright 的环境执行 `pnpm test:ui`，复核 320–1280px 响应式设置页、12 枚厂商图标与双标签并发保存。

---

## 9. 未覆盖范围与证据边界

- **WPS 桌面版（`wps-desktop/`）**：按用户指令（只查网页版）明确排除，未读未审内部源码、打包/注册脚本与 `tests/wps-desktop/`（除共享层边界测试 `boundary.test.ts`）。
- **隔离 Chrome UI 回归（`scripts/browser-regression.mjs`）**：因当前环境未安装 `playwright` 且未设 `DOCREVIEW_PLAYWRIGHT_PATH`，按只读红线未安装，归入未覆盖范围。
- **真实 OA / 真机 WPS / 真实模型账号**：未连接真实 OA、未重载正式扩展、未调用真实模型服务；所有写入/版式/流式结论均基于真实生产代码 + 合成宿主/传输复现，真实编辑器异步落盘与服务端回执须经第 8 节验收。
- **第三方依赖漏洞库（CVE）扫描**：未联网查询 `pnpm audit` 或外部漏洞库。
- **A-06、A-16、A-21（Popup 完整交错）、A-23、A-24、A-28–A-33**：为源码级静态确证（其中 A-21 缓存核心逻辑已单测复现），未在真实浏览器弹窗中逐一触发 UI 动画级复现。

---

## 10. 可执行修复路线图（按依赖与风险分批）

| 批次 | 可合并 Task Card | 包含发现 | 改动聚焦 | 必须运行的验证命令 |
|---|---|---|---|---|
| **批次 1（正文误写与受控区域）** | Card 1：写安全与受控区域守卫 | **A-01、A-02、A-03、A-04、A-05、A-07** | 冻结编号行锚点；`clearLeadingSpaces`/`prependCarriageReturn` 与 4 条 `formatOp` 统一修订视图/内容控件/隐藏修订守卫；后台拒收 MAIN 伪造码、侧栏禁零宽范围恢复；原生跨段与分片写前同步复核 | `vitest run tests/entrypoints/reveal-accept.test.ts tests/entrypoints/background-write.test.ts tests/wps/one-shot-write.test.ts tests/wps/native-boundary-write.test.ts tests/wps/split-write.test.ts tests/layout/signature-spacing.test.ts` |
| **批次 2（会话、版式、性能与误锁）** | Card 2：会话与版式/编号/性能闭环 | **A-06、A-08、A-09、A-11–A-20** | `refreshShownText` 身份/防回滚；修 `/u` 代理对漏洞与孤立高代理；修 `widthFixes` $O(n^2)$ 与中文误吞；原生沉降重试；对齐 3 处规则分叉；`rangeBeyondDocument`；`fitNativeTable` 检查 `deadlineAt`；`liveReadBusy`/`mutationOwner` 串行；`reveal` 隐藏修订路径；`validListId`；`expandedSuggested` 上限与 CRLF | `vitest run tests/layout/width-rule-consistency.test.ts tests/layout/live-layout-read.test.ts tests/layout/unread-paragraphs.test.ts tests/layout/table-fit-apply.test.ts tests/wps/one-shot-numbering.test.ts tests/wps/one-shot-reveal.test.ts tests/review/core/local-resolver.test.ts` + `pnpm test:scenarios` |
| **批次 3（协议、设置页与门禁）** | Card 3：SSE 严谨性、Popup 与门禁加固 | **A-10、A-21–A-27** | 增量 SSE 区分严格预设与兼容模式；修复 OAuth 刷新丢弃模型列表；收紧 `length` 错误分类；修 `deviceFailureText`/`startOAuth` 与 `reauthorize` 互斥；强化诊断脱敏与消息 Schema/描述符；升级 3 个安全门禁（AST + 变体正则） | `vitest run tests/review/provider/ tests/review/sender-policy.test.ts tests/review/core/review-ui.test.ts tests/ui/diagnostics.test.ts tests/wps-desktop/boundary.test.ts` + `node scripts/desktop-boundary-gate.mjs` + `node scripts/main-world-write-gate.mjs` + `pnpm build` |
| **批次 4（边界、诊断与测试）** | Card 4：边界细节、文案与测试修复 | **A-28–A-31** | `reveal` 加 `deadlineAt`、300ms 复读与编号转换同步闸门；非关键边界与元数据处理；修正文案误导与漏提诊断标签；修 `model-list-store.test.ts` Node 22 兼容、恒真断言与 mock 循环 | `pnpm lint && pnpm typecheck && vitest run --exclude 'tests/wps-desktop/**' && pnpm build` |
| **批次 5（结构重构、文档与卫生）** | Card 5：文档同步（本轮执行）；重构/清理/提交另行确认 | **A-32、A-33** | 本轮同步 `PROJECT.md`、`M4`、`M6`、`ADR-001`、`LICENSE.txt`；大型函数拆分、死代码清理、`.DS_Store` 与未跟踪生产文件提交留待稳定后单独处理 | `pnpm lint && pnpm typecheck && vitest run --exclude 'tests/wps-desktop/**' && pnpm test:scenarios && pnpm build` |
