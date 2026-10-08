# DocReview 当前续接快照

- 日期：2026-10-08。扩展候选 2.1.55（二次审查修复：已保存检查的编号对应与页面设置忽略修订历史、核稿复读与格式定位排队、隐藏段首空格部分删除计为未清理、读取前后核对编辑器文档身份、修改类请求必须带身份并区分换了文档、格式检查后不重复实时读取；2.1.54 代码审查修复：段首空格失败关闭、编辑器文档绑定、DOCX 链接与修订历史、统一标题序号、按请求记录诊断模型、注入等待上限；2.1.53 落款日期留空、修订空行与跨修订定位修复；2.1.52 落款空行，2.1.51 多行标题与落款识别），功能覆盖 M9，处于真实场景持续迭代；未全面验收、未对外发布。
- 代码与文档由 Git 管理，集成分支为 `main`；远程 `origin` 为 `https://github.com/nightly1993-ship-it/DocReview.git`。2.1.55 含二次审查修复与特殊连字符补修；本地分支、未提交改动及同步状态以 `git status` 和远端提交为准。
- 活动卡：`docs/tasks/current.md`（当前候选、待用户验收项、持续试用卡）；验收与问题记录入口：`docs/pilot/README.md`。
- 版本变化见 `CHANGELOG.md`。2026-09-09 至 2026-10-01 的逐版续接记录已归档到 `docs/archive/project-log-20261002.md`，更早的见 `docs/archive/project-log-20260904.md`。

## 下一步

用户在设置页重新填写 Key 后，按 `docs/tasks/current.md` 的待验收项在 test 公文页逐项验收；新失败先用合成样本复现，再定向修复。

## 仍然有效的工程约定

- 证据分级：区分桥内读数、保存后的文件证据和推断；给可扩展 JS 对象赋值后读回不能证明引擎生效；检查数据的新鲜度未确认前，不作为定界依据。
- 版式检查的已保存来源读 OA 已保存 docx：用户 OA 保存后需刷新公文页再检查（页面下载入口只在页面加载时生成，见 ADR-004）。版式写入约定以 `docs/contracts/M8-format-apply.md` 和 `docs/evidence/poc.md` 为准。
- 覆盖构建前，把当前 `.output/chrome-mv3` 备份到 `.output/backups/chrome-mv3-<旧版本>-before-<任务>-<日期>`；回退步骤见 `docs/pilot/installation.md` 与 `docs/pilot/fixed-id-migration.md`。
