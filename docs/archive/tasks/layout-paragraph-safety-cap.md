# 9月3日套用去掉120段上限并走完Count之后的段

目标：
9月3日基线能逐段套用，但真机到第7页停（本次 38 段）。合同写死最多 120 段；同时 WPS Count 可能少报。在不改 maybeAwait 的前提下，把上限改为 10000，Count 之后继续 Item(i) 直到连续两次取不到。

范围：
- `src/wps/one-shot-layout-apply.ts`
- `tests/layout/one-shot-layout-apply.test.ts`
- `docs/contracts/M8-format-apply.md`
- `docs/tasks/current.md`

非目标：不改等待逻辑、不恢复 6 秒保险丝、不写 Content.Font。

安全不变量：不保存提交；表格前缀跳过保持 9 月 3 日行为。

验收标准：
- Count=1 但 Item(2)(3) 仍有段落时 applied=3；
- Count=121 时 applied=121；
- 现有套用测试通过。

必须运行的测试：
- `pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm build`

当前状态（2026-09-04）：
- 9月3日基线保留 maybeAwait；去掉 120 段上限，Count 之后继续 Item；真机已套用 170 段、页边 4/4；
- 缩进改为只写最终值一次，避免顶格↔2字弹跳；测试 41/41，lint/typecheck/build 通过；
- 工程快照已写入 `docs/project-log.md`。待用户重新加载后确认弹跳消失。

归档：2026-09-04。后续审查修复见新的 `docs/tasks/current.md`。
