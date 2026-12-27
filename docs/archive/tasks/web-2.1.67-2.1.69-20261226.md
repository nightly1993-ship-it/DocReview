# 2.1.69 试用候选：网页版全面检查 12 项问题修复与工程基线同步（2026-12-26）

目标：按 `.output/web-audit-20261226/report.md` 修复全部 12 项网页版问题（01–12），同步 `PROJECT.md` 候选版本至 `2.1.69`，清理两处文件末尾多余空行并补齐回归测试与隔离 Chrome 验证。
范围：`src/review/core/numbering-context.ts`、`src/review/numbering-messages.ts`、`src/wps/one-shot-numbering-convert.ts`、`src/wps/one-shot-layout-apply.ts`、`src/wps/one-shot-live-layout-read.ts`、`src/ui/profile-draft.ts`、`src/ui/chat-compose.ts`、`src/ui/Sidebar.tsx`、`src/ui/sidebar.css`、`entrypoints/background.ts`、`entrypoints/wps-reader.content.tsx`、`entrypoints/popup/App.tsx`、`scripts/model-lifecycle-regression.mjs`、`scripts/browser-regression.mjs`、对应测试及 `PROJECT.md`。
非目标：不修改 `wps-desktop/` 或 `tests/wps-desktop/`；不放宽 `src/review/sender-policy.ts` 或任何安全不变量；不执行 `git add` / `commit` / `push`、不调用真实模型、不写入真实 OA。
安全不变量：保持 MAIN 注入函数自包含且 `executeOneShotLayoutApply.length === 0`；保持共享模块零扩展 API；生产来源限制不变；正文/凭据/模型原始响应不持久化。
验收标准：①01–12 项均修复并新增回归测试；②`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm test:scenarios`、边界/MAIN 门禁、`pnpm build`、`node scripts/browser-regression.mjs` 全部通过；③`.output/web-audit-20261226/probes/run.py` 的 `unit` / `settings` / `lifecycle` 全部通过；④`PROJECT.md` 标注 `2.1.69`。
状态：已完成本地修复与全部验证（待用户在测试副本中验收）。
已实现与验证：
- **01（重复标题编号误改）**：`src/review/core/numbering-context.ts` 为 `NumberingChange` 增加可选 `lineText`（仅当 `fullLine !== rest` 时填充），`locateNumberingChange` 去掉按旧行号猜选回退，存在多个候选或全文不符时返回 `null` 转手动。
- **02（文档切换仍提交新正文）**：`entrypoints/wps-reader.content.tsx` 的 `loadReviewNumbering` 收到 `target-changed` 立即调用 `invalidateSession('document-changed')`；`startReview` 新增 `ensureBoundTargetForReview()` 在提交读取快照前、发请求前和呈现结果前复核已绑定文档身份。
- **03（中文域名邮箱/网址被改写）**：`src/wps/one-shot-layout-apply.ts` 与 `src/wps/one-shot-live-layout-read.ts` 同步更新线性 `widthFixes`，保护 IDN 邮箱域名、无协议裸域名网址（排除 `1.公告/通知` 等数字前缀正文），以及路径/查询中后续有续接分隔符（`/`、`?`、`#`、`&`）的中文轻分隔符（`，、；：`）并在遇 `://` / `www.` 时断开。
- **04（缺失 `listId` 跨列表误转换）**：`src/wps/one-shot-numbering-convert.ts` 对 `list_id` 与 `node.listId` 施加 `validListId` 严格校验，在 `baseline` 与每一步核对列表身份一致。
- **05（异步 `Range` 后新增控件仍写入）**：`src/wps/one-shot-numbering-convert.ts` 在 `formatOp` 前、异步取 `Range` 后写前缀前和缩进恢复前同步复查 `noContentControls`（及新鲜快照）；`src/wps/one-shot-layout-apply.ts` 在 `removeAttachmentBlanks` 异步取 `Range` 后补齐 `allowed(fresh, ...)` 复查。
- **06（合并附件说明破坏自动编号）**：`src/wps/one-shot-layout-apply.ts` 增加 `unnumberedConfirmed`（`paragraphNumbering(p.prop, true) === false`），`joinAttachmentLead` 在初检、沉降后及取 `Range` 后均要求两段确认无自动编号。
- **07（编号转换回执异常仍显示成功）**：`src/review/numbering-messages.ts` 新增 `isMatchingNumberingConvertPlan`，在 `entrypoints/background.ts` 与 `entrypoints/wps-reader.content.tsx` 双端校验回执首项行号、目标标签及后续冻结项非空合法标签，不符即 `verify-failed` / `uncertain` 锁定。
- **08（主送前补空行未生效/主送变化仍算成功）**：`src/wps/one-shot-layout-apply.ts` 的 `prependCarriageReturn` 区分 `already` / `inserted` / `skipped` / `write-error`；移除模糊 4 槽扫描 `findRecipientRangeAfterInsert`，写后严格核对空段、主送原文及前后邻段（已核对原生构建强制要求拆段 `splitOk`，非原生公开接口测试桩仅在原文与邻段完全一致时接受 `inPlaceOk`），不符即抛 `GROUP_STRICT_ERROR` 停止。
- **09（套用后页边距复查沿用旧值）**：`entrypoints/wps-reader.content.tsx` 在套用成功后即清除旧非实时项；`refreshLiveLayout(true)` 以本次 `parsed!` 为基准，若 `live-sections` 无确定结论则在独立 `try/catch` 中调用 `docreview-layout-read` 刷新 `PageSetup`（不可得时保持 `unchecked`，不沿用旧值）。
- **10（多设置页保存覆盖模型选择）**：新增 `src/ui/profile-draft.ts`（`reconcileProfileDraft` 三方合并），`entrypoints/popup/App.tsx` 监听 `providerProfiles` 同步未改字段并在 `saveProfile()` 授权前后复核合并，存在字段冲突时拒绝覆盖并提示。
- **11（AI 对话超 4000 字静默截断）**：`src/ui/chat-compose.ts` 新增 `chatDraftLengthError` 并在提交时超限拒绝；`src/ui/Sidebar.tsx`、`src/ui/sidebar.css` 增加字数统计、超限红字提示及禁用发送；`entrypoints/wps-reader.content.tsx` 的 `sendChat` 在入列、清空草稿和发送前再次拦截。
- **12（长请求回归脚本失效）**：`scripts/model-lifecycle-regression.mjs` 不改动生产 `sender-policy.ts`，在隔离 Chrome 中仅对页面 target 开启 `Fetch.enable` 本地应答 `OA_PAGE_ORIGIN`（其余请求拦截）并增加提前失败断言。
- **工程同步**：`PROJECT.md` 候选版本由 `2.1.65` 更新至 `2.1.69`；清理 `tests/review/core/numbering-context.test.ts` 与 `tests/review/core/review-ui.test.ts` 末尾多余空行；新增 `tests/ui/profile-draft.test.ts` 及全部 12 项回归用例（含 `scripts/browser-regression.mjs` 双设置页用例）。
- **验证结果**：`eslint . --max-warnings 0`、`tsc --noEmit`、`desktop-boundary-gate.mjs`、`main-world-write-gate.mjs`、`review-benchmark.mjs --self-check`（12/12）全部通过；全量 Vitest **148 文件 / 2,485 项测试全部通过**（含 `tests/wps-desktop/` 未改动全通过）；正式 MV3 构建 `wxt build && node scripts/verify-build.mjs` 通过（28 文件、1.10 MB，产物位于 `.output/chrome-mv3`）；`node scripts/browser-regression.mjs` 通过（`pageErrors: 0`）；`.output/web-audit-20261226/probes/run.py` 三项（`unit` **17/17**、`settings`、`lifecycle` `review-delayed` `ok: true` / `workerDebuggerAttached: false`）全部通过。注：本次修改 `one-shot-layout-apply.ts` 末尾仅将已穷尽分支 `else if (blankInsert.status === 'already')` 收敛为 `else` 以满足 TS 窄化，随后重跑 lint/typecheck/门禁/构建均通过；未在真实 OA 公文中验证、未调用真实模型、未执行 `git add`/`commit`/`push`。
**2026-12-26 网页版独立复核与补修**　[逐项结论、证据与副本验收](../reviews/web-audit-20261226-verification.md)。Agy 版本通过原 17 个用例和隔离 Chrome 回归。扩大场景后，补修完整标题重定位、换文档快照、地址保护、列表身份和编号回执、主送插空段、控件复核、过时复查响应以及配置落盘并发问题。配置保存还涉及 `src/review/provider/provider-store.ts`。本次结果以独立复核记录为准，限网页版。最终 128 文件共 2,334 项测试、场景集 731 项、类型检查、ESLint、隔离 Chrome 和正式 MV3 构建均通过。

用户待办：在 Chrome 扩展页重新加载 DocReview（`.output/chrome-mv3`）并刷新测试公文副本，重点复测：核稿中途切换文档、重复标题编号卡转手动、含中文域名邮箱与网址套用、多设置页同时切模型并保存、对话超 4000 字提示。提交前注意检查未跟踪文件清单（`src/`、`entrypoints/`、`config/`、`public/`、`scripts/` 下排除桌面脚本后共 15 项，含本次新增 `src/ui/profile-draft.ts` 及原有 `one-shot-numbering-*.ts`、`main-world-write-gate.*` 等）。

# 2.1.69 试用候选：百炼 Token Plan GLM-5 系列输出上限钳制与超限错误提示（2026-12-17）

目标：解决从百炼 `qwen4-max`（262,144 上限）切换到同步出的 `glm-5.4` 等型号后保留 `maxTokens: 262144`，触发百炼 HTTP 400 `Range of max_tokens should be [1, 131072]` 且侧栏笼统提示“模型服务暂时不可用”的问题。
范围：`src/review/provider/model-catalog.ts`、`src/review/provider/vendor-catalog.ts`、`src/review/provider/provider-store.ts`、`src/review/core/review-ui.ts`、`entrypoints/popup/App.tsx`、`entrypoints/background.ts`、相关单测及文档（`docs/contracts/M6-model-registry.md`、`CHANGELOG.md`、`docs/tasks/current.md`）。
非目标：不改变任何厂商认证绑定、端点、权限或请求协议；不静默修改用户型号或失败回退其他模型；不修改 `wps-desktop/`。
安全不变量：凭据绑定与 generation 不变；诊断仅输出固定白名单类别 `max-tokens-range`，不复制上游原始文本；`max_tokens` 参数超范围分类优先于 `finish_reason: length`，避免反向提示用户“调高输出上限”。
验收标准：①百炼 Token Plan 预置目录补齐实测在线的 `glm-5.4`、`glm-5.2` 并为 GLM-5 系列标注 `outputLimit: 131072`（同步匹配 `glm-5` 子版本/快照名），从 `qwen4-max`（262,144）切到 `glm-5.4` 时自动钳制为 `131072`，且一次性迁移将已存超上限档案无损修正至已知上限；②上游返回 `max_tokens` / `max_completion_tokens` / `max_output_tokens` / `maxOutputTokens` 超范围错误时，核稿与对话均明确提示“当前设置的输出上限超出该模型支持范围，请在设置中调低输出上限后重试”，诊断 `review.detail` 记为 `max-tokens-range`；③lint、typecheck、相关单测、桌面版边界门禁与正式 MV3 构建校验通过。
必须运行的测试：`eslint . --max-warnings 0`、`tsc --noEmit`、`tests/review/` 相关单测、桌面版边界门禁、`wxt build && node scripts/verify-build.mjs`。
已实现与验证：`src/review/provider/model-catalog.ts` 在 `preset-bailian-token-plan`（及 `preset-glm`）补齐实测在线的 `glm-5.4`、`glm-5.2` 并标注 GLM-5 系列 `outputLimit: 131072`；`src/review/provider/vendor-catalog.ts` 的 `modelOutputLimit` 同步覆盖百炼/智谱/方舟下 `glm-5` 子版本与日期快照（`/^glm-5(?:$|[.-])/iu`），切换模型时自动将 `262144` 等超上限预算钳制到 `131072`；`src/review/provider/provider-store.ts` 新增一次性无损迁移 `modelOutputLimitClampV269`（`entrypoints/popup/App.tsx` 与 `entrypoints/background.ts` 同步监听失效），重载扩展后自动把已存超上限档案压回已知上限且保留 Key/代际不变；`src/review/core/review-ui.ts` 在 `reviewFailureDetailKind` 中优先于 `length` 识别上游 `max_tokens` / `max_completion_tokens` / `max_output_tokens` / `maxOutputTokens` 超范围错误并记为白名单类别 `max-tokens-range`，`formatReviewFailure` 与 `describeChatFailure` 统一提示调低输出上限。新增单测覆盖切换钳制、一次性存量修复与三类上游超范围文案。验证：`eslint . --max-warnings 0`、`tsc --noEmit`、`desktop-boundary-gate.mjs`、`wxt build && verify-build.mjs`（28 文件、1.08 MB，产物已写入 `.output/chrome-mv3`）及 `tests/review` + `tests/ui` + `tests/entrypoints` + 边界/构建门禁共 **72 文件 / 1,214 项测试全部通过**。
用户待办：在 Chrome 扩展页重新加载 DocReview（无需手动改输出上限，`glm-5.4` 的 `262144` 会自动修正为 `131072`），刷新公文页后点击「开始核稿」验证 `glm-5.4` 正常调用。

