# 网页版 → 桌面版同步流程

日常只开发网页扩展；积累到一定程度后，按本流程把改动带到 WPS 桌面版。桌面版本机正在用的版本只在“发布”这一步才会变化，平时网页版怎么改都不会影响它。

## 平时开发网页版时（零额外负担，只需守两条）

1. **新逻辑放在共享层**：与 WPS 宿主无关的判断、规则、解析、模型调用组装，优先写在 `src/review/core/`、`src/layout/`、`src/document/` 等不调用 `browser`/`chrome` 的模块里；`src/wps/`、`entrypoints/` 只做宿主读写和接线。这样桌面版以后能直接复用，不用移植。
2. **`pnpm check` 报桌面版边界错误时**：说明桌面版引用到的某个共享模块开始用扩展 API 了。把那段扩展调用移到 `src/wps/`、`entrypoints/` 或通过参数注入，不要在共享模块里直接调用。`pnpm check` 里的 `desktop:build` 只是编译检查（输出到 `.output/wps-desktop-check`），不改动本机 WPS 在用的版本。

## 同步到桌面版（积累后做一次）

```bash
pnpm desktop:sync-report      # 1. 看网页版自上次同步以来哪些变化影响桌面版
# 2. 按报告移植（见下）
pnpm check                    # 3. 全量检查（含桌面版编译与边界）
# 4. 修改 wps-desktop/version.json 的版本号
pnpm desktop:sync-mark        # 5. 登记新的同步基线（记录网页版版本与文件指纹）
pnpm desktop:release          # 6. 发布并离线安装进本机 WPS（自动备份上一版）
pnpm desktop:doctor           # 7. 自检，然后在 WPS 侧栏点「立即更新」验证
```

报告把基线之后的变化分为四类：

| 分类 | 含义 | 要做什么 |
|---|---|---|
| 需要手动移植 | `sync-map.json` 里桌面版已实现（`ported`）的能力，其网页版宿主文件变了 | 读网页版差异，在对应的桌面版文件（报告箭头所指）里实现同样的修复/行为，补测试 |
| 自动进入桌面版 | 桌面版引用链到达的共享模块变了 | 不用改代码；跑测试，并在 WPS 合成文档上回归相关功能 |
| 桌面版尚未实现的能力 | `sync-map.json` 里 `planned` 能力的文件变了 | 仅供参考；做到对应阶段时再移植 |
| 桌面版未使用 | 其他文件 | 无需处理；若想让桌面版也有这项能力，先把逻辑拆到共享层，或在 `sync-map.json` 登记新能力 |

基线按文件内容指纹记录，与 Git 是否提交无关；`desktop:sync-report --json` 输出机器可读结果。报告末尾的“映射失效”表示网页版改名或删除了 `sync-map.json` 里登记的文件，需要更新映射。

`desktop:release` 在基线之后仍有“需移植/自动生效”的变化时会拒绝发布，提醒先完成同步并 `desktop:sync-mark`；确需临时发布用 `pnpm desktop:release --allow-unsynced`。

## 移植桌面版新能力时

1. 在 `sync-map.json` 把该能力从 `planned` 改为 `ported`，`desktop` 填写桌面版实现文件；
2. 网页版宿主逻辑里与宿主无关的部分先拆到共享模块（两边共用），桌面版只写 `wps-desktop/src/host/` 里的对象模型读写；
3. 安全不变量按 `PLAN.md` 的“安全不变量映射”执行。

## 调试与排障

| 需要 | 做法 |
|---|---|
| 看环境是否正常 | `pnpm desktop:doctor`：检查 WPS、加载项登记、发布产物与 WPS 里装的版本、调试服务和同步状态，并给出修复命令 |
| 边改边试 | `pnpm desktop:dev`（首次先 `pnpm desktop:register install --dev` 并重启 WPS）：调试版不压缩、带 sourcemap，在 3891 端口，功能区为「公文助手 调试」，与发布版互不影响；改代码后在调试侧栏点「立即更新」 |
| 用户反馈问题 | 开发者选项（连点侧栏底部版本号 5 次打开；调试版默认显示）里的「复制诊断信息」：版本、同步基线、WPS 构建号、Chromium 版本和最近 50 条操作事件（只有数值和枚举，不含正文、文件名、路径或 Key） |
| 断点调试 | 功能区「打开JS调试器」（只有调试版登记 `desktop:register install --dev` 带 `debug` 属性时出现；发布版登记不显示），在任务窗格页执行 `DocReviewDesktopDebug.diagnostics()`、`.events()`、`.buildInfo()` |
| 模拟测试（不需要 Key） | `python3 -I wps-desktop/scripts/make-test-corpus.py <仓库外目录>` 生成 13 份 `docreview-test-*.docx`（普通正文、表格、修订、自动编号、混合格式与域、多节、约 1200 段长文），在 WPS 中全部打开；在开发者选项中点「运行模拟测试」依次跑版式检查、模拟核稿与逐条接受，结果（文件名、计数、原因码、耗时）显示在下方并进入「复制诊断信息」。「模拟核稿」开关也可单独使用。两者只对文件名以 `docreview-test-` 开头的文档生效，不调用模型 |
| 发布后有问题 | `pnpm desktop:rollback` 恢复上一次发布并装回 WPS，侧栏同样会提示更新 |

## 新版本怎么到达 WPS

发布版离线安装，分两部分：外壳（`ribbon.xml`、入口页、功能区脚本、图标）在 WPS 的 `jsaddons/DocReviewDesktop_1`，侧栏在旁边的 `jsaddons/DocReviewDesktop-app`，由外壳按路径打开（文件夹名里的 1 是固定值，真实版本在侧栏的 `build-info.json`）。`desktop:release` 每次替换侧栏，外壳只在内容有变化时才替换。WPS 隐藏再打开侧栏时不会重新加载页面。侧栏在打开、从收起到再次显示时，以及显示期间每分钟，用脚本标签读取同目录的 `build-info.js`（本地文件页面不能用 fetch；至多每 10 秒一次），发现新发布（或回退）就在顶部提示「公文助手有新版本 · 立即更新」，点一下即重新加载侧栏。想立刻看到提示：点功能区「打开助手」收起再点一次打开。

以下改动侧栏刷新不够，需从菜单「WPS Office → 退出 WPS Office」完全退出再打开：`ribbon.xml`、`src/addin/`（功能区回调运行在 WPS 启动时加载的隐藏页里），以及刚登记/移除加载项。

WPS 会校验加载项文件夹（外壳）的内容，内容一变，下次启动就弹「加载项“DocReviewDesktop”已被修改，是否继续加载?」（WPS 12.1.28496 实测，改任一页面文件都会触发）。所以外壳不含版本号、构建时间和带哈希的文件名（`release-shell` 构建，功能区代码只读构建模式），平时发布只换侧栏，WPS 不再询问；只有改 `ribbon.xml`、`src/addin/` 或其引用的代码时外壳才变，`desktop:release` 会提示需重开 WPS 并确认一次。代价：WPS 不再检查侧栏文件的改动（与在线模式相同），用户 2026-10-23 同意。
