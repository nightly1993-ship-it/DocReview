# DocReview WPS 桌面版

本机安装的 WPS 中运行的 JS 加载项（功能区按钮 + 右侧任务窗格）。当前版本 `0.12.6`（D0–D3 已实现，已同步至网页版 `2.1.69`）：「AI 核稿」页填写 DeepSeek Key（右键粘贴，按厂商保存在本机侧栏 `localStorage`）后核稿，按正文位置显示建议卡，支持单条接受、一键接受（逐条写前复核、写后复读，结构性拒写自动跳过，异常即停锁定）、定位与忽略；「格式规范」页按 GB/T 9704 检查当前文档（含编号字体与字体颜色），并可「一键规范」（调整格式白名单、字体颜色黑字、编号字体、空行、空格与全角/半角标点数字，确认后执行并自动复查）。

- 移植范围、阶段和待决事项：[PLAN.md](PLAN.md)
- 网页版改动如何带到桌面版、调试与排障：[SYNC.md](SYNC.md)

## 目录

| 路径 | 用途 |
|---|---|
| `index.html`、`src/addin/` | WPS 隐藏加载的入口页；`ribbon.xml` 的回调（打开/收起任务窗格） |
| `taskpane.html`、`src/taskpane/` | 任务窗格（React） |
| `src/host/` | WPS 对象模型的最小类型、读取与受保护的单处写入；只在这里接触 `wps` 全局对象 |
| `src/model/` | DeepSeek 设置与调用（复用网页版模型调用器与传输），Key 按厂商保存在本机侧栏 `localStorage` |
| `src/review/` | 核稿流程控制器：读取→请求→复读→建议卡→接受门禁 |
| `src/layout/` | 版式检查：对象模型读取与单位换算（`layout-reader.ts`）、移植自网页版的规则（`live-rules.ts`）；格式与空行/空格/全半角套用（`layout-apply.ts`、`text-plan.ts`） |
| `src/debug/` | 白名单诊断事件、复制诊断信息、`window.DocReviewDesktopDebug` |
| `src/build-info.ts` | 构建时注入的版本与同步基线 |
| `src/update/` | 侧栏检测新发布并提示「立即更新」 |
| `ribbon.xml` | 功能区模板；构建时按模式生成「公文助手」或「公文助手 调试」 |
| `version.json` | 桌面版自己的版本号（与网页扩展版本分开） |
| `sync-map.json`、`sync-baseline.json` | 网页版宿主文件与桌面版实现的对应关系；上次同步的基线 |
| `vite.config.mjs` | 三种构建模式：检查 / 发布 / 调试 |
| `scripts/` | 发布与回退、调试服务、加载项登记、环境自检 |

## 命令

| 命令 | 作用 |
|---|---|
| `pnpm desktop:build` | 编译检查，输出 `.output/wps-desktop-check`（`pnpm check` 会运行；不影响 WPS 在用的版本） |
| `pnpm desktop:release` | 构建外壳与侧栏（`.output/wps-desktop/shell`、`app`）并离线安装进 WPS（`jsaddons/DocReviewDesktop_1` 与 `DocReviewDesktop-app`），先备份上一版；同步未完成时拒绝 |
| `pnpm desktop:rollback` | 恢复上一次发布并安装进 WPS |
| `pnpm desktop:dev` | 调试版：监听构建 + `127.0.0.1:3891` |
| `pnpm desktop:register install｜uninstall [--dev]` | 安装登记/移除发布版（离线），或登记/移除调试版（在线，3891） |
| `pnpm desktop:doctor` | 环境自检并给出修复命令 |
| `pnpm desktop:sync-report` / `desktop:sync-mark` | 同步报告 / 登记同步基线 |

首次在本机使用：

```bash
pnpm desktop:release
```

发布版离线安装（WPS 从本地文件加载），不需要后台服务；只有调试版 `desktop:dev` 需要本机服务。

然后从菜单「WPS Office → 退出 WPS Office」完全退出再打开（Mac 上关窗口不会退出进程）。首次加载 WPS 会问「是否信任」，点「确定」即可；之后的更新不再询问（只有功能区本身改了才会再问一次，见 `SYNC.md`）。功能区出现「公文助手」选项卡，点「打开助手」。

若当前 shell 未直接安装 `pnpm`，可用 `pnpm_config_verify_deps_before_run=false corepack pnpm <脚本>` 代替 `pnpm <脚本>`。

## 与网页扩展的边界

- 桌面版可以引用 `src/document/`、`src/review/core/` 等不含扩展 API 的共享模块；不得引用 `src/wps/`、`entrypoints/`、`wxt`，也不得直接或间接用到 `browser`/`chrome` 扩展 API。
- 网页扩展（`src/`、`entrypoints/`）不得引用 `wps-desktop/`。
- 以上由 `eslint.config.js` 的引用限制和 `tests/wps-desktop/boundary.test.ts`（追踪完整引用链）共同检查。
- 产物分开：扩展 `.output/chrome-mv3`；桌面版检查 `.output/wps-desktop-check`、发布 `.output/wps-desktop`、调试 `.output/wps-desktop-dev`，备份在 `.output/backups/wps-desktop-*`。

构建使用工作区现有的 Vite（由 vitest/wxt 带入），没有新增依赖；Vite 随它们升级时需重新确认桌面构建。