# 2.1.69 试用候选：附件说明仅含段内隐藏修订时支持实测对齐（2026-12-17）

目标：解决修订开启时附件说明仅含段内隐藏删除字符（如套用自动删除的段首手打空格、全半角替换或段内改字痕迹，底层仍为单一原生段落、无隐藏被删段落标记 `\r`）被收尾实测对齐跳过的问题，并同步首行“附件：1.×××”含段内隐藏修订时的排版坐标映射（套用与实时检查一致）。
范围：`src/wps/one-shot-layout-apply.ts`、`src/wps/one-shot-live-layout-read.ts`、`tests/layout/signature-spacing.test.ts`、`tests/layout/live-layout-read.test.ts`、`docs/contracts/M8-format-apply.md`、`docs/contracts/M7-format-readonly.md`、`CHANGELOG.md`、`docs/tasks/current.md`。
非目标：不放开合并了被删段落标记 `\r`（底层跨多个 `papx`）的附件行写入；不修改 `wps-desktop/`；不新增权限、供应商或生产依赖；不在真实 OA 公文中自动触发写入或保存。
安全不变量：跨段内隐藏修订派发 `formatOp` 101/102 前核对可编辑、无内容控件且获得原始文字与完整字符格式运行快照（`preservation`），命令后严格核对缩进达标且快照与可见文字不变，不符即 `apply-failed` 锁定、不重放；快照不可得、含内容控件或含隐藏段落标记 `\r` 时派发前跳过并计入 `附件对齐:未完成N行`；保持 `executeOneShotLayoutApply.length === 0` 与桌面版边界不变。
验收标准：①段首带空格的“2.×××”在修订开启下套用后，段首空格变为隐藏删除修订且该行按“附件：1.×××”标点压缩后的实测位置对齐，实时复查缩进项通过、不提示“含修订内容未能自动对齐”；②首行“附件：1.×××”自身含段内隐藏删除字符时，套用与实时检查均按可见字符对应的底层排版坐标对齐与核对；③并入被删空行段落标记 `\r` 的附件行仍跳过不写、报 `附件对齐:未完成1行`，其余附件行照常对齐；④快照在命令后变化时触发 `apply-failed` 锁定。
必须运行的测试：`pnpm lint`、`pnpm typecheck`、`tests/layout/` 相关单测及场景回归 `pnpm test:scenarios`、桌面版边界门禁、`pnpm build`。
已实现与验证：`src/wps/one-shot-layout-apply.ts` 的 `alignAttachments` 区分“合并了被删段落标记 `\r`（`mergedBreak`）”与“仅含段内隐藏删除字符（底层仍为单一原生段落）”——仅含段内隐藏删除字符的行在核对无内容控件后捕获原始文本与字符运行快照（`preservation`），派发 `formatOp` 101/102 并在写后严格复核缩进、可见文字与快照不变（不符即 `apply-failed` `attachment@0:s` 锁定），含隐藏 `\r`、内容控件或快照不可得的行继续跳过并计入 `附件对齐:未完成N行`；首段“附件：1.×××”仅含段内隐藏删除字符时，套用与 `src/wps/one-shot-live-layout-read.ts` 同步将可见下标映射到底层原生字符偏移（要求前缀无代理对码元）读取 `collectTextLines` 横坐标；整段删除修订（无可见字符与段标）不再打断附件列表收集。新增回归测试 4 项（`tests/layout/signature-spacing.test.ts` 3 项 + `tests/layout/live-layout-read.test.ts` 1 项）。验证：`eslint . --max-warnings 0`、`tsc --noEmit`、`desktop-boundary-gate.mjs`、`main-world-write-gate.mjs` 通过；版式、场景、桌面边界与构建校验共 **29 文件 / 671 项测试全部通过**；正式 MV3 构建 `wxt build && verify-build.mjs` 通过（28 文件、1.08 MB，产物已写入 `.output/chrome-mv3`）。未自动重载扩展或写入真实 OA。
用户待办：在 Chrome 扩展页对 DocReview 点击「重新加载」，刷新当前公文页（注意未保存的公文刷新会回到上次保存状态，需要保留当前改动的先在 OA 保存），再点一次「套用标准格式」，确认第 69 段“2.党委会会议纪要”与“1.”“3.”自动对齐且复查缩进项通过。

# 2.1.69 试用候选：网页版代码审计全部问题修复与性能优化（2026-12-14）

目标：按 `docs/reviews/web-audit-20261214.md` 实施全部 16 项修复与优化（Q01 测试基线、W01–W07 P1、W08–W12 P2、F01–F03 性能优化），仅处理网页版。
范围：`entrypoints/popup/App.tsx`、`entrypoints/wps-reader.content.tsx`、`entrypoints/background.ts`、`src/wps/one-shot-write.ts`、`src/wps/one-shot-numbering-convert.ts`、`src/wps/one-shot-layout-apply.ts`、`src/wps/one-shot-live-layout-read.ts`、`src/review/core/numbering-context.ts`、`src/review/core/chat.ts`、`src/review/messages.ts`、`src/review/provider/api-adapters.ts`、`src/review/provider/deepseek-adapter.ts`、`src/review/auth/redirect-locked-fetch.ts`、`src/ui/Sidebar.tsx` 及对应网页版测试。
非目标：不修改 `wps-desktop/`、桌面版测试或同步脚本；不新增权限、供应商、依赖或持久化正文/凭据；不改写 2026-12-02 两端对齐产品规则；不执行真实 OA 写入或调用真实模型服务。
安全不变量：保持凭据严格按档案绑定与 `storage.local` 限制、写前/写后复核与 `uncertain` 写锁不放宽、不静默换服务/型号或自动重试、不扩大既有正文传输上限、不引入扩展 API 到共享模块（确保桌面版边界门禁通过）。
验收标准：Q01 9 项失败修订通过并带反向断言；W01–W12 各自回归测试全部覆盖并通过；F01–F03 离线基准测量有明确改善且正确性回归通过；网页版 lint、typecheck、全部网页版测试、桌面版边界门禁、正式 MV3 构建校验和隔离 Chrome 界面回归通过。
必须运行的测试：`eslint . --max-warnings 0`、`tsc --noEmit`、全部网页版 Vitest、桌面版边界门禁、`wxt build && node scripts/verify-build.mjs`、`node scripts/browser-regression.mjs`、F01–F03 离线性能复测。
已实现与验证：
- **Q01（基线测试修订）**：保留 2026-12-02 两端对齐规则，分离序数角色与对齐断言并补齐旧左对齐不符反向断言（`tests/layout/heading-consistency.test.ts`、`native-spacing-apply.test.ts`、`one-shot-layout-batching.test.ts`），9 项旧断言全部恢复通过。
- **W01（凭据绑定与切换保护）**：新增 `src/ui/secret-draft.ts`，在 `entrypoints/popup/App.tsx` 将未保存 Key 草稿绑定 `(profileId, authBinding, editToken)` 并在切换下拉、厂商卡片、删除、清空、修改端点/鉴权字段、跨标签页 `storage` 变更及权限异步回调后严格复核归属，杜绝跨厂商误存；补齐单测（`tests/ui/secret-draft.test.ts`）与隔离 Chrome E2E 回归（`scripts/browser-regression.mjs`）。
- **W02 / W03（停止与超时闸门）**：`entrypoints/wps-reader.content.tsx` 在 `confirmWpsTarget` 后零 await 同步复核取消与锁状态；`entrypoints/background.ts` 计算留有 2 秒余量的 `deadlineAt` 传入 `one-shot-write.ts`、`one-shot-numbering-convert.ts`、`one-shot-layout-apply.ts`，三者在异步读取后与每条写入前均检查截止时间并早停（保持 `executeOneShotLayoutApply.length === 0`）。
- **W04 / W05（编号保护与落款编号空段保护）**：`src/review/core/numbering-context.ts` 与 `refresh-context.ts` 统一使用 `findPreferredOccurrences` / `locatedRange` 并在合并整理与接受定位后复用与继承 `numberingGuard`；`one-shot-layout-apply.ts`、`one-shot-live-layout-read.ts`、`src/ui/layout-view.ts` 对落款区带自动编号或 `hasAutoNum` 不可读的空段一律跳过并在检查页列入“需要人工确认”，异步读取后复核编号、坐标与相邻行。
- **W06 / F01 / W07（线性全半角扫描、中文网址保护与代理对安全）**：`one-shot-layout-apply.ts` 与 `one-shot-live-layout-read.ts` 的 `widthFixes` 同步重写为 O(n) 扫描（支持中文路径/IDN/查询参数/片段/配对括号与 `@` 锚定邮箱，20,000 ASCII 字母中位耗时由 185.14 ms 降至 0.31 ms，提速约 595×）；`one-shot-write.ts` 按 UTF-16 码元校验代理对完整性，拒绝畸形孤立代理并在含完整代理对时回退单次受保护赋值。
- **W08 / W09 / W10（对话新鲜度、预算与草稿保护）**：`entrypoints/wps-reader.content.tsx` 对话发前确认目标文档并做独立复读、超 20,000 字符在提示词与侧栏明示截断范围且按码元避免截断代理对、手动改文后标注旧建议对应旧版本；`src/review/core/chat.ts` 与 `src/review/messages.ts` 共享 `MAX_CHAT_WIRE_MESSAGES = 16`，优先保留系统指令/正文/建议/写锁提示并按最近完整问答裁剪历史，失败消息单独标记且不入后续上下文；新增 `src/ui/chat-compose.ts` 统一按钮与回车提交、支持 IME 合成态保护且仅在接收后清空草稿。
- **W11 / W12（套用后复查计时器与流式结束锁存）**：`entrypoints/wps-reader.content.tsx` 手动检查接管时取消旧重试计时器并统一收尾成功/失败/失效分支，恢复 3/6/12/20 秒退避；`src/review/provider/api-adapters.ts` 与 `deepseek-adapter.ts` 统一整包与增量 SSE 结束状态机，首次异常 `finish_reason` 永久锁存，拒绝重复/冲突结束与结束后追加内容，保留合法用量附帧与既有兼容约定。
- **F02 / F03（版式重建与 SSE 增量解析优化）**：`one-shot-layout-apply.ts` 移除非目标与干净段落的逐字符 `positions` 数组分配，干净段落 O(1) 算术映射、含隐藏修订的目标段按需构建紧凑分段，行内预期单次线性构建并消除连续同帧重复全文读取（12 段全修全文读 30 → 19 次，120 段 40 修全文读 86 → 47 次，纯计算 247.68 ms → 200.11 ms，保留每段写后完整新鲜复核）；`src/review/auth/redirect-locked-fetch.ts` 改为仅扫描新块的分片缓冲（1 MiB 单行 / 1 KiB 分块由 49.89 ms 降至 0.68 ms，2 MiB 由 194.86 ms 降至 1.02 ms，呈线性增长）。
- **验证结果**：`eslint . --max-warnings 0`、`tsc --noEmit`、`node scripts/desktop-boundary-gate.mjs`、`node scripts/main-world-write-gate.mjs`、`node scripts/review-benchmark.mjs --self-check` 全部通过；网页版全量 Vitest **122 文件 / 2,169 项测试全部通过**（未改动 `wps-desktop/`）；正式 MV3 构建 `wxt build && node scripts/verify-build.mjs` 通过（28 文件、1.08 MB、权限与固定 ID 不变，产物已写入 `.output/chrome-mv3`）；隔离 Chrome 界面回归 `node scripts/browser-regression.mjs`（含 W01 多厂商/跨标签页用例）通过，0 页面错误。
**网页版接手复核（2026-12-14）**

