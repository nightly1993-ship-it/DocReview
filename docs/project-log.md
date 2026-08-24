# DocReview 项目续接日志

本文件只记录跨会话继续开发所需的工程状态与交接信息，不替代 `PROJECT.md`、Task Card、ADR 或 Contract。按时间倒序追加；不得记录 OA 正文、模型原始响应、Cookie、API Key 或其他凭据。

## 2026-08-24 17:02 +0800

用户确认采用节省上下文的风险分级工作流：

- 主 Agent 默认承担规划；独立 Planner/Oracle 只用于架构/ADR、重大重构、明显歧义或难以逆转的决定；
- 产品代码、测试和修复交给 Worker；纯文档、状态或元数据可由主 Agent 直接修改；
- 低风险不启用 Reviewer；中风险使用一个 Fresh Reviewer；高风险按信任边界增加 Security Reviewer，并在修复后进行 Fresh Reviewer 复核；
- Reviewer 只读 Git diff、Task Card 和命名代码接缝，返回精简结构；命令验收由 Host Gate 或主 Agent 执行；
- 默认预算：Worker `maxTurns: 30, graceTurns: 5`；Planner/Reviewer `maxTurns: 12, graceTurns: 2`。

该决定已同步到 `AGENTS.md`；未改变产品范围、权限、依赖、网络目的地或 M2 状态。

## 2026-08-24 16:53 +0800

### 续接快照

- 当前分支：`main`；
- 工程基线提交：`637d3ca chore: establish M1 engineering baseline`；
- 写入本日志前工作树干净；尚未执行 GitHub push；
- 当前阶段：M0、M1、M1.1 已完成，M2 尚未开始；
- 当前没有运行中的子代理或后台工作流。

### 已完成内容

- M0：WXT + React + TypeScript 工程、ESLint、TypeScript、Vitest、构建验证与零权限正式 Manifest；
- M1：Domain、strict Schema、Normalizer、Fingerprint、LocalResolver、ReviewSession、RuleCatalog、Gateway 四字段契约与 in-memory Fake；
- M1 安全修复：未知 getter 不执行、恶意/稀疏 issues 数组失败关闭、Fake 只记录四字段；
- M1.1：子代理交接规范、Manifest 五字段失败关闭检查、Git 首次基线；
- `PROJECT.md` 当前状态为“M1 已完成；M2 尚未开始”。

### 最近验证证据

以下命令在基线提交前通过：

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
git diff --check
```

结果：

- 9 个测试文件、109 项测试全部通过；
- 正式构建 Manifest 无 `permissions`、`host_permissions`、`content_scripts`、`background`、`web_accessible_resources`；
- 正式构建不包含 `probe-extension/`；
- `src/` 无 OA/WPS、fetch、WebSocket、浏览器 storage、消息、日志或写入实现；
- 项目直接生产依赖仍只有 React 与 React DOM。

### Agent 与模型配置

- 项目 `.pi/settings.json`：编码与修复统一使用 `worker` → `ark-plan/deepseek-v4-flash-260801`，思考强度 `high`；
- Reviewer 等其他角色继承当前主会话模型与思考强度；
- 用户级 `~/.pi/agent/models.json` 已将 `openai-codex/gpt-5.6-sol.contextWindow` 设置为 `1050000`；`pi --list-models` 显示约 `1.1M`；
- 已存在的 TUI 会话若未重新加载模型注册表，应运行 `/model` 并重新选择 `openai-codex/gpt-5.6-sol`；
- Fleet 是会话级视图；跨会话查询必须使用 workflow run ID。

### 已知工具问题

M1 期间遇到两项 `pi-subagents` 编排问题，但代码和审查结果均已恢复：

- 会话替换后旧扩展上下文报 `ctx is stale`；
- detached 子任务完成后顶层 workflow continuation 未持久化。

相关规避规则已写入 `AGENTS.md`：长工作流在 Compaction 后启动；Reviewer 只做静态审查；命令证据由 Host Gate 或主 Agent执行；预期内的工具限制不得触发 supervisor；每次异步运行记录 run ID。

历史工作流 ID（均已结束）：

- `c7fc5e51-5b16-4a42-b79c-07bd7f76ebdd`：首次 M1 流程，规划和编码完成，后续因 stale context 中断；
- `9e46f37a-210b-472a-9d7a-a111ae493d7a`：恢复流程，两个审查、修复和最终静态审查均完成，顶层 continuation 报错后由主 Agent 完成验收。

### 安全状态与限制

- 未访问或修改真实 OA/WPS 文档；未执行保存、提交、正式流程流转或可逆替换测试；
- 形式化扩展仍为零权限，目标 OA/WPS 地址没有进入正式 Manifest；
- `probe-extension/` 仍是隔离历史探针，其 `<all_urls>` 不进入正式构建；
- M1 仅证明本地纯 TypeScript 行为，真实 WPS 只读读取和页面侧栏尚未实现；
- 精确匹配在歧义文本上失败关闭，可能降低召回；M2/M3 的真实文档重读、取消和传输尚未验证。

### 下一次继续时

1. 先读 `PROJECT.md`、本日志和新建的 M2 Task Card；
2. M2 属于跨模块、WPS 只读与 Session 工作，按路由再读 `docs/architecture/overview.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`；只有声称 WPS 能力已验证时才读 `docs/evidence/poc.md`；
3. 未经用户单独明确批准，不增加 host permission、生产依赖、供应商或网络目的地；
4. M2 只做 WPS 只读与页面侧栏，不提前实现 Provider、写入、长文分段或多模型；
5. 如需真实 OA 验收，只使用独立窗口中的专用 `test` 文档，并由用户完成最终验收；代理不得保存、提交或流转；
6. 开始修改前确认 `git status --short` 为空，并从新的 Task Card 建立 Todo。
