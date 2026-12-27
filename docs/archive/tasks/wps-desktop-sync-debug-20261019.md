# WPS 桌面版：更新与调试接口（2026-10-19）

与 `current.md`（网页扩展 2.1.63 待验收）并行的独立任务卡。上一张骨架卡见 `docs/archive/tasks/wps-desktop-skeleton-20261019.md`。

- **目标**：网页扩展为主线持续迭代，积累后再同步到桌面版；同步、发布、回退、调试和排障都有固定命令与文档，过程不打断网页版开发。
- **范围**：`wps-desktop/`（版本号、同步映射与基线、三种构建模式、发布/回退/调试/自检脚本、诊断与调试接口、SYNC.md）；`scripts/desktop-sync.mjs`；`scripts/desktop-boundary-gate.mjs` 导出引用链；`tests/wps-desktop/`；`package.json` 的 `desktop:*` 脚本；`eslint.config.js`；`AGENTS.md` 路由与共享层约定；`PROJECT.md`、`docs/tasks/README.md`、`docs/project-log.md` 的必要说明。
- **非目标**：AI 核稿、写入、版式等功能移植；Windows 版；企业分发；不改 `src/`、`entrypoints/` 行为；不新增依赖。
- **安全不变量**：诊断与调试接口只含版本、枚举和数值，不含正文、文件名、路径或 Key，只在内存；同步基线只存文件内容指纹；`pnpm check` 不改动本机 WPS 在用的发布版；发布前备份，可一键回退。
- **验收标准**：`desktop:sync-report` 按“需移植/自动生效/未实现/未使用”分类；`desktop:release` 在同步未完成时拒绝、完成后发布并备份；`desktop:rollback` 可恢复；`desktop:doctor` 能指出未登记/未服务/未同步等问题；侧栏显示桌面版版本与同步来源，「一键复制诊断信息」可用；调试版与发布版可同时登记互不干扰。
- **必须运行的测试**：lint、typecheck、全量 vitest、`build`（扩展产物与改动前一致）、`desktop:build`、`desktop:release`/`doctor` 实跑；本机 WPS 合成文档上验证侧栏版本与诊断复制。

## 结果

- 同步：`desktop:sync-report` 按内容指纹对比基线（与是否提交无关），分为需移植 / 自动生效 / 未实现 / 未使用，并提示 sync-map 映射失效；`desktop:sync-mark` 已登记首个基线（网页版 2.1.63 / 桌面版 0.1.0，109 个文件）。
- 发布：`pnpm check` 只编译到 `.output/wps-desktop-check`；`desktop:release` 在无基线时实测拒绝（需移植 3、自动生效 4），登记后发布成功并在第二次发布时备份到 `.output/backups/wps-desktop-0.1.0-*`；`desktop:rollback` 实测恢复。
- 更新到达：WPS 隐藏再显示侧栏不重载页面，因此侧栏在打开/获得焦点时（≤每 10 秒）比对服务上的 `build-info.json`，发现新发布显示「点击更新」。内置浏览器实测：重新发布后出现提示，点击后加载新构建、提示消失。`ribbon.xml`、`src/addin/` 改动仍需重启 WPS。
- 调试：`desktop:doctor` 实跑全部通过（调试版未登记为提示项）；`desktop:dev` 实测 3891、选项卡「DocReview 调试」、带 sourcemap、可干净停止；侧栏版本行、「一键复制诊断信息」与 `window.DocReviewDesktopDebug` 实测可用，诊断只含版本、枚举与数值。
- 检查：lint、typecheck、127 文件 1953 项测试通过；扩展构建与改动前备份逐字节一致；`desktop:build` 通过。
- WPS 内（用户重启后，合成文档）：新版侧栏正常显示 `WPS 12.1.28496.28496` 与“桌面版 0.1.0，同步自网页版 2.1.63”，读取 4 段 57 字。未验证：调试版与发布版在 WPS 中同时登记。