- 对照审计报告 16 项检查工作区中的修复。补充用例复现了原测试未覆盖的问题，修复后在同一组模拟宿主和隔离 Chrome 中复测。
- **W04、W05、F02** 最后一次异步取范围及读文字之后再检查自动编号。落款空段必须有明确的无编号证据才能删除，无法读取编号时提示人工核对。标点替换、落款去空格和附件接行在赋值前同步核对编辑状态、内容控件、目标原文及可见文字，保留逐段写后复核。
- **W06、F01** 保护混排域名、中文配对括号内的标点与后续查询参数，限制未闭合 IPv6 地址的扫描范围。实时检查和套用共享同一组行为测试。
- **W08、W10、W12** 对话复读前后核对公文身份。身份不明、快照提交失败或已被更新时保留草稿并停止发送。截断提示与实际发送范围一致。拒绝重复的流式结束标记，Codex 整包和增量解析均拒绝提前结束。
- **最终验证** 网页版 Vitest 122 个文件、2,184 项通过，比接手时增加 15 项。网页版 ESLint、TypeScript、基准脚本自检、正式 MV3 构建和产物校验通过。隔离 Chrome 验证切换档案后实际保存、同档案更新模拟 Key 和跨标签页切换，页面错误 0。产物位于 `.output/chrome-mv3`。本轮未检查桌面版，未调用真实模型或写入真实 OA。
- **离线复测** Node 中 20,000 个连续 ASCII 字母的扫描中位耗时为 0.324 ms。模拟器中 12 段全部修改、120 段修改 40 段分别全文读取 19、47 次。以 1 KiB 分块的单行 SSE 输入 1 MiB 和 2 MiB，中位耗时分别为 0.621 ms 和 1.419 ms。以上数据不包含真实 WPS 或网络等待时间。

用户待办：在 Chrome 扩展页重新加载 `.output/chrome-mv3`，刷新测试公文页后在测试副本中验收：设置页切换厂商核对未保存 Key 不串档、一键接受中途点停止、含自动编号空段的落款套用、含中文网址与罕见汉字的替换与套用、手动改文后直接对话、套用后复查重试与手动检查交互；不涉及自动保存或正式流程流转。

# 2.1.69 试用候选：接入阿里云百炼 Token Plan 并支持模型手动刷新同步（2026-12-14）

目标：依据阿里云百炼官方文档接入 Token Plan 会员订阅，支持「手动更新模型列表」同步当前套餐内可用模型，并用于公文核稿与对话。
范围：`public/provider-icons/bailian.svg`、`src/review/provider/model-catalog.ts`、`vendor-catalog.ts`、`model-discovery.ts`、`settings-fields.ts`、`entrypoints/popup/App.tsx`、`scripts/verify-build.mjs`、`scripts/browser-regression.mjs`、相关单测及文档（`PROJECT.md`、ADR-001、M6、third-party-notices、`CHANGELOG.md`）。
非目标：不新增固定 `host_permissions`、不接按量付费或 Coding Plan 端点、不接 Anthropic `/apps/anthropic` 或新加坡地域预设、不做桌面版同步。
安全不变量：仅在用户保存时按 exact origin `https://token-plan.cn-beijing.maas.aliyuncs.com/*` 运行时申请 optional 权限；凭据（`sk-sp-` 专属 Key）按档案绑定只存 `storage.local`；`GET /models` 与 `POST /chat/completions` 均 `redirect: 'error'`；模型列表仅手动更新、只存校验后的 id/label 清单，不落盘正文或原始响应；失败绝不回退按量付费接口或其他模型。
验收标准：完整设置页出现「阿里云 · 百炼 → Token Plan」卡片；填写 `sk-sp-` 专属 Key 并授权后，点击「手动更新模型列表」可经同源 `/compatible-mode/v1/models` 同步文本模型并自动排除非对话型号，且记住上次刷新结果；任选同步模型（含新型号）点击「使用此模型」后可正常完成流式核稿与对话。
必须运行的测试：lint、typecheck、provider/UI/构建门禁/边界测试、MV3 正式构建与 `verify-build`、桌面版边界门禁与构建。
已实现与验证：新增 `preset-bailian-token-plan`（`openai-completions`、`https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1` + `/chat/completions`、`compat: { jsonMode: false, temperature: false, stream: true }`、`thinkingFormat: 'bailian'`（服务默认不发思考参数，低/中/高/极高/最强发送顶层 `reasoning_effort`，`minimal` 映射 `low`，不发 `thinking_budget`/`enable_thinking`；`bailianThinkingUpgradeV269` 一次性无损迁移已存 `none` 档案，保留 Key/预算/型号）、`maxTokens: 32768`、默认 `qwen4-max` 并预置官方参考型号）；扩展 `parseConfiguredModelsResponse` 排除百炼非对话模型（`decision-model`、`wan*`/`wanx*`、`happyhorse*`/`happywan*`、`paraformer*`/`cosyvoice*`/`sambert*`/`sensevoice*`、`*-asr*`/`*-ocr*`/`*-t2v*` 等）并兼容 `has_more: null`；已公网无凭据探测确认 `/compatible-mode/v1/models` 与 `/compatible-mode/v1/chat/completions` 均在线（返回 401 `InvalidApiKey`，`/api/v1/models` 返回 404）。验证：`eslint --max-warnings 0`、`tsc --noEmit` 通过；`tests/review/` + `tests/ui/` + `tests/verify-build.test.ts` + `tests/wps-desktop/boundary.test.ts` 共 67 文件 1,017 项全部通过（全仓跑测另有 3 个既有未提交版式对齐用例失败，与本次改动无关）；`wxt build && verify-build`（28 文件，1.06 MB，权限不变，12 枚随包图标）与桌面版边界门禁及构建通过。真实 Token Plan 账号未验收。
用户待办：Chrome 扩展页重新加载 DocReview（`.output/chrome-mv3`），打开完整设置页 →「阿里云 · 百炼 → Token Plan」→「配置接入」，填入以 `sk-sp-` 开头的 Token Plan 专属 Key 并保存、允许访问 `token-plan.cn-beijing.maas.aliyuncs.com`；回到「模型选择」卡片点击「手动更新模型列表」核对同步结果，任选模型点击「使用此模型」后刷新公文页做一次 AI 核稿。

# 2.1.69 试用候选：套用标准格式时字体颜色统一为黑色（2026-12-10）

目标：用户要求「套用标准格式」把正文文字颜色设为黑色，并比较“全文一次设置”与“逐段设置”。
决定：逐段、只写不是黑色的连续可见文字（与 2.1.69 字距/缩放同一通道），不做全文一次设置。
范围：`src/wps/one-shot-layout-apply.ts`（颜色命令与写后核对）、`src/wps/one-shot-live-layout-read.ts` 与 `src/ui/layout-view.ts`（新增“字体颜色”检查项）、`src/layout/apply-message.ts`、测试、M7/M8、poc、PROJECT、CHANGELOG。
非目标：表格内文字（套用本就不改表格内字符格式，检查也跳过表格）；页眉页脚、文本框；把“自动”颜色改写为 #000000；桌面版同步。
安全不变量：只写可见字符，隐藏的删除修订与段落标记不动；每条命令前核对可编辑与原文，命令后核对原始文字不变且目标字符全部为 #000000，不符即锁定、不重放；派发前条件不满足计入未完成并提示手动设置。
验收标准：#333333 等非黑文字套用后为 #000000；“自动”与已是黑色的文字不发命令；检查列出非黑段落并可定位；新增测试与既有检查通过。
必须运行的测试：lint、typecheck、单元测试、构建与校验。
已实现与验证：已核对构建在 `nativeCharacterReset` 复用编辑器命令 `formatOp`（`opType: 9`、`value: 0`、`isAuto: false`），逐段只写非黑连续可见文字（跳过 `#000000`、`null`/`#ffffffffff000000` 自动色、隐藏删除修订与段落标记），写后核对原文与颜色不变即锁定，写前不可写计入 `字体颜色:未完成N段`；未核对构建在 `writeStyle` 尽力赋值 `Font.Color = '#000000'`。实时检查新增 `live-color`（「字体颜色」）。新增测试 9 项（apply 7 + live check 1 + apply-message 1）。验证：全仓 `eslint --max-warnings 0`、`tsc --noEmit`、受影响 16 个测试文件 333 项测试全部通过、`wxt build && verify-build`（27 文件，1.05 MB）与桌面版边界闸门通过。真实 OA 写入待用户在测试副本验收。

# 2.1.69 试用候选：模型列表只手动更新，并记住上次的列表（2026-11-05）

用户决定：模型列表设为手动更新，并记住上次的列表（放开 M6“不持久化目录”）。
已实现：完整设置页去掉打开时对所有已连接档案的自动目录请求，只有「手动更新模型列表」发起请求。新增 `src/review/provider/model-list-store.ts`：成功结果存 `storage.local` 的 `providerModelLists`（id/label 列表、页数、截断、时间与公开绑定键，读写都经 `parseListModelsResponse` 同一校验，最多 64 个档案）；设置页每次读取设置时只恢复绑定键仍相符的条目，其余删除；恢复的列表标“上次更新的列表 · N 个型号”与“上次更新：日期时间”，下次手动更新可识别“列表无变化”。不改当前型号、档案或后台请求路径；内容脚本仍不读存储。
已知限制：绑定键含凭据 generation，订阅类 token 轮换后保存的列表会被清除，需要再点一次更新。
验证：新增存储测试 4 项、缓存 1 项、卡片 1 项；lint、typecheck、143 文件 2225 项测试、场景 20 文件 597 项、构建（权限不变）与桌面版边界闸门通过。真实浏览器未验收。
用户待办：重新加载扩展（2.1.69），打开完整设置页确认不再自动出现“正在获取模型列表…”；对已连接服务点一次「手动更新模型列表」，关闭再打开设置页，应显示“上次更新的列表”。

# 2.1.68 试用候选：接入火山方舟 Coding Plan，与 Agent Plan 区分（2026-11-05）

目标：按官方“Coding Plan 个人版快速开始”（console.volcengine.com/ark/…/docs/coding-plan-personal-get-started）在插件里新增火山方舟 Coding Plan。
范围：`src/review/provider/`（目录、标签、Key 提示）、设置弹窗保存提示、M6、PROJECT、CHANGELOG、版本号。非目标：Anthropic 协议入口（`/api/coding`）、模型发现改造、修改 Agent Plan 现有目录。
安全不变量：不新增 host（同为 `https://ark.cn-beijing.volces.com` exact origin，运行时按需授权）；失败不回退方舟普通 API 或 Agent Plan；Key 按档案绑定，只存 `storage.local`。

已实现：新增会员订阅档案 `preset-ark-coding-plan`（火山方舟卡片内标“Coding Plan”），Chat Completions `https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions`，Bearer 方舟 API Key（官方文档：在方舟控制台「API Key 管理」创建），非流式、`thinkingFormat: deepseek`，默认 `doubao-seed-2.1-pro`，预置官方 15 个模型名（含 `ark-code-latest`）。与 Agent Plan 的区分：Agent Plan 用专属 Key（`agent-plan-key`）和 `/api/plan/v3`；Coding Plan 用普通方舟 API Key 和 `/api/coding/v3`；方舟 API 用 `/api/v3`（按量计费）。三者认证绑定不同，Key 互不共用；设置页提示“Agent Plan 专属 Key 不能用于此套餐”，保存后提示按套餐额度调用。
验证：新增/更新测试（目录与三条地址区分、每个模型 id 原样进入请求体、请求只发往 `/api/coding/v3` 且带 Bearer、Key 提示与标签、卡片标签）；lint、typecheck、142 文件 2219 项测试、场景 20 文件 597 项、构建（权限与 host 不变）与桌面版边界闸门通过。
用户待办：Chrome 扩展页重新加载 DocReview（2.1.68），在设置弹窗选“字节跳动 · 火山方舟 → Coding Plan”，填方舟 API Key 并授权访问 `ark.cn-beijing.volces.com`，对 test 公文做一次 AI 核稿；未订阅或模型未开通时应明确报错，不会改走其他入口。真实账号未验收。
待核对：官方 Agent Plan 文档当前模型表已含 `deepseek-v4.1-flash-economy`、`deepseek-v4-flash`、`kimi-k3.1-pro`、`kimi-k2.8-preview`，不再列 `minimax-m3`、`kimi-k2.7-code`；现有 Agent Plan 目录未随本次改动。

