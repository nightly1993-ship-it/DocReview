# Task Card：代码审查问题修复与轻量化

目标：
- 修复本轮只读审查发现的版式误判、Provider 持久化校验不一致、跨文档异步串线和写入并发问题。
- 让 M7R 正式运行路径只保留最小 PageSetup 读取，移除正式 Background 对历史格式探针的调用。
- 补齐发布脚本与 Background 响应边界，并删除确认无效的 UI 状态。

范围：
- saved-docx 缺少必需证据时不得报告整体 `match`。
- `validateProviderDraft`、`parseStoredProfile` 与 `ProviderStore.upsert` 使用一致的不变量，非法 Profile 不得落盘并拖垮整个目录。
- 版式检查、版式套用和聊天的迟到结果必须受 document/session generation 保护。
- 文本写入与版式套用在页面内串行，UI 同步禁用冲突操作。
- Background 的版式读取只注入自包含的 PageSetup one-shot；历史 WebOffice/文档字节探针不得进入正式运行路径。
- `pnpm zip` 必须执行正式构建验证；写入响应必须 strict parse。
- 清理确认不可达、从未生效的 `batchConsumed` 状态；其他结构整理仅限完成上述目标所需。

非目标：
- 不增加 Provider、网络目的地、权限或生产依赖。
- 不改变 OA 保存、提交、流转行为。
- 不扩大版式套用字段，不实现红头、版记、页码、长文分段或多 Provider 回退。
- 不运行 probe-extension 的写入测试，不修改真实 OA 数据。
- 不做与本次发现无关的目录迁移或大规模重构。

允许修改：
- `entrypoints/background.ts`
- `entrypoints/wps-reader.content.tsx`
- `src/layout/report.ts`
- `src/review/messages.ts`
- `src/review/background-handler.ts`
- `src/review/provider-profile.ts`
- `src/review/provider-store.ts`
- `src/review/review-ui.ts`
- `src/ui/Sidebar.tsx`
- `src/wps/one-shot-layout-read.ts`
- `package.json`
- 与上述模块直接对应的测试
- 仅在实现变化要求时同步 `docs/contracts/M6-model-registry.md`、`docs/contracts/M7-format-readonly.md`、`docs/contracts/M8-format-apply.md`

安全不变量：
- 写入仍只来自可信用户操作，定向唯一 WPS frame；不得使用 `allFrames` 写入。
- 文本写前/写后复核和 `uncertain` 锁不得弱化；版式套用不自动保存。
- 正文、对话、模型原始响应和版式快照不得持久化或进入日志。
- Key/token 只存 `storage.local`，Device pending 只存 `storage.session`；不得使用 `storage.sync`。
- Provider 失败不得静默换家；网络 POST 继续 exact-origin permission + `redirect:error`。
- 版式不调用模型；文本与版式写事务必须串行。

验收标准：
- saved-docx 任一声称被检查的必要字段缺失时不显示整体“符合”；缺失证据明确为 `unchecked`。
- 保存前通过的 Provider Profile 必须能被严格读取；Store 拒绝绕过 UI 的非法 upsert，既有合法档案不受影响。
- 重新读取、文档失效或关闭后，旧版式/聊天结果不能污染新 session；冲突写操作无法并发启动。
- 正式 Background 不再引用或执行 WebOffice/旧文档字节格式探针，PageSetup one-shot 保持自包含、只读和定向。
- `pnpm zip` 不绕过 `verify-build`；写入成功/失败 outcome 拒绝额外键、错误类型和越界正文。
- 正式依赖、权限和 host 集合不变；构建体积不高于修复前 678351 bytes，并记录新的 Background 大小。

必须运行的测试：
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
- `pnpm check`
- `git diff --check`

## 完成记录（2026-09-01）

- 修复 saved-docx 缺证据时误报 `match`，明确降级为 `unchecked`；明确观测到的不匹配仍为 `mismatch`。
- 对齐 Provider 草稿与持久化不变量，并在 `ProviderStore.upsert` 的任何存储/凭据变更前严格拒绝非法 Profile。
- 为版式、聊天和正文写入跨异步边界增加 document generation + Session 对象守卫；文本 Accept 与版式 Apply 共用 mutation guard。
- 正式 Background 版式读取仅保留六个 PageSetup 数值；旧 WebOffice/文档字节探针不再被正式入口引用或打包。
- 注入写入结果及 Background 写入 envelope 改为 exact-key、限长、有限错误码解析。
- `pnpm zip` 已接入并实跑 `verify-build`；删除无效 `batchConsumed` 状态。
- 主会话验收：`pnpm lint`、`pnpm typecheck`、`pnpm test`（62 文件、804 项）、`pnpm build`、`pnpm check`、`pnpm zip`、`git diff --check` 全部通过。
- 正式构建 649224 bytes，较修复前 678351 bytes 减少 29127 bytes（4.29%）；Background 106033 bytes，较修复前 137722 bytes 减少 31689 bytes（23.01%）。
- 权限、host、生产依赖和网络目的地未变化；未运行 OA 写入或保存/提交。

残余风险：
- saved docx 解析尚未解析样式继承，缺失属性继续失败关闭为 `unchecked`。
- 本轮未做真实 OA 操作；现有 M8 真实环境结论仍以既有 PoC/Contract 为准。
