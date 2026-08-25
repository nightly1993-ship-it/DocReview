# DocReview 项目续接日志

本文件只记录跨会话继续开发所需的工程状态与交接信息，不替代 `PROJECT.md`、Task Card、ADR 或 Contract。按时间倒序追加；不得记录 OA 正文、模型原始响应、Cookie、API Key 或其他凭据。

## 2026-08-25 10:51 +0800

### 下次续接点

- 当前分支：`main`；M2 基线提交：`8a74d25 feat: complete M2 WPS read-only sidebar`；未 push；
- 写入本条日志前工作树干净；M2 已完成，M3a 尚未开始；
- M2 最终 Host Gate：frozen install、lint、typecheck、20 个测试文件/284 项测试、build、Manifest verifier、`git diff --check` 全部通过；
- 用户真实 OA 验收通过：正式扩展可只读显示短测试文档长度与有限预览；无新扩展错误；默认收起开关、展开/收起、结果保留和侧栏头部可见性正常；未编辑、保存、提交或流转；
- M2 子代理 mission 已关闭，没有运行中的子代理或后台工作流；
- `AGENTS.md` 已固化直接单 child、分 wave Host Gate/Reviewer、exact run 状态核验和 `subagent_wait({ id, nonBlocking: true })` 唤醒订阅规则。

下一阶段只做 M3a DeepSeek 受限接入 Spike。当前仅有口头计划，**尚未创建 M3a Task Card、未改代码、未联网、未增加权限/依赖/网络目的地、未配置或接收任何 API Key**。开始前必须由用户明确决定：

1. Gateway 放本机还是公司服务器（当前建议先本机）；
2. 允许的准确 Gateway 地址和端口；
3. M3a 是否只使用人工无敏感测试文本（当前建议是）；
4. 若需新增生产依赖、Background、Manifest 网络权限或其他网络目的地，逐项单独批准；
5. DeepSeek API Key 只由用户在 Gateway 本地配置，不进入扩展、Git、项目日志或聊天。

下次继续时：先读 `PROJECT.md`、本条最新日志，再根据用户决定新建 M3a Task Card；按路由读取 `docs/architecture/overview.md`、`docs/adr/ADR-001-model-gateway.md` 和 `docs/adr/ADR-003-runtime-session-lifecycle.md`。不要提前实现 M3b 产品 UI、真实 OA 正文发送、写入、长文分段或多模型。

## 2026-08-25 10:42 +0800

### M2 完成快照

- 当前分支：`main`；本条日志与 M2 代码将作为同一个本地 baseline 提交；未 push；
- 当前阶段：M2 WPS 只读与页面侧栏已完成，M3a 尚未开始；
- 正式扩展 MAIN 只匹配用户批准的两个内网源，Isolated 只匹配 OA 顶层源；构建无 `permissions`、`host_permissions`、Background、WAR 或 `<all_urls>`；
- 实现包含：固定 `Application.ActiveDocument.Content.Text` 只读路径、顶层 flat frame registry、全分支完成聚合、DocumentSession/fingerprint、普通 HTTP 下本地纯 TypeScript SHA-256 fallback、Shadow DOM 核稿开关与可收起侧栏；
- Host Gate 最终通过：frozen install、lint、typecheck、20 个测试文件/284 项测试、build、Manifest verifier、`git diff --check`；项目依赖与 lockfile 未变化；
- Fresh Reviewer 最终结论 PASS；命名正式源码无网络、storage、正文日志、WPS 写入、任意方法转发或探针写入复用；
- 用户在真实 OA 专用测试文档完成验收：正式扩展成功只读显示短文档长度与有限预览；重载后无新扩展错误；默认收起开关、展开/收起、结果保留与侧栏头部可见性均正常；未编辑正文，未保存、提交或流转。

残余风险：

- 真实证据仍只覆盖短单段测试文档；中文多段、表格、分页、长文和复杂协作场景未验证；
- allowlisted 页面可观察/干扰合法形状的页面消息；M2 无网络/写入，M3/M4 使用前必须 fresh reread + fingerprint；
- 同 frame SPA 无事件切文档、renderer 崩溃无 `pagehide` 或静默跨源跳转可能无法即时检测；
- 侧栏 safe-top 172px 针对当前 OA 桌面工具栏，OA 布局变化后可能需要重新校准；
- 本轮子代理交接复盘与 exact 非阻塞唤醒订阅规则已写入 `AGENTS.md`，后续继续沿用。

下一步：新建 M3a Task Card 后再开始 DeepSeek/Gateway 受限接入 Spike；未经用户批准不得新增供应商、网络目的地、生产依赖、权限或凭据处理。

## 2026-08-24 20:06 +0800

### 子代理调用复盘与固定规避

本轮 M2 暴露的子代理不稳定主要来自编排方式，不是模型、容量或基础环境：

- 单子任务被错误包装进 `workflowScript`，长 task 文本造成 JavaScript 解析失败；
- Writer、Reviewer 和条件 Fix 串在一个长脚本内，放大了 stale extension context 与 continuation 未持久化问题；
- 未先确认 `resumable` 就尝试恢复旧 child，遇到已清理的状态文件；
- supervisor detach 后 child 结果可恢复，但顶层 workflow 按 `pi-subagents` 0.56 的 fail-closed 规则报告 continuation 失败；
- 旧异步失败通知可能晚于新 run 启动，若不先查 run ID 会误报当前状态。

已核验：`subagent doctor` 的 async、session、临时目录、supervisor channel 均正常；spawn budget 无限制；项目 Worker 模型覆盖有效；已安装和 npm 最新版本均为 `pi-subagents` 0.56.0。因此不升级包、不改模型配置，改为以下固定流程：

1. 单一 Worker/Reviewer/Oracle 直接调用 `{ agent, task, async: true }`，不用 `workflowScript` 包装；
2. 仅并行只读审查使用最小 `workflowScript` + `runs.all`，原始结果交由主 Agent 汇总；
3. Writer → 主 Agent Host Gate → Fresh Reviewer → 主 Agent 决策 → 必要时单一 Fix Worker 分 wave 推进；
4. 长 brief 放 Task Card 或直接 `task`；禁止未转义多行 JavaScript task、脚本内盲目 `JSON.parse` 和自动条件 Writer；
5. 只有 `children.list`/`status` 明确为 `resumable` 才恢复，否则 Fresh Worker；
6. supervisor handoff 按 child run ID 回复/等待；对用户报告运行状态前必须查询 exact run ID；
7. 每个异步 direct run 启动后立即记录 exact run ID，并调用 `subagent_wait({ id, nonBlocking: true })` 建立持久唤醒订阅；普通完成通知只代表结果已展示，不代表主 Agent 已获得下一回合。唤醒后按 `status → 读取结果 → Host Gate/Reviewer/Todo` 推进；
8. 若 exact 订阅仍只显示通知而不触发主 Agent 回合，记录 run/subscription ID，按 Pi Web host 唤醒问题处理；短任务可阻塞等待，用户“继续”作为人工兜底；
9. 同一时间只有一个 Writer；安装、lint、typecheck、test、build 和 Git 证据继续由主 Agent执行；
10. 浏览器加载、刷新和人工确认优先请用户操作。

该复盘已同步到 `AGENTS.md`。M2 代码检查已通过 16 个测试文件、220 项测试和 Fresh Reviewer；真实 OA 最终只读验收仍待完成，不得据此把 M2 标记为已完成。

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