# 2.1.67 试用候选：全角/半角按公文标准检查与套用（2026-11-03）

用户要求全角、半角的使用符合公文格式要求。核对标准原文：GB/T 15834-2011 第5章中文标点各占一个字位置（全角），附录 B.3.3 “1.”序号用下脚点（外文标点，半角），4.13.3.2 数值范围用一字线或浪纹线“～”；GB/T 15835-2011 5.1.7.1 阿拉伯数字占半个字位置（半角），千分撇、小数点、时分冒号随数字书写，第1章注明公文可参照执行。已实现：检查新增逐段“全角半角”项；套用在格式写入前逐字替换（已核对构建、最终状态视图、每处写前核对、每行写后重读，不符即锁定）。只改能确定的位置，网址、邮箱、表格、自动编号文字和不成对的括号引号不改。验证：lint、typecheck、141 文件 2154 项测试、场景 20 文件 571 项、构建与桌面版边界闸门通过。真实 OA 未做写入。

用户待办：Chrome 扩展页重新加载 DocReview，刷新公文页，确认侧栏为 2.1.67。
1. 在副本中点「检查格式」：“全角半角”项应列出含半角逗号/冒号/括号或全角数字的段落，可点击定位。
2. 点「套用标准格式」：提示“已将 N 处标点或数字改为规范的全角或半角”；金额如“1,234.56万元”“12.5%”保持半角，“25~30”改为“25～30”。开着修订时请切到“最终状态”视图再套用，否则会提示未改并请手动处理。保存由你决定。
3. 2.1.66（标题与正文同段、三级标题加粗）的验收一并进行。

实机测试（2026-11-03，用户要求代测，test 公文 requestid=254476，修订开启、最终状态视图）：重新加载扩展到 2.1.67 后检查格式，“全角半角”只标出第 8 段“表1:”的半角冒号；发现“附件：”下的“1.”“2.”附件名称被当成三级标题，已修正为附件名称（仿宋、不加粗，补测试 2 项）。套用成功（35 段，约 10 秒）：落款空行已调整，1 处冒号改为全角，自动复查除 1 段行距无法确认外全部符合。只读核对：“（一）……隐患。”等四段句号前楷体、其后仿宋；“二、公务用车更新的必要性”整段黑体；附件名称仿宋不加粗。本文没有真正的“1.”三级标题，三级标题加粗写入未在真机覆盖。套用结果未保存。

用户追加“去掉加粗”（一、二级标题）：公开 `Font.Bold` 在该部署读写无效（实测），已核对构建改用编辑器加粗命令 `formatOp` opType 0（证据 `docs/evidence/poc.md` §2.1.67）。重测套用：所有一、二级标题不加粗，复查除文末一段行距外全部符合。该段是文末空段，含 73 字已删除修订文字，行距未设值；套用不改含隐藏修订文字的空段，检查读不到行距，故列为“需人工确认”。用户要求一并处理：空行行距改为含隐藏删除修订也写，命令前后核对原始文字与字符格式快照不变（同孤行、段距既有保护）。lint、typecheck、2158 项测试、场景 574 项、构建与桌面版闸门通过。

用户追加：侧栏去掉保存提示与检查范围说明；套用结果只报段数与未能处理/需人工处理的项目。实测 test 公文套用后显示“已套用标准格式（35 段）。”，14 项全部符合。2163 项测试、场景 574 项、构建与桌面版闸门通过。

用户追加：附件说明按 GB/T 9704 与用户给定样式排版。实测（修订开启）：编辑器不接受单独删除段落标记，改为替换“段落标记+首字”合并成功；按字符计的左缩进以样式默认字号换算导致偏大，改按磅写。test 公文套用 34 段，“附件：1.×××”首行左空 2 字、回行与名称首字对齐、“2.”与“1.”对齐，14 项全部符合。2170 项测试、场景 578 项、构建与桌面版闸门通过。

用户反馈附件仍“有些没对齐”：编辑器版面数据显示第一行略超行宽，冒号与“（”各被压缩 3.83 px，“1.”与名称首字左移约 0.18 字。改为按第一行实际排版位置对齐（只读读取版面），并在写后等待命令排空再做表格适配（首版漏等导致表格未适配，已修正）。实测连续两次套用：34 段、表格适配、14 项全部符合，“1”102.83/“2”102.87 px，“深”124.17/“科”“公”124.2 px。2173 项测试、场景 580 项、构建与桌面版闸门通过。

全功能实测（2026-11-03，用户授权在 test 公文随意修改）：读取、格式检查、定位、套用（两次，含表格适配）、AI 核稿（DeepSeek V4.1 Flash，19–24 条建议）、定位、单条接受、一键接受、忽略、查看读取的正文、与 AI 讨论、一键复制诊断信息、扩展弹窗与完整设置页均可用。发现并修复：①正文编辑器晚于页面加载时侧栏停在“没有找到公文编辑器”（改为打开侧栏即重读并每 3 秒重试）；②一键接受遇到写入前才判定为涉及表格的建议时整批中止（改为跳过继续，`boundary-unsupported` 分支同时清除“已派发”标记；原文变化仍停止）；③接受后标题“发现 20 条（已修改 1 条）”易误解、已修改仍可“忽略”、出现“下次核稿时会重新识别自动编号”（改为“还有 N 条待处理”，去掉忽略与该提示及保存提示）；④对话看不到核稿建议，问“第 6 条”无法对应（改为按侧栏编号附上建议与状态，实测问“第 10 条”答对）。2178 项测试、场景 583 项、构建与桌面版闸门通过。

第二轮全面实测（2026-11-03 下午，test 公文）：覆盖读取、检查/定位、套用（标题空行、各级标题、全角序号、附件 11 项与长名称、附件夹空行、落款空行与首尾空格、全半角各类、表格、显示标记视图、关闭修订、连续两次套用结果一致）、AI 核稿两轮（单条接受、忽略、原文改动后拒写、一键接受）、多轮对话、侧栏与设置页。修复：①读取中途编辑器才注册导致的“公文状态已变化”改为自动重读；②落款等文字重复的段落无法定位（改为带相邻文字定位、只选中本段）；③附件之间夹空行时“2.”被当三级标题且未按实测对齐；④对话把“已修改”说成未写入（正文标签误写“未写入编辑器”）；⑤若干侧栏文案。2187 项测试、场景 585 项、lint、typecheck、构建与桌面版闸门通过。待用户决定：有附件说明时结束语前空行不检查；附件之间空行是否删除；正文/附件名称加粗与公文标题加粗不检查不改；表题按正文排；结果页无「重新核稿」按钮。

修订痕迹实测（2026-11-04，用户授权可点「保存」「显示/隐藏痕迹」）：整篇正文原为同一作者的“插入”修订，在其中修改不另起痕迹；为测痕迹先接受全部修订并保存为基线，再做删词、错字替换、标题插字、删标题前缀、删一句、整段删除（含段落标记）、插入段与空行并保存（10 条修订）。结果：读取与检查不含已删文字，整段删除不计段号；定位跳过隐藏文字；显示痕迹（批注框）时检查、套用不受影响；套用保留删除文字，但修订模式下格式变更记为格式修订（10→63 条，保存后保留，再次套用不增加）——是否接受由用户决定。修复：⑥自动编号标题首次套用行距被清空（排版稳定后补写，放在表格适配后，否则表格适配被跳过）；⑦模型访问授权缺失时提示改为重新授权。用户重新授权后完成 AI 核稿痕迹测试：已删文字不进入核稿，“发声”“审合”“办里”等可见错字识别；夹有删除修订的段落拒写并说明原因，普通段落接受后留下删除+插入修订（插件写入可追溯）。修复：⑧设置页授权缺失时显示「重新授权」；⑨一键接受遇夹有删除修订的建议改为跳过继续，写后瞬时读取差异先重读一次。复测：一键接受 24 条→成功 21、转手动 10，原有删除痕迹全部保留，修订 61→102。一键接受中途「停止」因批次约 2 秒完成，真机未能点中。用户随后决定（2026-11-04）：下一节点看到本节点和上一节点的痕迹即可，本节点改到的位置旧痕迹可被覆盖；已放开“修改区间不得覆盖已删除修订”（ADR-002、M4 同步），仍一次赋值，加范围外痕迹核对。用户同日决定：格式修订保留；有附件说明时结束语前空行不检查不删；附件之间空行删除（已实现）；加粗只管三级标题（一二级去粗），其他原样；表题居中不缩进（已实现）；不加「重新核稿」；版本仍记 2.1.67。同日按优化建议实现第 4、5、7、8、9、10 项（核实提醒分组计数、编号字体读不到只作说明、核稿阶段与用时、字数随编辑更新、对话提示 OA 限制、空段借最近非空段定位）；第 5 项“按段落标记推断编号字体”因与既有“不拿段落字体代替”约定冲突且未真机核对，未采用。

格式套用与 AI 核稿联测（2026-11-04 傍晚，test 公文，修订开启、最终状态视图，用户授权点「保存」「显示/隐藏痕迹」）：先保存刷新到 2.1.67。检查只报表 1、表 2 两个表题未居中，套用 34 段后 15 项全部符合（修订 61→59，表题恢复原居中，原格式修订抵消）。AI 核稿 22 条（1 分 13 秒）：定位、单条接受、忽略（折叠到底部、一键接受数随之减少）、一键接受 15 条→成功 14、转手动 1（表头“购置↵时间”跨段），正文逐字核对一致，修订 59→85，保存刷新后保持。发现：①同段多处修改（合并卡或单条建议含两处改动）按“首处到末处”一次赋值，中间未改的文字也被删除重写：“（三）经营财务状况满足监管。依据……15 号”只为改“符合监管要求”和删一个空格，整句记为删除+插入，新文字全部继承标题楷体，复查报该段字体不符——涉及 M4“一次赋值、不循环写入合并卡成员”，待用户决定；②AI 改字后再套用：段内有删除修订的同段标题无法分段写字体（3 段）、标题加粗跳过、表内有删除修订的表格不适配（1 张），原因是可见文字与原生坐标长度不一致即放弃。已修复②：标题分段与加粗按原生坐标连续的可见片段分别写（隐藏删除文字不动，每片写前核对），表格适配允许表内删除文字（原始文字纳入前后快照核对），M8 同步；新增测试 4 项。lint、typecheck、141 文件 2203 项测试、场景 20 文件 596 项、构建与桌面版闸门通过。真机复测待重新加载扩展。

用户决定（2026-11-04）：①改为逐处写入——同一事务内把实际修改区间按可见文字逐字比对拆成各处改动（相隔不足 2 个未改字的合并，2 至 16 处），从后往前逐处一次赋值，未改文字及其格式、其中的旧删除修订不重写；每处写前核对、写后核对前后原始文字与删除标记，已赋值后不符即锁定；跨段、编号卡、恢复阶段等仍一次赋值（M4、ADR-002 同步）。②没有可接受的建议时不再显示灰掉的「一键接受（0 条）」与“其余建议仍可继续接受”：标题改为“还有 N 条建议需手动处理”，并说明剩下的需对照说明手动修改或忽略。新增测试：逐处写入 6 项（含修订文档中两处改动之间的旧删除保持不动）、侧栏 1 项；场景 R02 合并卡改为 3 次赋值。lint、typecheck、142 文件 2210 项测试、场景 20 文件 596 项、构建与桌面版闸门通过。真机未复测。

