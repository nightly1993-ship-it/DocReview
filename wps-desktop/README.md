# DocReview WPS 桌面版

本机安装的 WPS 中运行的 JS 加载项（功能区按钮 + 右侧任务窗格）。当前为工程骨架：侧栏只读取当前文档的段落数与字数，不调用模型、不写入文档。移植范围、阶段和待决事项见 [PLAN.md](PLAN.md)。

## 目录

| 路径 | 用途 |
|---|---|
| `index.html`、`src/addin/` | WPS 隐藏加载的入口页；`ribbon.xml` 的回调（打开/收起任务窗格） |
| `taskpane.html`、`src/taskpane/` | 任务窗格（React） |
| `src/host/` | WPS 对象模型的最小类型与读取适配；只在这里接触 `wps` 全局对象 |
| `public/ribbon.xml` | 功能区「DocReview」选项卡 |
| `vite.config.mjs` | 构建到 `.output/wps-desktop`，目标 Chromium 104（WPS Mac 内置 CEF） |
| `scripts/register.mjs` | 在本机 WPS `jsaddons/publish.xml` 登记/移除加载项 |

## 与网页扩展的边界

- 桌面版可以引用 `src/document/`、`src/review/core/` 等不含扩展 API 的共享模块；不得引用 `src/wps/`、`entrypoints/`、`wxt`，也不得直接或间接用到 `browser`/`chrome` 扩展 API。
- 网页扩展（`src/`、`entrypoints/`）不得引用 `wps-desktop/`。
- 以上由 `eslint.config.js` 的引用限制和 `tests/wps-desktop/boundary.test.ts`（追踪完整引用链）共同检查；`pnpm check` 同时构建两边。
- 两边产物分开：扩展在 `.output/chrome-mv3`，桌面版在 `.output/wps-desktop`。

## 本机运行（Mac）

```bash
pnpm desktop:build
pnpm desktop:serve
pnpm desktop:register install
```

`desktop:serve` 只监听 `127.0.0.1:3890`，需保持运行。登记后从菜单「WPS Office → 退出 WPS Office」完全退出再打开（Mac 上关窗口不会退出进程），功能区出现「DocReview」选项卡，点「打开侧栏」。改代码后重新 `desktop:build`，再关闭并重开侧栏即可；改 `ribbon.xml` 需重启 WPS。

撤销：`pnpm desktop:register uninstall`，再退出重开 WPS。

Claude 的 shell 里用 `pnpm_config_verify_deps_before_run=false corepack pnpm <脚本>` 代替 `pnpm <脚本>`（见根目录 `CLAUDE.md`）。

构建使用工作区现有的 Vite（由 vitest/wxt 带入），没有新增依赖；Vite 随它们升级时需重新确认桌面构建。
