# DocReview 当前续接快照

- 2026-10-19：新建 `wps-desktop/` 桌面版工程骨架（D0）：Vite 构建到 `.output/wps-desktop`（Chromium 104）、本机 3890 在线加载项、侧栏读取当前文档段落数/字数（复用 `src/document`），ESLint + 引用链测试锁住与扩展的边界；扩展构建产物与改动前逐字节一致。任务卡 `docs/tasks/wps-desktop-skeleton.md`，计划 `wps-desktop/PLAN.md`。
- 2026-10-19：WPS 桌面版移植评估与最小 PoC（`experiments/wps-desktop-addin/`，与正式扩展隔离）。Mac WPS 12.1.28496 在线模式 JS 加载项：功能区按钮、右侧任务窗格、同步 API 读正文与 11 项格式/修订/编号属性、唯一定位写入并复读、侧栏跨域 fetch DeepSeek（无 Key 401）均跑通，仅用合成文档。带 Key 回复、修订/编号/表格真实公文、Windows 版、OA 到本机 WPS 的链路未验证。详见该目录 README。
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