自建样本全面实测（2026-11-05～06，test 公文 requestid=254476，用户授权清空重建、开关修订、保存与刷新；11-06 起无人托管，扩展由代理在后台调用 `chrome.runtime.reload()` 重载）：构建手段——公开 JSAPI 只能整段写文字和设页边距（PageSetup 可读写，单位 96 dpi 像素），表格、多级自动编号、分页分节、图片改用编辑器 `pasteHtml` 粘贴 Word 格式 HTML，逐段格式用 `formatOp`，编号库编号用 `paraFormat.setList`；脚本与样本说明在 `experiments/live-fixtures/`（不入库，`SAMPLES.md` 含各样本预期）。样本：S1 基线通知、S2 长文（154 段、19,666 字）、S2L 极长版（320 段）、S3 多表格（5 表含嵌套/超宽/跨页）、S4 自动编号、S4b 编号库编号与手打编号混用、S5 修订痕迹（11 条修订、63 个隐藏删除字）、S6 格式混乱、S7 边界（分节、图片、软回车、特殊字符、超长段）、S8a–d 空/仅表格/仅标题/全自动编号。结果：读取、格式检查、定位（含隐藏删除文字、重复段落）、套用（修订开/关）、核稿、单条/合并/一键接受、忽略、手动改后拒写、对话（状态问答、拒改文档）、诊断白名单、并发（核稿中套用→结果失效）、收起侧栏与切换 OA 页签、扩展重载提示、刷新还原均符合预期。核稿：S1 两轮 5+2、4+2；S2 1 分 01 秒 14+5（埋设 14 处检出 13 处）；S3 58 秒 7+4（表内错字 2 处全检出）；S4 1 分 12 秒 8 条（重号、起始值、手打混用均检出）；S4b 21 秒 2 张编号卡；S5 38 秒 7+2（修订错字“开战”检出）；S6 1 分 9 秒 10+1；S7 56 秒 8+4。风格类误报每篇约 1～3 条。发现并修复（详见 `docs/reviews/live-fixture-findings-20261106.md`）：编号转换去编号命令缺字段致编辑器卡死；修订开启套用与侧栏读取互等锁定（派发前等读取，用户决定改用读屏障）；逐处写入落地前误判锁定；结果不明时对话断言写入状态；长文套用中途编辑器重新载入文档对象（第一次误判为排版未完，改为检测替换即停止并提示“第 N 段起未套用”）；文末之后空项被数成“读取不到”；套用后复查重试；超长提示含换行；修订开启删附件间空行后附件对齐中断；修订关闭删段后旧段落清单越过文末被当段落，误报编号无法确认（提示另写明段号）。除对话口径（未再出现结果不明锁定）外均已真机复测（编号转换在放宽前提后复测，见下）。检查：lint、typecheck、145 文件 2245 项、场景 20 文件 606 项、构建与校验、桌面版边界与构建通过。用户 2026-11-06 决定字距/缩放改用编辑器原生命令（formatOp 56/55，写后核对，不符即锁定），已实现并经 S6 修订开/关真机复测。用户同日决定编辑器中途重新载入后维持“停下提示、再点一次”，不自动续套。字数口径与 2 万上限计法维持现状（用户同日决定）。用户同日另决定：①编号转换放宽——编号后制表符转文字时不保留，编号级别带的缩进在转换后用 `formatOp` 101/102/103 写回并核对；真机复测时发现粘贴列表级别还带制表位，补为“允许制表位，正文含制表符时仍拒绝”；S4b（编号库列表）与新增 S4c（粘贴列表）修订开启下各两张编号修改卡转换成功、缩进不变、页面未锁定。②跨段修改遇全文图片/域仍转手动（维持）。③“本段”合并卡超过 2048 字时互不冲突的建议各自成卡；新增 S7c（2312 字不重复长段）同段 6 条各自成卡，两张错字卡分别接受成功。④套用不改纸张大小（附件可能用 A3）。第二轮检查：lint、typecheck、145 文件 2251 项、场景 20 文件 606 项、构建与校验、桌面版边界与构建通过。⑤超长段内建议有冲突时（新增 S7b：模型对重复长段另提覆盖错字的“删重复”改写，三条合为一张整段冲突卡，明确的错字也要手动改），用户同日选 B：只在超长段里把互相冲突的几条合成一张“同一处 N 条建议”冲突卡，其余各自成卡；同时修正拆卡时相同改动出两张卡（后一张会转手动并中断一键接受）。第三轮检查：lint、typecheck、145 文件 2256 项、场景 20 文件 606 项、构建与校验、桌面版构建通过；真机未复测（Chrome 17:24 重启后 DevTools 连接需用户在 Chrome 提示中允许；用户同日决定暂不复测）。

提示类优化（2026-11-11，用户同意“先做提示类”，对应发现记录“可优化”前 7 项）：目标——必然需手动的建议出卡时就标明，套用与复查提示直接说明未能调整的项目，空公文、正文预览、软回车和侧栏展开状态的显示更贴近用户所见。范围：`src/review/core/paragraph-review.ts`（`markStructuralManual`）、`src/wps/one-shot-numbering-read.ts`（只读结果增加表格行号 `tableLines`）、`src/review/numbering-messages.ts`（严格解析）、`src/layout/apply-message.ts`（`describeLayoutRecheck`、0 段与重载文字）、`src/wps/one-shot-layout-apply.ts`（只改重载起点的取法）、`src/review/core/review-ui.ts`（`hasBodyText`）、`src/review/core/numbering-context.ts`（`numberingPreview`）、`src/ui/`（Sidebar、ReviewComparison、sidebar-state）、内容脚本接线。非目标：不放宽或新增任何写入门禁，不改写入、恢复、权限和模型载荷；图形/域、格式不一致等接受时才能确认的原因不提前判断。安全不变量：表格行号只在本页使用、不发给模型；侧栏状态只在顶层页面本标签页 `sessionStorage` 记一个键（M2 §5 原为“不使用 storage”，按用户同意修改），不存公文信息，内容脚本仍不访问扩展存储。文档：M2 §5、M4（编号识别、出卡时标出需手动的建议）、M8 §2.1.69、CHANGELOG、发现记录。验证：合成回归通过，真机未复测。

追加（2026-11-11，用户要求做完第 8、9、10、12、13 项）：⑧格式检查新增“表格宽度”（只读：顶层表格各行宽度与所在节版心比较，1 毫米容差，与套用的“适应页面宽度”同一目标；嵌套表格、读不到列网格的列为不符或需人工确认，可定位），套用调不了的表格复查时会列出。⑨格式检查新增“序号连续性”（只读：按显示的序号核对，自动编号取编辑器标签、手打取段首文字；“一、”“（一）”两级提示重号、跳号、倒序或中途重新起头、不从一开始，“1.”“（1）”只提示同一串内的重号和跳号；附件名称不计，附件标题或另起标题后重新计；结果列为“需人工确认”并可定位，原“自动编号”项不再重复提示重号跳号）。⑩核稿提示词加一句，要求每条建议指出具体的错误、歧义、不一致或不规范，不为换说法、调语气或用词偏好提出修改（效果需真实模型验证，未测）。⑬实测样本工具从 `.output/live-fixtures/` 移到 `experiments/live-fixtures/`（`build/` 生成数据已忽略，lint 按 `experiments/wps-probe` 的先例忽略该目录）。检查：lint、typecheck、145 文件 2282 项、场景 20 文件 608 项、构建与校验、桌面版构建通过。⑫真机补测（2026-11-11 下午，test 公文，修订开启，扩展后台重载到当次构建 2 次）：侧栏展开后刷新仍展开；S8a 空公文显示“公文没有正文”、检查/套用/核稿不可用；S3“表格宽度”先报 4 个、套用后余 1 个（嵌套表格），套用提示与复查一致，并点名“表格宽度”；S3 两张跨单元格建议出卡即标“涉及表格”需手动；S4“序号连续性”列出 6 处，与埋设一致，行内文字据实测改简（期望只写应有的序号）；S4 正文预览在识别编号后带序号；S7（Letter 纸）套用后提示点名“纸张与页边距”并说明纸张大小不会自动调整；S7b 同一超长段 3 张拆开的卡经「一键接受」全部写入（两处错字改正、修订 6 条、未锁定）。未在真机触发：超长段冲突卡（方案 B，模型本次未给出冲突建议）、软回车显示（未在含软回车的建议上核稿）、套用后复查重试、结果不明时的对话口径、编辑器重载起点。提示词效果：S7b 本次 3 条建议均为实质问题、未再出现“删去重复”的大段改写，样本太少不能下结论。当日模型响应慢（S3 4 分 19 秒、S7b 3 分 3 秒）。末轮检查：lint、typecheck、145 文件 2282 项、场景 20 文件 608 项、构建与校验、桌面版构建通过。

契约：M8 §2.1.67、M7 §2.1.67；回退：`.output/backups/chrome-mv3-2.1.66-before-width-20261103`。未发布/推送；OA 写入仅限上述测试套用，未保存。

# 2.1.66 试用候选：标题与正文同段只套到第一个句号、三级标题加粗（2026-11-03）

用户要求：一、二、三级标题单独成行（无标点）时整段按标题；与正文同段时只把开头到第一个句号（含）设为标题字体，其后按正文仿宋；段内没有句号时整段按标题；三级标题（1.）加粗。已实现：套用整段写段落格式与字号，同段时改为分两段经文档级 Range 写字体名（三级标题前段加粗、后段取消加粗），每段写前核对位置与原文；三级标题和同段标题逐段写、不入组。分段核对不通过时不锁定，字体名保持原样并提示手动设置。实时检查按同一规则核对字体与加粗。验证：lint、typecheck、140 文件 2144 项测试（新增 7 项）、场景 20 文件 566 项、构建 27 文件 978.59 kB 与桌面版边界闸门通过。真实 OA 未做写入。

用户待办：Chrome 扩展页重新加载 DocReview，刷新公文页，确认侧栏为 2.1.66。
1. 在副本中点「检查格式」：“（一）有效化解行车安全隐患。该车辆……”整段楷体时字体项应报不符，期望“标题到第一个句号楷体_GB2312，其后仿宋_GB2312”；未加粗的“1.”标题应报不符。
2. 点「套用标准格式」：“（一）……隐患。”为楷体、其后为仿宋；“二、公务用车更新的必要性”整段黑体；“1.”标题部分加粗；自动复查通过。保存由你决定。

契约：M8 §2.1.66、M7 §2.1.66；回退：`.output/backups/chrome-mv3-2.1.65-before-heading-run-in-20261103`。未发布/推送或执行 OA 写入/保存。

# 2.1.65 试用候选：全面审计问题统一修复（2026-11-02）

按 `docs/reviews/project-audit-20261102.md` 统一修复 A-01–A-13、A-16–A-18 与文档漂移（A-14 版本库处置由用户决定；A-15 超长函数不单独重构）。写入、恢复、锁定与保存行为不变，只会更严：表格适配失败的诊断给出表格序号；侧栏不再显示错误码、字数与差异位置；档案存储损坏时不撤销授权；存储访问限制未生效时拒绝写入设置；已核对构建上原生表格判定不明时不再凭公开接口的“否”合并写入；后台只转发能解析的套用结果；对话截断报 `length-cap`；POST 不带 Cookie；删除两个死模块；实时复查不在页面全局缓存结果；随包附 React 许可。验证：lint、typecheck、139 文件 2137 项测试、场景 20 文件 566 项、构建 27 文件 976.49 kB（门禁新增常驻 MAIN 无写命令、许可文件）、桌面版边界闸门与构建均通过。真实 OA 未做写入。

用户待办：Chrome 扩展页重新加载 DocReview，刷新公文页，确认侧栏为 2.1.65。
1. 再遇到“无法确认套用结果”时点「一键复制诊断信息」发回：`layout.applyFailure` 现在给出阶段与段序号，表格适配阶段给出表格序号。
2. 可选现场核对（审计第 6 节）：重启浏览器后在 OA 页内容脚本上下文执行 `chrome.storage.local.get(null)` 应无权访问；表格副本中对表内段落只读调用 `Information(12)` 的返回值。

实现卡：`docs/archive/tasks/audit-fixes-20261102.md`；回退：`.output/backups/chrome-mv3-2.1.64-before-audit-fixes-20261102`。未发布/推送或执行 OA 写入/保存。

# 2.1.64 诊断候选：套用无法确认的失败位置（2026-11-02）

