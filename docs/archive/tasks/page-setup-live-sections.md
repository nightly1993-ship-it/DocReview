# 纸张与页边距检查修复（2026-10-03）

目标：解决格式检查把符合标准的“纸张与页边距”列为需人工确认的问题，并补上已保存公文的纸张/页边距读数。
依据：2026-10-03 只读探查（`docs/evidence/poc.md`）——当前部署公开 `Sections.Item(1).PageSetup` 与 `ActiveDocument.PageSetup` 的六项读取全部抛错；原生 `sections.getSection(0)` 读数为 A4 与标准页边距。2.1.47 合并展示时以最差状态合并公开 PageSetup 卡片与实时逐节结果；内容脚本调用 `mergeDocxParagraphMetrics` 时漏传已解析的 `sectPr` 页面读数。
范围：实时逐节结果附带一个节的毫米读数；侧栏展示改为实时逐节结果明确时据此判定，否则才用当前编辑器 PageSetup 完整读数；已保存 `sectPr` 接入报告，仅用于已保存来源展示和保存提示；对应测试、M7 第 8/9 节、证据、版本记录。
非目标：不改判定标准与 1 毫米容差、不改套用页面设置的流程、不新增读取通道/权限/依赖；不尝试修复公开 PageSetup 接口本身。
允许修改：`src/wps/one-shot-live-layout-read.ts`、`src/ui/layout-view.ts`、`src/layout/report.ts`、`entrypoints/wps-reader.content.tsx`、对应测试、`package.json`/`config/manifest.ts` 版本、`CHANGELOG.md`、`PROJECT.md`、M7、`docs/evidence/poc.md`、`docs/tasks/current.md`、`docs/project-log.md`、本卡。
安全不变量：只读；实时读数仍只输出固定格式的数值，界面严格解析，格式不符时不显示读数；诊断仍只含节数/不符/无法确认计数；已保存来源不决定实时结论。
验收标准：公开 PageSetup 读不到而逐节读数符合时显示为符合并给出毫米读数；多节时指出不符合的节；逐节无法确认且无完整编辑器读数时仍为需确认；已保存版本不符合而当前符合时出现保存提示；全部现有测试通过。
必须运行的测试：`tests/ui`、`tests/layout`、`tests/entrypoints`；lint、typecheck、全量测试与构建。
状态：本地完成（2.1.49 候选），真实 OA 待用户重载扩展后按 `docs/tasks/current.md` 第 7 项复查。
本地证据：lint、typecheck、113 文件 1781 项测试通过（新增实时读数 2 项并更新多节用例、展示 4 项、已保存读数接入 1 项）；`pnpm build` 26 文件 939.93 kB 且构建门禁通过；构建经 corepack 并关闭 pnpm 依赖重装检查。探查只输出类型与数值，未写入、未改选区或页面设置、未保存。
