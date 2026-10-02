@AGENTS.md

## Claude 专用接入（2026-10-02）

- 项目规则以 `AGENTS.md` 为准；其中 Pi 子代理型号、Codex `load_workspace_dependencies` 只适用于对应客户端，Claude 不照搬。
- 官方技能通过 `.claude/skills/` 软链接复用 `.agents/skills/` 同一份内容（`chrome-extensions`、`modern-web-guidance`），不重复安装、不分叉修改。
- `.mcp.json` 注册项目级 `chrome-devtools` MCP（与 Codex 相同固定版本和隐私参数）。首次使用需在 Claude Code 中批准项目 MCP；浏览器端在 `chrome://inspect/#remote-debugging` 开启远程调试并在 Chrome 提示中允许。
- Claude 桌面版经 `.claude/chrome-devtools-mcp.sh` → `chrome-devtools-mcp-launcher.mjs` 启动 DevTools MCP；本地 MCP 不继承 Claude 权限，读 Chrome 端口文件依赖 node 的完全磁盘访问权限，失效时自动改用独立调试 Chrome。
- Claude 的 shell 没有 `pnpm` 命令：`AGENTS.md` 中的 `pnpm build`、`pnpm check` 等改用 `pnpm_config_verify_deps_before_run=false corepack pnpm <脚本>`（按 `packageManager` 使用 11.23.0，已在 corepack 缓存，离线可用）。现有 `node_modules` 记录的 pnpm 存储目录不在本机，不关闭这项依赖检查时 pnpm 会要求删除并重装 `node_modules`；不要执行 `pnpm install`、不另装其他版本的 pnpm、不用 npm 安装依赖。
- 连接、验证、排障见 `docs/references/chrome-development-tools.md`。