用户在公文 requestid=256399（修订模式、最终状态视图）套用后提示“无法确认套用结果，已暂停本页的修改功能”。只读核对：诊断 `layout.error` 为 null、`apply` 为 null；套用其实已基本执行（落款上方插入 2 空行、删除日期与联系人间空行，隐藏的“空格+段落标记”留在联系人行首），复查 13 项全部符合。原因定位受阻：MAIN 返回的 `apply-failed` 不在诊断白名单，被序列化为 null。已修复诊断并新增 `layout.applyFailure`（阶段@Item序号:s/e，或 no-response/invalid-response/exception）；锁定与写入行为不变。lint、typecheck、141 文件 2077 项测试、构建与桌面版门禁通过。真实 OA 未做写入。

实机复现（用户授权代操作）：重载 2.1.64、刷新公文页（未保存的上次套用被还原，检查出 7 项不符），再次套用成功——35 段、页边 4/4、表格 2/2 适配、落款空行已调整，总耗时约 10 秒，自动复查全部符合，未锁定。失败为偶发，未能复现。该文有 2 个表格；上次失败时段落格式均已写完，与 M8 表格适配“回执后同一 5 秒期限内等待排版稳定、超时锁定”的收尾步骤吻合，但未证实。套用结果未保存，保存由用户决定。

用户待办：再遇到锁定时点「一键复制诊断信息」发回，`layout.applyFailure` 会给出阶段与段序号。

回退：`.output/backups/chrome-mv3-2.1.63-before-apply-diagnostics-20261102`。未发布/推送或执行 OA 写入/保存。

# 2.1.63 试用候选：套用删除标题上方空行（2026-10-16）

已修复套用标准格式后公文标题上方仍留空行的问题：套用时删除文首标题之前的全部空段（含只含空格的段），标题文字与段落属性不变；文首是序号标题、编号段、主送或落款时不处理。守卫同落款空行（已核对构建、可编辑、无表格/编号/内容控件，修订模式只在最终状态视图），逐段核对，派发后不符即锁定。实时检查新增“标题上方空行”项。lint、typecheck、121 文件 1924 项测试、构建门禁通过；真实 OA 未做写入。

用户待办：Chrome 扩展页重新加载 DocReview，刷新公文页，确认侧栏为 2.1.63。
1. 在标题上方留有空行的副本中点「检查格式」：应出现“标题上方空 N 行（应无空行）”。
2. 点「套用标准格式」：提示含“标题上方的空行已删除”，标题顶到首行，自动复查通过。若开着修订且显示删除标记，提示请手动处理——切到“最终状态”视图再套用即可；保存由你决定。

实现卡：`docs/archive/tasks/title-leading-blanks-20261016.md`；回退：`.output/backups/chrome-mv3-2.1.62-before-title-blanks-20261016`。2.1.62 ChatGPT 思考强度及此前版式/编号待验收事项继续保留。未发布/推送或执行 OA 写入/保存。

# 2.1.62 试用候选：ChatGPT 全部当前型号思考强度（2026-10-16）

已修复 ChatGPT 订阅设置禁用思考选择、核稿/对话请求丢弃档位的问题。当前账号可见的全部七个型号均可选低、中、高、极高、最强，保留服务默认与原有 high 偏好、型号及凭据。provider 25 文件 356 项、lint、typecheck、隔离浏览器 UI、构建门禁通过。GPT-5.6 Sol high 合成真实调用 HTTP 200，completed 回显型号和档位一致；其他型号覆盖目录能力与合成回归，未逐一真实推理。

用户待办：Chrome 扩展页重新加载 DocReview，重开设置并刷新公文页，确认 2.1.62；ChatGPT 任一当前型号均应可调整思考强度，选择自动保存，无需重新登录。此前版式/编号待验收事项继续保留。

证据：`docs/reviews/chatgpt-thinking-20261016.md`；实现卡：`docs/archive/tasks/chatgpt-thinking-20261016.md`；回退：`.output/backups/chrome-mv3-2.1.61-before-chatgpt-thinking-20261016`。未发布/推送或执行 OA 写入/保存。

# 2.1.61 试用候选：落款居中与结束语空行（2026-10-10）

用户反馈 2.1.60 套用后“落款名称没有以时间为准居中排布，特此函复与正文之间有空行”。只读诊断 test 公文第 31 页：署名行末 3 个空格、成文日期行首 26 个/行末 2 个空格（右对齐时行尾空格也占位），结束语上方有一个含空格的空段；原检查不看这两类问题，所以显示通过。已修复：套用在格式写入前删除结束语与正文之间的空段（至多 3 个，上方须为正文），删除成文日期、署名、联系人行首尾空格；守卫同落款空行调整，派发后不符即锁定；修订模式只在最终状态视图写入。实时检查同步标出结束语前空行与带首尾空格的落款行。

验证：lint、typecheck、120 文件 1888 项测试通过（新增结束语空行、首尾空格及其与段首空格清理的分工、修订视图、不可映射/内容控件跳过、写入未生效锁定、检查与侧栏文字等 14 项）；构建 26 文件 966.82 kB，manifest 2.1.61，门禁通过，权限不变。真实 OA 未做写入。

用户待办：在扩展页重新加载 DocReview，刷新 test 公文页，确认侧栏为 2.1.61。
1. 先点「检查格式」：“落款空行”应报“结束语与正文之间空 1 行（应紧接正文）”，“缩进”应标出署名与成文日期“行首或行尾有空格”（若你已手动改过则不报）。
2. 在副本中点「套用标准格式」：提示应含“结束语与正文之间的空行已删除”“…行首尾的空格已删除，落款单位按成文日期居中”；页面上“特此函复！”紧接正文，署名与日期居中对齐，套用后自动复查通过。
3. 若开着修订且显示删除标记，空行与空格不会删除，提示请手动处理——切到“最终状态”视图或手动删除即可；保存由你决定。

回退：`.output/backups/chrome-mv3-2.1.60-before-signature-whitespace-20261010`。实现卡 `docs/archive/tasks/signature-whitespace-20261010.md`。未推送/发布或执行 OA 保存。

# 2.1.60 试用候选：格式检查只依据实时公文（2026-10-10）

用户要求删掉基于已保存公文的检查，格式检查所有功能只依靠实时公文。已删除：已保存 DOCX 的下载与段落/样式解析、正文与各级标题样式卡、实时与已保存结果的合并、“当前已符合但已保存版本不符合，请保存后复查”提示、套用前的已保存表格扫描（表格前缀、扫描完成标记、样式名字段）。实时检查不可用时说明原因并请稍后重新检查，纸张与页边距仍按当前编辑器判断。套用的表格识别改为：已核对构建由原生段落模型判定（含未保存表格），并以“明确不在表格”作为相邻正文合并写入的证据；其他构建沿用编辑器接口探测，未知逐段写。AI 核稿的编号回退仍可读已保存公文（与格式检查无关）。

验证：lint、typecheck、120 文件 1874 项测试通过（删除的是只覆盖已保存解析器的测试；合并写入、表格适配、段距、落款等测试改为以编辑器自身信号驱动）；构建 26 文件 962.72 kB，门禁通过，权限不变。真实 OA 未做写入验证。

用户待办：在扩展页重新加载 DocReview，刷新 test 公文页，确认侧栏为 2.1.60。点「检查格式」应只显示实时结果、不再出现“已保存的版本”字样；在副本中「套用标准格式」，确认表格内容不被改动（含刚插入、尚未保存的表格），正文照常套用。

回退：`.output/backups/chrome-mv3-2.1.59-before-live-only-format-20261010`。实现卡 `docs/archive/tasks/live-only-format-20261010.md`。未推送/发布或执行 OA 保存。

# 2.1.59 试用候选：AI 识别与修改编号（2026-10-10）

起因：test 公文已保存 DOCX 含修订（150 处插入、5 处删除），核稿编号解析遇修订失败关闭，AI 看不到“一、”“二、”。用户要求 AI 不仅能看到、还能修改编号（自动与手动）。已实现：已核对构建实时读取编辑器自动编号（已保存 DOCX 作回退，并按最终状态读修订）；补加文字序号写入前由 MAIN 实时确认该段无自动编号；AI 修改/删除自动编号时，把该段及其后同组自动编号从后往前转为文字编号（显示的序号不变）再改序号，单独接受、逐步核对，不能确认即锁定。

验证：lint、typecheck、126 文件 2006 项测试通过；构建 26 文件约 1.01 MB，门禁通过，权限不变。真实 test 公文只读：实时读取与正文读取逐字一致，读到第 6 行“一、”、第 8 行“二、”；转换前置条件均满足。真实写入未执行。详见 `docs/reviews/numbering-edit-20261010.md`。

用户待办：在扩展页重新加载 DocReview，刷新 test 公文页，确认侧栏为 2.1.59。
1. 点「AI 核稿」，侧栏应显示“已识别 2 处自动编号”，不再出现“暂时无法识别自动编号”；AI 不应再建议给前两个标题补“一、”。
2. 补号验收：在副本中删去一个手打序号（或用无自动编号的标题）核稿，补号卡应可接受；对带自动编号的段落补号应转手动并说明原因。
3. 自动编号修改验收：在副本中制造一处自动编号问题（例如把一个标题的自动编号改成“1.”样式，或让两组编号都从“一、”开始），核稿后若出现编号修改卡（卡片注明“是自动编号”），单独点接受；确认目标序号已改、其后同组序号变为文字但显示不变、修订记录正常。不满意可在 WPS 中撤销，保存由你决定。
4. 若页面锁定或提示无法确认，用「一键复制诊断信息」把 `numbering`、`numberingConvert` 字段发给我。

回退：`.output/backups/chrome-mv3-2.1.58-before-numbering-edit-20261010`。实现卡 `docs/archive/tasks/numbering-edit-20261010.md`。未推送/发布或执行 OA 保存。

# 2.1.58 试用候选：Claude 思考强度（2026-10-10）

已修复本地预设 none 导致思考选择禁用、已保存密钥仍提示输入 API Key。代理专用格式提供低/中/高/最强；v8.0.23 把极高映射最强，界面如实说明。旧预设一次性迁移，保留用户型号、密钥、地址、预算；当前真实扩展的本地密钥、origin 权限和目录读取已核对成功。

验证：lint、typecheck、125 文件 1949 项测试通过；实际构建的隔离 Chrome 迁移/选择/密钥提示及既有 UI 回归通过；Opus 5.5 四档真实合成短句调用均成功、返回型号一致。构建 26 文件 976.46 kB，manifest 2.1.58，门禁通过。详见 `docs/reviews/claude-thinking-20261010.md`。

用户待办：在扩展页重新加载，再打开设置确认「Claude 本地代理（四档思考）」；无需重填密钥，原最强偏好保留。刷新测试公文页验收。下面历史待验收事项保留，使用当前 2.1.58，旧版本号只代表历史状态。

回退：`.output/backups/chrome-mv3-2.1.57-before-claude-thinking-20261010`。实现卡 `docs/archive/tasks/claude-thinking-20261010.md`。未推送/发布或执行 OA 保存。

## 2.1.57 试用候选：模型接入与目录更新（2026-10-10）

实现与本机检查完成：ChatGPT 目录按实际扩展版本取可见模型，各厂商手动更新显示成功/无变化/具体失败原因，失败保留同账号上次成功目录；新增 Claude Pro / Max 本地代理入口。CLIProxyAPI v8.0.23 经用户批准安装、启动并登录，真实合成对话与核稿通过。

验证：lint、typecheck、124 文件 1937 项测试通过；构建门禁通过，26 文件 974.07 kB，manifest 2.1.57。DevTools 已确认浏览器加载 2.1.57；OpenAI 7 个可见型号（含 GPT-6.1 Sol）、手动更新后的无变化提示及 DeepSeek 目录通过。Claude Sonnet 5.5 合成调用请求/响应型号一致。其他厂商无本次可用凭据，GLM/方舟未核实官方目录合约，具体边界见 `docs/reviews/model-access-20261010.md`。

用户待办：在完整设置 Anthropic 卡片选择「Pro / Max · 本地代理」，按 `docs/pilot/claude-local-proxy.md` 复制并填写本地访问密钥，保存、授予本机 origin 权限，刷新目录后选择模型；刷新测试公文页验收核稿。当前 OpenAI 选型保持原值。下方历次待验收项保留，统一使用当前 2.1.57；旧版本号仅记录当时状态。

