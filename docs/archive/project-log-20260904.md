# DocReview 当前续接快照

- **日期**：2026-09-04
- **分支**：`main`
- **本地基线**：`be33e6a`
- **远端**：未 push
- **工作区**：M6–M9 与版式后续修改均未提交；暂存区不以本快照为准

## 版式套用（续接重点）

- 9 月 4 日为超时/跳段做过一轮大改（live-first 装箱、200ms thenable 超时、`Content.Font` 全文写、6 秒/15 秒截止、Count 外盲走）。真机表现为跳段、applied=0、侧栏转圈、N 越套越少。
- 用户确认 **9 月 3 日备份可逐段套用**。已从 `/Users/relaxing/DocReview-backups/DocReview`（目录时间 2026-09-03 08:54）整体恢复套用/检查注入与 M8 合同。
- 该备份的关键约定：`maybeAwait` 对 thenable **直接 await**（本 OA 桥会 settle）；字距写在逐段 `Range.Font.Spacing=0` / `Scaling=100`，不写 `Document.Content.Font`。
- 在 9 月 3 日基线上只加了两处小改，不要再替换等待逻辑：
  1. 去掉 120 段产品上限，改为引擎 10000；`Paragraphs.Count` 少报时继续 `Item(i)`，连续两次取不到或 Count 之后重复同一段则停。真机曾到约第 7 页停在 38 段；改后用户得到 **已尝试套用 170 段**，页边 4/4，字体/对齐/行距/缩进 170/170，表格 0/2（跳过表内段，适配仍不生效）。
  2. 首行缩进不再先写 0 再写 2、也不在 live/snapshot 两层各写一遍（真机可见顶格↔缩进弹跳）。待用户重新加载扩展后目视确认弹跳消失。
- **禁止再做**：`Content.Font` 全文写字距、拒绝 await live thenable、6 秒套用保险丝、用总时限截断 Count 内循环。这些都会破坏逐段套用。
- 检查仍读已保存 docx；套用后须用户手动保存再检查。代理不得保存/提交/流转。

## 产品状态（其余）

- M0–M6 完成；用户已确认 ChatGPT、SuperGrok、Agent Plan、DeepSeek 可连接。
- M7R（2026-08-29）、M8R/M9（2026-09-01）真 OA 验收过；表格 `AutoFitBehavior` 仍 0/3 不生效。
- 权限仍为 `storage`、`scripting`、`webNavigation`、`identity`；host 列表未因本轮改变。

## 备份

- 可运行套用对照：`/Users/relaxing/DocReview-backups/DocReview`
- 第二阶段 A：`DocReview-pre-phase2-2026-09-03-0850.tar.gz`
- 第二阶段 B：`DocReview-pre-phase2b-2026-09-03-0908.tar.gz`

## 门禁（本轮套用回退 + 两处小改后）

- `pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts`：41/41
- lint、typecheck、`pnpm build` / verify-build 通过

## 下一步

1. 用户重新加载扩展并刷新 OA，确认缩进弹跳已消失，第 7 页之后仍能套上。
2. 用户手动保存后点「检查版式」复核；表格内字体应保持原样。
3. 时间优化、目录超链接、制度「第 x 条」黑体等，只在 9 月 3 日等待逻辑上小步改，并用长文真稿验收。
4. 除非用户明确要求，不 commit、push、运行探针写测试或操作 OA 保存/提交。

## 续接入口

当前范围读 `PROJECT.md` 与 `docs/tasks/current.md`；版式读 ADR-004、`docs/contracts/M8-format-apply.md`、`docs/evidence/poc.md`。不要从 9 月 4 日会话里的失败补丁重新铺开。
