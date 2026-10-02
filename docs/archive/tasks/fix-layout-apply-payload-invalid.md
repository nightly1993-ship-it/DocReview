# 修复：版式套用因表格前缀校验失败返回 payload-invalid

## 目标

真实含表公文点击「套用标准格式」不再因表格空单元格前缀被整单拒绝为 `payload-invalid`；套用请求到达 MAIN 写入路径。空/非法前缀丢弃后继续套用，必要时回退到桥内表格探测。

## 范围

- 套用请求里 `tablePrefixes` 的生成与校验（content script → Background `parseRequestMessage` / `parseTablePrefixes`）
- 使 docx `prefix` 与「24 UTF-16、CR-free、trimmed」描述一致，避免 CR/LF 前缀被协议拒绝
- 对应单测；M8 Contract 仅补一句失败语义

## 非目标

- 不改 MAIN 白名单写入、对齐/行距/缩进通道、页边、空格守卫
- 不改检测报告、不自动保存/提交/流转
- 不增加权限、host、依赖或日志
- 不把 `payload-invalid` 误用于写成功后的结果
- 不在本任务做红头/版记/页码或表格 AutoFit 替代入口

## 允许修改

- `entrypoints/wps-reader.content.tsx`
- `src/review/background-handler.ts`
- 可选：抽出 `src/layout/table-prefixes.ts`（或等价小模块）供两边共用校验谓词，避免规则漂移
- `src/layout/docx-paragraph-metrics.ts`（prefix 去 CR/LF）
- `tests/review/background-handler.test.ts`
- `tests/layout/docx-paragraph-metrics.test.ts`（及新 helper 单测，若抽出模块）
- `docs/contracts/M8-format-apply.md`（只补 tablePrefixes 失败语义一句）
- `docs/tasks/current.md`（本卡）

## 安全不变量

1. 文本/版式写入仍须用户点击；套用不调用模型。
2. `docreview-layout-apply` 信封仍只允许 `type` 或 `type`+`tablePrefixes`；额外键、非对象、非数组、非 string 元素仍 `payload-invalid`。
3. 前缀最多 200 条、每条 1–24 UTF-16、无 CR/LF；不得把正文、URL、frame id、凭据送出页面。
4. 表格前缀是 best-effort：无效/空前缀丢弃后仍须套用；不得因空单元格让整单失败关闭。
5. 禁止 `allFrames`、禁止重放事务、禁止持久化正文/版式快照。
6. `uncertain` 写锁仍不可被版式套用绕过。

## 根因（已核对代码）

用户可见文案 `版式套用失败：payload-invalid` 来自 content script：`layoutApplyError = \`版式套用失败：${raw.error}\``，而 Background 在 `parseRequestMessage === null` 时返回该码。

含表公文套用会把已保存 docx 中 `inTable` 段的 `prefix` 原样放进 `tablePrefixes`。`paragraphText` 对空单元格得到 `""`；`parseTablePrefixes` 把 `item.length === 0`（以及 CR/LF、`length > 24`）当成整段 payload 非法，于是**整次套用被拒绝，MAIN 根本不会注入**。空表单元格在公文里很常见。MAIN `readPrefix` 本就会跳过空前缀，空串作为跳过键没有用处。

项目日志下一步正是「同一篇 5 千字含表公文验证套用后表格字体不再被改」——与此次失败吻合。

## 实现约束

1. Content script：`inTable` 前缀先过滤可用项再 `.slice(0, 200)` 后才放入消息；过滤后长度为 0 则不带 `tablePrefixes` 字段（与现有 omit 行为一致）。失败抓取仍走现有 try/catch，回退桥内探测。
2. Background：`tablePrefixes` 缺省或消毒后为空 → 当作无前缀并继续 `layoutApplier.apply`。跳过空串、CR/LF、超长 string；**不要**因此返回 `payload-invalid`。非 array、长度 >200、元素非 string、信封额外键：仍 `payload-invalid`。
3. `paragraphText`：生成 prefix 时去掉 `\r`/`\n`，再 trim + slice(0, 24)，与 `values.ts` 和 MAIN `readPrefix`（去 `\r`）对齐。
4. 不要改 `executeOneShotLayoutApply` 的写入逻辑。
5. 不要 commit / push / 操作 OA。

## 验收标准

- `{ type: 'docreview-layout-apply', tablePrefixes: ['表格单元格', ''] }` 会调用 applier，且只转发非空合法前缀。
- 全空前缀数组（或消毒后为空）仍 `ok` 套用，`apply(tabId, undefined)`（或等价无前缀）。
- 额外键、非 string 元素、非数组、>200 项：仍 `payload-invalid` 且不调用 applier。
- 无 `tablePrefixes` 的套用请求行为不变。
- 空表单元格 docx 解析得到 `prefix === ''`；含 CR/LF 的 w:t 得到无换行、≤24 的 prefix。
- 不新增权限/依赖/host/日志。

## 必须运行的测试

Worker 至少跑：

- `pnpm exec vitest run tests/review/background-handler.test.ts tests/layout/docx-paragraph-metrics.test.ts`
- 若新增 helper 测试文件，一并跑

主 Agent 在 Worker 结束后重跑 Host Gate：`pnpm lint`、`pnpm typecheck`、相关 vitest、必要时 `pnpm check`。

## 完成结论

- 代码已修：空/非法表格前缀丢弃后继续套用，不再整单 `payload-invalid`。
- Host Gate（2026-09-01 主 Agent）：eslint 0 / tsc 0 / Vitest **63 文件 823 项** / WXT build + verify-build 通过。
- 残余风险：用户须重载扩展后在同一篇 5 千字含表公文验证套用能进入 MAIN，且表格字体不再被改。
