# 桌面版离线安装（不需要后台服务）

- **目标**：WPS 插件即插即用，发布版不依赖本机 3890 服务。
- **范围**：`wps-desktop/scripts/`（shared、register、release、doctor）、`vite.config.mjs`、侧栏更新检查（`src/update/update-check.ts`、`taskpane/main.tsx`）、`package.json` 去掉 `desktop:serve`、桌面版文档。
- **非目标**：Windows 版、给同事的安装包、企业策略；调试版仍在线（`desktop:dev`，3891）。
- **安全不变量**：只改本加载项的登记行和自己的 `jsaddons/DocReviewDesktop_1` 文件夹；不改 WPS 安全设置；Key 仍只在侧栏内存。
- **验收**：停掉 3890 后 WPS 能加载功能区和侧栏，格式检查、模拟核稿与接受写回正常；发布新版后侧栏提示「立即更新」并重载到新版本。

## 结果（WPS 12.1.28496，只开测试文档，3890 服务已停）

- 格式（wpsjs 2.2.3 官方离线包同款）：文件夹放进 `jsaddons/<name>_<version>`，`publish.xml` 登记 `<jsplugin name url="<name>_<version>" version enable="enable_dev">`。实测 WPS 按 `name_version` 找文件夹（`url` 不带版本时不加载），按名称和加载方式记录信任，所以 `version` 固定为 1，升级只替换文件夹内容。
- 页面从本地文件加载：相对路径资源、模块脚本、功能区图标、侧栏、格式检查、模拟核稿、接受写回均正常；侧栏宽度记忆按新来源重新开始（默认 380）。
- 更新检查：本地文件页面不能用 fetch，改为脚本标签读取构建时生成的 `build-info.js`。实测 0.11.7 侧栏在发布 0.11.8 后提示「公文助手有新版本」，点「立即更新」后为 0.11.8。
- DeepSeek：本地文件页面的请求 Origin 为 `null`，预检实测 `api.deepseek.com` 返回 `access-control-allow-origin: null` 并允许 authorization、content-type，应可直接调用；未用真实 Key 在侧栏实测（Key 只由用户填写）。
- WPS 提示：首次离线加载弹「首次加载，是否信任?」；之后每次安装新版本后第一次启动 WPS 弹「已被修改，是否继续加载?」（只改 `taskpane.html` 也触发，说明校验文件夹内容），点「确定」后不再询问。
- 其他观察：接受建议写入后，WPS 文档区有时不立即重绘（滚动后显示已改），与离线无关，另行处理。
- 本地：桌面版 146 项测试、typecheck、lint 通过；发布到 0.11.8。

## 外壳 + 侧栏拆分（2026-10-23，0.12.3）

- 问题：WPS 校验加载项文件夹内容，每次发布后首次启动都弹「已被修改，是否继续加载」。用户要求以后更新不再弹，并同意代价（WPS 不再检查侧栏文件改动，与在线模式相同）。
- 做法：发布版分两次构建。`release-shell` 只含 `ribbon.xml`、`index.html`、`assets/index.js`（固定文件名，功能区代码只读构建模式 `__DOCREVIEW_DESKTOP_MODE__`，不带构建信息）、图标，装到 `jsaddons/DocReviewDesktop_1`；`release` 只含侧栏，装到 `jsaddons/DocReviewDesktop-app`，外壳用 `../DocReviewDesktop-app/taskpane.html` 打开侧栏。安装时外壳与已装内容逐字节相同就不动。旧格式备份（拆分前）不能直接回退。
- 验证：不同版本号构建两次，外壳 4 个文件逐字节相同。WPS 12.1.28496（只开测试文档）：0.12.3 首次安装外壳后重开 WPS 确认一次；侧栏从新文件夹加载，Key 仍为已就绪（同为本地文件来源）；再发布 0.12.4（脚本提示外壳未变），完全退出重开 WPS 不再弹确认，侧栏为 0.12.4。桌面版 152 项测试、typecheck、lint、`desktop:build` 通过。
