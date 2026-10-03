# 核实提醒卡显示修正（2026-10-03）

目标：让 AI 只提核实疑点、没有给出修改文字的建议在侧栏一眼可懂，不再出现“说明与修改建议对不上”的观感和误导性的拒绝提示。
依据：用户截图（2.1.49）。只读查看侧栏 DOM，只输出长度与布尔值：31 张卡、已接受 28 张；冲突提示卡为单条卡，原文与建议各 67 字且完全相同、无增删标记。原文不变的建议按设计是手动核对项，但卡片仍并排显示两段相同文字；前一条已接受修改跨过其引用边界时，`refreshAfterVerifiedWrite` 对这种没有修改意图的卡也套用了“同一修改范围，已停止自动接受”。
范围：`ReviewComparison` 对相同原文/建议只显示一次原文并附说明；`refreshAfterVerifiedWrite` 对提醒卡跟随引用内的已确认修改、跨出时不标冲突；侧栏手动提示去掉末尾来源代码（数据不变）；对应测试、M4 §1、PROJECT、版本记录。
非目标：不改模型提示与核稿规则、不改接受/写入门禁、不改可接受集合与批次规则、不改诊断字段。
允许修改：`src/ui/ReviewComparison.tsx`、`src/ui/sidebar.css`、`src/ui/Sidebar.tsx`、`src/review/core/refresh-context.ts`、`src/review/core/review-ui.ts`、对应测试、`package.json`/`config/manifest.ts` 版本、`CHANGELOG.md`、`PROJECT.md`、M4、`docs/tasks/current.md`、`docs/project-log.md`、本卡。
安全不变量：提醒卡仍不可接受、仍可只读定位；上下文同步仍只跟随本插件已全文复核的事务，提醒卡的引用只在新引用唯一且位置不变时更新；来源代码仍保留在 manualReason 数据与测试中。
验收标准：相同原文/建议的卡只显示一次原文且“没有给出修改后的文字”只出现一次；提醒卡被前一条修改跨过引用时不显示“同一修改范围”，找不到原文时给出定位说明；引用内的修改照常同步；手动提示不显示末尾代码；全部现有测试通过。
必须运行的测试：`tests/ui`、`tests/review`；lint、typecheck、全量测试与构建。
状态：本地完成（2.1.50 候选），真实 OA 待用户重载扩展、重新核稿后按 `docs/tasks/current.md` 第 8 项查看。
本地证据：lint、typecheck、113 文件 1786 项测试通过（新增提醒卡渲染、末尾代码、提醒卡跨界与引用内同步、代码剥离共 5 项）；`pnpm build` 26 文件 941.03 kB 且构建门禁通过。侧栏查看只输出计数与布尔值，未读取或记录正文。