回退包：`.output/backups/chrome-mv3-2.1.56-before-model-access-20261010`。实现卡已归档到 `docs/archive/tasks/model-access-20261010.md`。没有代用户保存 OA、推送或发布。

## 2.1.56 试用候选：审查修复与性能优化（2026-10-10）

用户要求修复 2026-10-09 审查全部 7 项问题并实施 4 项优化，已完成本地实现：实时检查失败撤下旧结果、布局请求代际防乱序；DOCX 分散对齐、自动段距继承、跨 run 前缀和单次实体解码；晚初始化 WPS API 恢复；表格元数据专用扫描、namespace 按需复制、轻量换行规范化，以及稳定 registry 下省去重复 600ms 等待。首次/失败/registry 变化仍等待，每次重新读取全部分支，迟到 frame 继续失效；写前后复核与写锁保持。

验证：原 7 项回归在旧代码均失败，修复后通过；最终 lint、typecheck、122 文件 1913 项测试通过；本机 `pnpm --config.verifyDepsBeforeRun=false build` 写出 26 文件 968.22 kB，manifest 2.1.56，构建门禁通过。未新增依赖或权限，未执行真实 OA 写入/保存。DevTools 本轮连接超时，浏览器加载版本未确认。合成性能结果、限制及详细验收见 `docs/reviews/review-fixes-20261010.md`；实现卡已归档到 `docs/archive/tasks/review-fixes-20261010.md`。

用户待办：在扩展页重新加载 DocReview，再刷新 test 公文页，确认侧栏为 2.1.56；核对连续格式检查、分散对齐/自动段距、含空白与拆分 run 的自动编号文档、读取恢复与连续接受耗时。下方历史待验收事项继续保留，统一使用当前 2.1.56 执行，旧版本号只记录当时状态。

回退包：`.output/backups/chrome-mv3-2.1.55-before-review-fixes-20261010`。

# 2.1.55 试用候选：二次审查修复（2026-10-08）

对 2.1.54（`cd6f2d7`）的全面代码审查提出 7 项问题与 4 项性能建议。用户对照 2.1.54 核查并复现后确认问题全部存在、性能方向合理但收益要分条件，要求先修问题与格式检查后的重复读取，600 毫秒读取等待单独处理，并补充了修法要求。本轮修复：
1. 编号对应：已保存检查的编号解析（只取版式）投影段落文字时忽略 `w:del`/`w:moveFrom`，与段落解析一致；一处移动修订不再使全部段落标为“编号未知”。核稿编号解析遇修订仍失败关闭。
2. 页面设置：已保存 DOCX 先剔除修订历史再取最后一节，`sectPrChange` 里修订前的纸张与页边距不再当作当前设置（已有遗漏，非 2.1.54 引入）。
3. 复读排队：核稿复读与格式定位同时需要读取时依次排队，各自发新请求、保留各自 10 秒上限、不共享旧结果；会话失效、重新读取或页面失效时一并取消。已完成的核稿不再被判为读取失败。
4. 隐藏段首空格：分开记录“是否清理完成”与“是否改动文字”；只删掉一部分时计为未清理，但先重新定位再写格式（重新定位失败则跳过该段格式）；已发出的删除都已核对则不锁，写后结果不明仍锁定。
5. 文档身份：会话读取前后各查一次编辑器文档身份，会话仍有效且两次一致才提交快照；读取期间换了文档则该次读取失败（`document-changed`）；无法识别时仍可阅读与核稿，修改类操作拒绝。属加固项，不是已证实的误写，后续仍有正文与范围复核。
6. 后台区分 `target-changed`（换了文档）与 `target-ambiguous`（无法确认唯一可识别编辑器）；页面收到前者即使会话失效并提示重新读取，均在注入前，不锁。
7. 写入、恢复、定位、套用消息必须携带身份，缺少即 `payload-invalid`；后台只按 `documentIds` 注入，去掉不带身份按 frame 注入的旧路径。

性能：「检查格式」结果已含有效且自请求起 3 秒内的实时读数时，不再立即重复完整实时读取，按 3/6/12/20 秒退避复查；无可用读数或读数已超过 3 秒仍立即读取，套用后的即时复查不变。未改：600 毫秒登记等待（单独处理，需验证迟到 frame、换文档与连续接受）、换行规范化轻量路径、命名空间表按需复制。身份算法不改：OA 保存后地址是否变化见第 13 项验收。

主 Agent 验证（云端会话，经用户同意在云端容器按锁文件安装依赖）：改动前基线 118 文件 1861 项测试通过；改动后 lint、typecheck、118 文件 1876 项测试通过（新增 15 项：移动/删除修订下的编号对应、修订过的页面设置、核稿复读排队与随会话取消、隐藏空格部分删除计为未清理且只向重新定位后的范围写格式、读取前后身份核对与读取期间换文档、无法识别时拒写、后台 `target-changed` 不锁并要求重新读取、缺少身份的修改类消息被拒、格式检查后不重复实时读取及两种回退）。第 1～5 项与重复读取均先确认新测试在旧代码上失败；第 4 项另确认“只改返回值不重新定位”的改法也会失败。`pnpm build` 写出 26 文件 965.92 kB，构建门禁通过，权限不变。新版尚未在真实 OA 运行，未执行任何真实写入或保存。

本机补修与构建（2026-10-08）：基于 `claude/serene-cerf-7q09zb` 的 `37de3af` 补齐正文 `noBreakHyphen` / `softHyphen` 元素的段落前缀解析，与编号解析分别保留 U+2011 / U+00AD；不再因漏字符而使全部段落编号对应失败。新增 6 项回归在修复前均失败，修复后 5 个相关测试文件共 118 项通过，lint、typecheck 通过；本机 `pnpm build` 写出 26 文件 966.03 kB，构建门禁通过，manifest 为 2.1.55，权限未变。使用已有依赖，未重装；补修纳入 2.1.55 版本记录。旧构建备份 `.output/backups/chrome-mv3-2.1.54-before-2.1.55-local-20261008`。实现卡见 `docs/archive/tasks/docx-special-hyphens-20261008.md`。未替用户重载扩展、刷新公文或执行 OA 保存，实际侧栏版本与第 13 项仍待验收。

用户待办：在扩展页重新加载 DocReview，刷新 test 公文页，确认侧栏为 2.1.55，按下方第 13 项验收；第 6～12 项同样在本版进行。

说明：实现卡 `docs/archive/tasks/review-fixes-20261008.md`。

## 2.1.54：代码审查修复（2026-10-03）

Codex 审查（基于 2.1.53 / `2edfb77`）提出 6 项问题，主 Agent 逐条核对代码属实（第 1、3、4 项用合成样本复现），全部修复：
1. 段首空格：删除已发出而核对不符即 apply-failed 锁定，不再整段重写、不写该段后续格式；隐藏空格逐字删除按标记字核对；尚未发出写入时的失败仍只跳过该段空格。
2. 文档绑定：每次读取成功后记录编辑器文档身份（frame `documentId` 与地址摘要，不透明，只在扩展内部比较）；接受、恢复、定位、套用前再查一次，换了文档则不派发并使会话失效（侧栏提示重新读取），无法确认则不派发；Background 再核对并按 `documentIds` 注入。
3. 已保存 DOCX 链接：已知编辑器 fileid 而页面链接都不匹配时，不再采用唯一链接，回退裸 fileid 通道。
4. DOCX 修订历史：解析段落、字符属性和样式前剔除 `pPrChange`/`rPrChange` 等修订记录及已删除、移出的文字。
5. 标题序号：套用、实时检查、已保存检查与落款判断共用一组规则（百千零〇、全/半角括号与数字，“1.5亿元”按正文）；自动编号标签括号须成对；三条路径用同一组样本测试。
6. 诊断模型：按请求分别记录核稿与对话的请求/返回型号（`diagnosticSchema` 4）。

优化：套用结果提示移为独立模块，身份比对为纯函数，均有单测；注入设等待上限（读取 60 秒、定位 30 秒、写入 60 秒、套用 270 秒），只读超时按失败，写入/套用超时按结果不明锁定，不重试。

主 Agent 验证：lint、typecheck、118 文件 1861 项测试通过（新增：段首空格写后不符锁定与隐藏空格不重复删除、三路径标题一致性与自动编号标签、DOCX 修订历史、链接不匹配、按请求记录模型、身份格式与比对、后台按 `documentIds` 注入与导航后拒绝、处理器解析与路由、内容脚本在换文档或无法确认时不派发、注入超时）；`pnpm build` 写出 26 文件 965.33 kB，构建门禁通过，权限不变；新版尚未在真实 OA 运行，未执行任何真实写入。

用户待办：在扩展页重新加载 DocReview，刷新 test 公文页，确认侧栏为 2.1.54，按下方第 12 项验收；第 6～11 项同样在本版进行。

说明：实现卡 `docs/archive/tasks/review-fixes-20261003.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.53-before-review-fixes-20261003`。

## 2.1.53：落款识别与跨修订定位修复（2026-10-03）

用户套用 2.1.52 后反馈两点：格式检查第 84 段“定位”无效；落款与正文仍空 2 行，日期与联系人之间仍空 1 行。只读核对：日期为“2026年9月 日”（日留空）未被识别，落款块因此未识别；第 84 段可见只有段标，内含 74 个已删除修订字符，定位锚点跨过它们导致可见坐标与原生坐标相差 74。2.1.53：日期允许月、日留空；落款空行调整对“修订文字在前、可见部分在后”的空段只删除可见部分（修订文字保留并并入下一段），夹在中间的不处理；定位在已核对构建上按隐藏区间把可见坐标映射为原生坐标，`Range.Text` 等于宿主投影才选中（核稿卡片同样受益）。

主 Agent 验证：lint、typecheck、115 文件 1815 项测试通过（新增：日留空日期与修订空行的落款场景、修订文字夹在中间不处理、跨删除修订的定位映射及无原生模型时原样失败）；`pnpm build` 写出 26 文件 961.22 kB，构建门禁通过；新版尚未在真实 OA 运行，未执行任何真实写入。

说明：实现卡 `docs/archive/tasks/signature-fixes-20261003.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.52-before-signature-fixes-20261003`。

## 2.1.52：落款空行（2026-10-03）

套用标准格式前，在已核对构建上按原生模型的可见文字找出落款块（成文日期、其上至多 2 行署名、其下联系人），自下而上删除块内空段、把正文与第一行署名之间调整为 3 个空段（多删少补，补行只在第一行署名首字前插入段标）。每次写前复核原文与位置并严格复读 Range，写后重读核对可见行序列，不符即 apply-failed 锁定、不重放；含隐藏修订的空段不写并提示未调整。实时检查新增“落款空行”。test 公文当前正文后 2 个空段，套用后应补到 3 个。

主 Agent 验证：lint、typecheck、115 文件 1812 项测试通过（新增：可真实增删段落的模拟文档上补行、删行、块内删行、已符合不写、隐藏修订不写、未核对构建与无署名不写、写入无效即锁定；实时检查符合/不符合；侧栏提示与诊断枚举）；`pnpm build` 写出 26 文件 958.05 kB，构建门禁通过；新版尚未在真实 OA 运行，未执行任何真实写入。

说明：实现卡 `docs/archive/tasks/signature-spacing.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.51-before-signature-spacing-20261003`。

## 2.1.51：多行标题与落款识别（2026-10-03）

格式套用与检查（不调用模型）按同一组规则识别分段书写的多行标题、成文日期、发文机关署名和联系人：标题各行按标题套用；成文日期右对齐、右空 4 字；署名右对齐、以成文日期为准居中（右缩进 4+(日期宽−署名宽)/2 字）；联系人左对齐、首行 2 字。右缩进经已核对构建的原生段落命令写入（opType 103、字符单位），沿用 2.1.25/2.1.36 的守卫与写后读回，失败锁定不重放；未核对构建只写对齐与首行缩进。日期判断改为整段锚定。依据为 test 公文只读结构核对与已加载脚本静态核对（`docs/evidence/poc.md` 2026-10-03）。

