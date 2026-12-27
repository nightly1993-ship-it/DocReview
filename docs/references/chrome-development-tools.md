# Chrome 官方开发与调试工具

更新：2026-09-28。用户要求接入官方指南中的能力，供后续 DocReview 优化和调试使用。

## 当前配置

| 组件 | 位置/版本 | 本轮验证 |
|---|---|---|
| Chrome 扩展技能 | `.agents/skills/chrome-extensions/SKILL.md` | 已存在，Codex 技能列表可发现 |
| Modern Web Guidance 技能 | `.agents/skills/modern-web-guidance/SKILL.md` | 已存在，来源记录在 `skills-lock.json` |
| Modern Web Guidance CLI | `modern-web-guidance@0.0.187` | `search` 与 `retrieve break-up-long-tasks` 成功 |
| Chrome DevTools MCP | `chrome-devtools-mcp@1.9.0` | 初始化成功，发布34项工具，包含扩展/控制台/网络/性能工具 |
| Codex 注册 | `~/.codex/config.toml` 的 `mcp_servers.chrome-devtools` | `codex mcp get chrome-devtools` 确认启用 |
| Chrome | 本机154.0.8037.58 | 用户开启远程调试后，`list_pages`、`list_extensions` 均成功，确认存在 DocReview |

本轮检查发现旧项目规则曾记录 MCP 已配置，但当前用户配置只有 `node_repl`，没有 `chrome-devtools`。现已补齐服务；修改前备份为 `~/.codex/config.toml.before-chrome-devtools-20260928-143424`，并比较解析后的 TOML，确认其他配置保持原值。

### MCP 启动方式

使用本机 Codex 已提供的 Node/pnpm，以绝对路径启动固定版本，避免桌面进程找不到终端 PATH。注册服务执行的等价命令为：

```sh
pnpm dlx chrome-devtools-mcp@1.9.0 \
  --autoConnect \
  --categoryExtensions \
  --no-usage-statistics \
  --no-performance-crux \
  --redact-network-headers
```

环境变量同时设置 `CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1`、`CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`；启动和工具超时各60秒。没有增加扩展生产依赖或 host permission。

## 浏览器连接

1. 在使用 OA 的 Chrome 中打开 `chrome://inspect/#remote-debugging`，勾选允许此浏览器实例进行远程调试。
2. 工具请求连接时，在 Chrome 自身提示中允许。此步骤需要用户操作，不能通过改浏览器偏好文件绕过。
3. 若当前聊天仍没有新工具，重新打开 Codex 后继续本聊天，使客户端加载新增 MCP 配置。若已能发现工具则无需重启；以实际工具列表为准。
4. 调用 `list_pages` 或 `list_extensions` 做只读连通检查，随后只选择本任务对应的扩展和测试文档。服务初始化成功与浏览器连接成功分别记录。

2026-09-28 首次只读连接检查返回远程调试不可用；用户开启后，按实际配置重新启动 MCP，初始化与34项工具发现成功，`list_pages` 和 `list_extensions` 均成功，确认已安装 DocReview。验证程序只输出连接状态和 DocReview 是否存在，没有输出页面标题、URL、其他扩展信息或正文；验证后关闭本次临时 MCP 进程，保留 Chrome。未执行 OA 写入、保存或模型请求。

## 后续工作流程

- **实现前**：扩展 API/MV3 查 `chrome-extensions`；涉及前端 API、布局或性能，再查 Modern Web Guidance 的相关指南。
- **排查时**：核对加载版本和来源诊断，再查看控制台异常、消息收发及请求状态。只输出与故障有关的白名单字段，不完整转储 OA 页面、请求正文或认证数据。
- **性能问题**：先看项目已有 preparation/roundTrip/local 等耗时。用 DevTools 在合成页面或测试副本中验证主线程长任务；不要把模型推理慢当成侧栏渲染慢。
- **改动后**：运行相关测试；需要用户验收已加载扩展时先 `pnpm build`，由用户重载扩展并刷新整个公文页。
- **WPS 写入**：继续遵守 M4/M8。工具接入不授权自动保存、提交、流转、接受历史修订或重放失败写入。

### 查找指南

```sh
DISABLE_TELEMETRY=1 pnpm dlx modern-web-guidance@0.0.187 search \
  "reduce long tasks during UI rendering" --skill-version 2026_09_04-7de96777
DISABLE_TELEMETRY=1 pnpm dlx modern-web-guidance@0.0.187 retrieve \
  "break-up-long-tasks"
```

检索只使用一般技术词。没有 Node/pnpm 时先调用 Codex `load_workspace_dependencies`，使用其返回的运行时；不为此改全局 shell 配置或项目生产依赖。

### 连接故障

- **DocReview 从扩展列表消失（2026-11-05 排查）**：`chrome-devtools-mcp@1.9.0` 的 `reload_extension` 不是原地重载，而是对原路径再调用 CDP `Extensions.loadUnpacked`（`build/src/tools/extensions.js`）。这会把用户在扩展页手动加载的 DocReview 重新登记为调试会话装入的临时扩展：`Secure Preferences` 里不再有 `eggpallcomdofimbkpkcfghieabkeold` 条目，之后 Chrome 不再保留它，扩展就从列表消失（`Local Extension Settings` 下同 ID 的本地数据仍在）。2026-11-03/04 两个会话共调用该工具 20 余次，与用户两次“扩展没了”吻合。**禁用 `reload_extension`、`install_extension`、`uninstall_extension`**；构建后由用户在扩展页点重新加载，MCP 只做只读检查。消失后的恢复：扩展页开发者模式 →“加载已解压的扩展程序”→ 选 `.output/chrome-mv3`；ID 固定，原有设置通常保留，若 Key 丢失重新填写。

- 工具列表没有 `chrome-devtools`：先核对 `codex mcp get chrome-devtools`，然后重新加载客户端/MCP；避免重复注册。
- 已有工具但连接失败：确认正在运行目标 Chrome，检查上述浏览器开关和当次允许连接提示。不要自动关闭用户 Chrome 或创建另一个无 OA 登录的配置目录来掩盖问题。
- 运行时路径失效：重新调用 `load_workspace_dependencies`，只更新此 MCP 的命令/环境路径。
- 需撤除时：`codex mcp remove chrome-devtools`。两个技能仍可独立使用。

## 官方资料

- [Chrome：使用编码智能体构建扩展程序](https://developer.chrome.com/docs/extensions/ai/build-with-ai?hl=zh-CN#modern_web_guidance)
- [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp)
- [Chrome DevTools：客户端配置](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/client-configurations.md)
- [Codex：MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

本文件记录开发环境接入；真实写入验收见 `docs/pilot/acceptance.md` 与当前活动任务卡。
