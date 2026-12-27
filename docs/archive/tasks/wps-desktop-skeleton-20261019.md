# WPS 桌面版工程骨架（2026-10-19）

与 `current.md`（2.1.63 待验收）并行的独立任务卡；不改动网页扩展的范围、版本或产物。

- **目标**：在仓库内建立 `wps-desktop/`，作为本机 WPS JS 加载项的初始工程：能构建、能登记到本机 WPS、侧栏空壳能读取当前文档，并用自动检查锁住与网页扩展的隔离边界。
- **范围**：`wps-desktop/`（入口、宿主适配、侧栏空壳、构建配置、登记脚本、移植计划）；`tests/wps-desktop/`；`eslint.config.js` 的边界规则；`package.json` 的 `desktop:*` 脚本与 `check` 门禁；`docs/architecture/overview.md`、`PROJECT.md`、`docs/tasks/README.md` 的必要说明。
- **非目标**：AI 核稿、模型调用、Key 存储、文本写入、版式检查/套用、Windows 版验证、OA 到本机 WPS 的链路、分发打包；不改 `src/`、`entrypoints/` 的任何行为；不新增依赖。
- **允许修改**：上述范围内文件。共享模块只读引用，不为桌面版改动。
- **安全不变量**：沿用 `PROJECT.md` §4。骨架只读文档、不写入、不联网（加载项本身只从 `127.0.0.1` 加载）；正文只在侧栏内存中，不进日志、不持久化；桌面版不得引用 `src/wps/`、`entrypoints/`、`wxt` 或任何（含间接）使用 `browser`/`chrome` 扩展 API 的模块；扩展代码不得引用 `wps-desktop/`。
- **验收标准**：`desktop:build` 产出 `.output/wps-desktop`（目标 Chromium 104，即 WPS Mac 内置 CEF 版本）；登记后重启 WPS 出现功能区选项卡，侧栏能显示宿主版本并读出当前文档的段落数与字数；边界测试与 ESLint 规则能拦截违规引用；扩展构建产物不含桌面版代码。
- **必须运行的测试**：lint、typecheck、`tests/wps-desktop/`、全量 vitest、`build`（确认扩展不受影响）、`desktop:build`；本机 WPS 合成文档上手动加载一次。

## 结果

- 已建：`wps-desktop/`（入口页与 ribbon 回调、React 任务窗格、`src/host` 同步对象模型适配、Vite 配置、登记脚本、README、PLAN）；`scripts/desktop-boundary-gate.mjs`；`tests/wps-desktop/` 3 文件 13 项；`package.json` 新增 `desktop:build|serve|register`，`check` 追加 `desktop:build`；ESLint 双向引用限制。
- 检查：lint、typecheck、124 文件 1937 项测试通过；`build` 通过且 `.output/chrome-mv3` 与改动前备份逐字节一致（扩展不受影响）；`desktop:build` 产出 `.output/wps-desktop`（taskpane 193.65 kB）；ESLint 规则用违规样例确认能拦截两个方向。
- 本机（WPS Mac 12.1.28496，合成文档）：`DocReviewDesktop` 与 PoC 并存登记；重启后功能区出现「DocReview」选项卡，侧栏（React，Vite 构建）显示 `WPS 12.1.28496.28496`，「读取当前文档」显示“已读取：4 段，57 字”（与 PoC 读到的 61 字含 4 个段落标记一致）。验收标准全部满足。
- 回退：`.output/backups/chrome-mv3-2.1.63-before-wps-desktop-skeleton-20261019`；撤销登记 `pnpm desktop:register uninstall`。