主 Agent 验证：lint、typecheck、114 文件 1801 项测试通过（新增 15 项：规则、套用原生命令与拒绝、未核对构建、实时检查角色、已保存检查、两处注入函数独立上下文运行）；`pnpm build` 写出 26 文件 951.20 kB，构建门禁通过；新版尚未在真实 OA 运行，未执行任何真实写入。

说明：实现卡 `docs/archive/tasks/signature-title-roles.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.50-before-signature-roles-20261003`。

## 2.1.50：核实提醒卡显示修正（2026-10-03）

用户反馈一张卡片的说明与修改建议对不上。只读查看侧栏（只取长度和是否相同）：该卡原文与建议各 67 字且完全相同，即 AI 只提出核实疑点、没有给出修改文字；而前一条已接受的修改跨过了它的引用边界，上下文同步把它标成“与已确认修订涉及同一修改范围，已停止自动接受”。2.1.50：此类提醒卡只显示一次原文并注明未给出修改文字；同步时不再套用“同一修改范围”拒绝，引用内的修改照常跟随，跨出时只在找不到原文时说明；手动处理提示末尾的来源代码不再显示。不改核稿、接受与写入规则。

主 Agent 验证：lint、typecheck、113 文件 1786 项测试通过；`pnpm build` 写出 26 文件 941.03 kB，构建门禁通过；新版尚未在真实 OA 页面运行。

说明：实现卡 `docs/archive/tasks/reminder-card-display.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.49-before-reminder-card-20261003`。

## 2.1.49：纸张与页边距检查修复（2026-10-03）

用户反馈格式检查把“纸张与页边距”列为需人工确认。只读探查：当前部署公开 PageSetup 六项读取均抛错，原生逐节读数为 A4 与标准页边距。2.1.47 的合并展示把公开接口读不到的结果与已符合的实时逐节结果合并成“需确认”；内容脚本也从未把已保存 docx 的 `sectPr` 读数传入报告。2.1.49 有实时结果时按逐节读数判断并显示实际毫米读数，逐节无法确认才用当前编辑器 PageSetup 的完整读数；已保存 `sectPr` 用于已保存来源及保存提示。不改检查规则、套用流程、权限与网络范围。

主 Agent 验证：lint、typecheck、113 文件 1781 项测试通过；`pnpm build` 写出 26 文件 939.93 kB，构建门禁通过。依据见 `docs/evidence/poc.md` 2026-10-03；新版尚未在真实 OA 页面运行。

说明：实现卡 `docs/archive/tasks/page-setup-live-sections.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.48-before-page-setup-20261003`。

## 2.1.48：跨段修改自动化（2026-10-02）

当前部署的 WPS 公开接口缺少跨段门禁所需的格式/结构成员，原门禁对所有跨段修改拒写；测试公文又处于修订模式，修订路径也一律拒绝换段。2.1.48 在四个已核对构建上改用原生只读段落/字符模型执行同等门禁：段落不在表格、无自动编号、格式一致，拼接处字体一致，公文无图形/域/内容控件；开启修订时仅在最终状态视图允许，修改区间不得覆盖已删除修订。仍只做一次文字替换；写后逐字复核可见正文和段落格式，失败照旧锁定。需手动处理时卡片写明具体原因，诊断增加 `write.reason`。不改单段写入、版式检查与套用、权限与网络范围。

主 Agent 验证：lint、typecheck、113 文件 1774 项测试通过（新增 26 项原生跨段写入回归及消息/侧栏原因用例）；`pnpm build`（经 corepack，关闭依赖重装检查）写出 26 文件 938.84 kB，构建门禁通过。依据为 2026-10-02 只读探查（`docs/evidence/poc.md`）；未在真实 OA 执行写入。

说明：实现卡 `docs/archive/tasks/native-boundary-write.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.47-before-native-boundary-20261002`。

## 2.1.47：界面与文案精简（2026-10-02）

格式检查合并实时与已保存两套重复结果：有实时结果时以当前编辑内容为准，同一项只列一次，问题项置顶并写明段落、应为值和处理方式；当前已符合而已保存版本仍不符合时提示保存并刷新后复查。侧栏、弹窗和设置页去掉错误码与实现术语，技术细节移入「一键复制诊断信息」（白名单数值/枚举）。手动检查后立即做首次实时读取，后续退避不变。不改检查规则、写入/套用流程、权限与网络范围。

主 Agent 验证：lint、typecheck、112 文件 1746 项测试通过；`pnpm build` 写出 26 文件 930.06 kB，构建门禁通过。用合成数据服务端渲染 7 种侧栏状态并在隔离浏览器目视检查；未在真实 OA 页面验证。

说明：实现卡 `docs/archive/tasks/ui-copy-simplify.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.46-before-ui-copy-20261002`。

## 2.1.46：固定扩展 ID（2026-10-02）

所有构建写入固定公钥，扩展 ID 固定为 `eggpallcomdofimbkpkcfghieabkeold`；构建门禁校验公钥，测试校验 ID 与公钥一致；私钥在未入库的 `.keys/`。取消 2.1.45 的可选构建，日常仍用 `pnpm build` → `.output/chrome-mv3`。

迁移：Agent 读出旧扩展非敏感设置（两个档案、启用 DeepSeek、思考 max、预算标记），用户移除旧扩展并从 `.output/chrome-mv3` 加载 2.1.46，Agent 写回设置；Key 未读取、未搬运。DevTools MCP 确认新 ID/版本，OA 门户新标签仅一个侧栏、控制台无 DocReview 错误。`pnpm check` 通过（111 文件 1736 项测试）。

用户待办：在 DocReview 设置页重新填写 DeepSeek Key（使用 GLM 时也填），按提示允许对应网站；保存后刷新 test 公文页，验收读取、核稿、接受、格式检查、对话。

说明：`docs/pilot/fixed-id-migration.md`；旧构建备份 `.output/backups/chrome-mv3-2.1.45-before-fixed-id-20261002`。

## 待用户验收

以下真实 OA 验收尚无用户结论，合并自 2.1.31–2.1.55 各候选的待验收说明（逐版原文见 `docs/archive/tasks/pilot-trial-log-20261002.md`）。在 test 公文或副本中进行，保存由用户执行；结果记入 `docs/pilot/acceptance.md`。

1. 设置与模型：重新填写 Key 并允许对应网站；原有账号可连接，切换模型、刷新目录正常；删除一个不用的档案后，在扩展详情“网站访问权限”确认对应网站已收回；核稿后在「一键复制诊断信息」中查看用量与有效思考档位。
2. 核稿与接受：读取、核稿（进度与思考显示正常）；结果较多时滚动、定位、接受；先接受第 1 条再一键接受，若拒写则复制含 `write.stage` 的诊断；重新读取后旧结果不再生效；对话正常。
3. 版式：检查当前编辑器与已保存两种来源，展开逐段明细并定位；套用后核对段前段后、固定行距与孤行、自动编号“一、”按一级标题处理、表格不受影响，记录总耗时与复制诊断；手动保存、刷新重开后复检。
4. 扩展生命周期：点一次扩展“重新加载”，公文页侧栏约 3 秒内换成可关闭的“请先保存公文，再刷新页面”提示；出现异常时，复制诊断给 Agent。
5. 界面（2.1.47）：格式检查中同一项目不再分“实时/已保存”重复出现，顶部结论与问题列表一致，问题项写明哪几段不符合、应为多少，展开后能定位；套用后提示套用段数并自动重新检查；当前已符合而未保存时出现保存提示；侧栏、弹窗和设置页不再出现错误码或英文技术术语，复制的诊断仍不含正文。
6. 跨段修改（2.1.48）：在测试副本重新核稿，分别接受一条合并误断段、拆分段落、删除空段的建议，开启修订（不显示修订标记的最终状态视图）与关闭修订各试一次；核对文字、段数、段落格式和字体，开启修订时确认 WPS 保留了修订记录。表格、自动编号、格式不一致等建议应转手动并写明原因。拒写或页面暂停修改时复制诊断（含 `write.stage`、`write.reason`）。用户保存并刷新后再复核格式。
7. 纸张与页边距（2.1.49）：点「检查格式」，“纸张与页边距”应在符合项中并显示 210 × 297 毫米及上 37、左 28、下 35、右 26 毫米；若仍列为需确认，复制诊断（含 `layout.report` 中 `live-sections`/`paper`/`page` 的状态与原因）。
8. 核实提醒卡（2.1.50）：重新核稿后，AI 只提疑点、没有给出修改文字的建议应只显示一次原文，并注明“AI 没有给出修改后的文字”，不再出现两段相同的“原文 / 修改建议”；接受前面的建议后，这类卡片不应再出现“与已确认修订涉及同一修改范围”；手动处理提示末尾不出现英文代码。
9. 多行标题与落款（2.1.51）：在测试副本点「套用标准格式」后核对：分两三段的标题各行均为小标宋 22 磅居中；成文日期右对齐且距右边 4 字；上方的单位名（1～2 行）各自以日期为准居中；“联系人”一行左空 2 字；“特此通知”和正文不受影响。套用后自动复查的“缩进”“对齐方式”不再报这些段落；若套用停止或页面暂停修改，复制诊断。用户保存并刷新后再复核。
10. 落款空行（2.1.52，2.1.53 修复日留空日期与修订空行）：在测试副本点「检查格式」，“落款空行”应显示正文后空 2 行、落款内空 1 行（不符合）；点「套用标准格式」后提示“落款前后的空行已调整”，正文与第一行单位名之间正好 3 个空行，单位名、日期、联系人之间没有空行，单位名文字不变；复查后“落款空行”符合。开启修订时确认增删的空行以修订显示。若提示未能调整或套用停止，复制诊断。用户保存并刷新后再复核。
11. 跨修订定位（2.1.53）：格式检查中第 84 段等位于文末已删除修订附近的段落，以及 AI 核稿卡片，点「定位」应选中对应文字（空段选中相邻文字）；失败时复制诊断（含 `reveal` 阶段与长度）。
12. 审查修复（2.1.54）：读取、核稿、接受、定位、检查与套用格式应与 2.1.53 表现一致，不应出现“无法确认当前公文编辑器”；含“（一）/(一)”标题或“1.5亿元”开头段落的公文，套用后复查结论与套用一致；「一键复制诊断信息」的 `model` 分别显示核稿和对话的请求/返回型号。如遇编辑器在不刷新 OA 页的情况下重新载入，再点接受、定位或套用应提示重新读取且不改动公文。出现暂停修改时复制诊断。
13. 二次审查修复（2.1.55）：读取、核稿、接受、定位、检查与套用格式应与 2.1.54 表现一致。核稿进行中切到格式检查点一次「定位」，核稿结束后应正常出结果，不应提示读取失败。在测试副本中保存一次 OA，再接受一条建议：记录是否被要求重新读取（判断保存后编辑器地址是否变化，决定身份算法是否需要调整）。若有含“移动”修订或修订过页面设置的已保存公文，格式检查不应几乎全部“无法确认”，纸张页边距按当前设置判断。出现暂停修改或意外的“重新读取”提示时复制诊断。

## 持续试用卡（2026-09-09 起）

目标：在真实测试公文/副本中验证已构建能力，把失败沉淀为合成回归。
授权：用户 2026-09-09 同意“真实公文持续迭代 + 回归样本 + 稳定版本”的推进建议。
范围：`docs/pilot/acceptance.md` 的验收矩阵及本卡待验收项。
非目标：未经证据标记通过、自动保存/提交、发布/推送、新增数据目的地、持久化真实正文。
安全不变量：严格唯一定位与写前后复核；空白相似只解释，不自动匹配写入；版式检查分列当前编辑器与已保存 docx 来源，保存后的结论以已保存 docx 为准。
验收标准：记录版本和实际结果，失败经合成样本复现、修复后再复核；矩阵具备实际结果后决定是否扩大试用。
必须运行的测试：修复时 `pnpm test:scenarios` + 定向测试；新候选 `pnpm check`。
状态：已有真实结论的仅限各自记录的部署与样本——A15/A30 自动段距（2.1.25 测试副本通过）、A31 普通单表适应宽度（2.1.26 通过）、A20 用户确认序号问题解决；A16 GLM 长思考及 A01–A14 等其他项继续待测，以 `docs/pilot/acceptance.md` 为准。不是后台自动任务；不因等待反馈而自动写公文或周期发消息。
