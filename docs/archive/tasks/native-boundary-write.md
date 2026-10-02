# 跨段修改使用原生模型安全门禁（2026-10-02）

目标：让已核对 WPS 构建上的跨段修改（误断段合并、拆段、删除空段）在保持 M4 安全要求的前提下自动接受；其余无法安全自动处理的情形给出具体原因。
依据：2026-10-02 只读探针（test 文档，已核对构建）——公开 Range 缺少 Style/ListFormat/Tables/Fields/Revisions/Bookmarks/Hyperlinks/InlineShapes，Font.Name/Size 与 ParagraphFormat 各属性均不可读，导致 §4.1 门禁在该部署永远拒绝；文档处于修订模式（TrackRevisions=true）且有隐藏删除修订，修订路径也一律拒绝换段。原生模型可读段落格式（含 basestyle）、编号/表格标记与字符格式，`isRevisionHiddenMode()` 为 true（最终状态视图）。
范围：`src/wps/one-shot-write.ts` 跨段门禁与写后复核；写入结果增加有限 `reason`；Background/侧栏/诊断透传与文案；对应测试；M4 §4.1、PROJECT、evidence 与版本记录。
非目标：不新增写入原语（仍只做一次 Range.Text 赋值）、不调用格式/编号/修订接口、不接受或拒绝修订、不改单段写入和恢复协议；跨单元格、自动编号标签、夹有隐藏删除修订的修改仍手动处理；未核对构建保持原公开接口门禁。
允许修改：上述代码与测试、`src/review/messages.ts`、`entrypoints/background.ts`（如需透传）、`entrypoints/wps-reader.content.tsx`、`src/review/core/review-ui.ts`、`src/ui/diagnostics.ts`、文档与版本文件、本卡。
安全不变量：只在四个已核对构建读取原生模型；涉及段落不在表格、无编号（list_id=-1 且 hasAutoNum=false）、段落格式（含样式）一致、合并处字符格式一致、文档无图形/内嵌对象/域、范围内无内容控件与除段落标记外的控制字符；修订模式仅在最终状态视图下允许；编辑区间不得覆盖隐藏修订；仍限 4 段、2048 字。写后用新快照复核可见文字、其余正文不变、涉及段落格式与写前一致，失败按 verify-failed 锁定，不重放、不补写格式。
验收标准：已核对构建上合并/拆段/删空段在修订与非修订文档均可自动写入并通过复核；任一门禁条件不满足时拒写并给出具体原因；未核对构建行为不变；全部现有测试通过。
必须运行的测试：`tests/wps`、`tests/entrypoints/reveal-accept.test.ts`、`tests/review`、`tests/ui/diagnostics.test.ts`；`pnpm check` 与构建。
状态：本地完成（2.1.48 候选），真实 OA 写入待用户重载扩展后按 `docs/tasks/current.md` 第 6 项在测试副本验收。
本地证据：lint、typecheck、113 文件 1774 项测试通过，`pnpm build` 写出 26 文件 938.84 kB 且构建门禁通过（`pnpm check` 的嵌套 `pnpm` 在 Claude shell 不可用，四步经 corepack/本地二进制逐项运行）。新增 `tests/wps/native-boundary-write.test.ts` 26 项：合并、拆段、删空段及恢复，修订模式保留隐藏历史，隐藏文字旁合并，修订交叠拒写，独立序列化注入，各拒写原因，未核对构建回退公开门禁，原生与 Range 读数不一致，超时后不迟写，写后格式变化/多余文字/新增编号按 verify-failed 锁定；另有消息层原因校验与侧栏原因展示用例。`entrypoints/background.ts` 无需改动（经 `parseOneShotWriteOutcome` 透传）。依据为 2026-10-02 只读探查，未执行真实写入或保存。
