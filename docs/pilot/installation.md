# 安装、更新与回退

## 当前候选

当前候选版本见 `PROJECT.md` 的“扩展候选版本”与 `CHANGELOG.md` 首条，不是全面验收的稳定版。源码构建输出位于 `.output/chrome-mv3`；覆盖构建前的旧产物备份在 `.output/backups/chrome-mv3-<旧版本>-before-<任务>-<日期>`。构建产物不包含 API Key、真实公文或用户配置。

本项目规划文档的“2.5”是规划基线编号，不是扩展包版本。2.1.1 是首次为当前累计功能分配的可识别试用包号；此前构建版本是 0.0.0。

## 更新已加载扩展

1. 由用户在 `chrome://extensions` 找到 DocReview，确认加载目录是 `.output/chrome-mv3`，点击“重新加载”。不要卸载或清理扩展存储。
2. 先保存公文里需要保留的改动，再刷新整个公文页，确认侧栏显示的运行版本与当前候选一致，避免旧页继续运行旧脚本。
3. 按 `docs/pilot/acceptance.md`（及活动任务卡或最近归档任务卡）的待验收项在测试公文/副本中验收。AI 对话只讨论；套用后自动按当前编辑器复查，是否保存由用户决定。

扩展 ID 自 2.1.46 起固定为 `eggpallcomdofimbkpkcfghieabkeold`，与安装目录无关（见 `fixed-id-migration.md`）。

首次安装：Chrome 扩展管理页开启开发者模式，选择“加载已解压的扩展程序”，指向直接含 manifest.json 的目录（通常为 `.output/chrome-mv3`）。换目录加载仍是同一扩展；每个 Chrome 资料夹各自保存设置与 Key，首次需在设置页配置模型、填写 Key 并允许对应网站。

## 回退

备份只证明当时的构建内容可恢复，不代表该版本全部问题已修复。

关闭测试公文页。将当前 `.output/chrome-mv3` 移走备份，把要回退的 `.output/backups/` 目录完整复制到同一路径；不要混合新旧脚本。用户在扩展管理页点击重新加载，刷新公文页。2.1.46 之前的备份不带固定公钥，加载后扩展 ID 会变、需重新配置，见 `fixed-id-migration.md`。不要调用 WPS Undo 来“回退插件版本”，也不要删除 Chrome 账号配置。

回退扩展不会撤销已写入公文的改动；公文恢复由用户按 OA/WPS 原有方式处理。

## 后续候选发布流程

1. 更新 package.json 的数字版本以及 config/manifest.ts 的 version_name，记录本轮变更。
2. 覆盖构建前，把当前 `.output/chrome-mv3` 复制到 `.output/backups/chrome-mv3-<旧版本>-before-<任务>-<日期>`。
3. 运行 `pnpm check`；只把实际通过的结果记入 `CHANGELOG.md` 与对应任务卡（`docs/tasks/current.md` 或任务归档）。构建校验会检查 MV3 权限、脚本和打包内容。
4. 通过人工矩阵后再决定是否标记稳定或扩大试用；提交、推送按用户要求进行，不自动发布或更新别人的扩展。
