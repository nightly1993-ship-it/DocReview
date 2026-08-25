# Agent 工作规则与文档路由

## 1. 默认读取：只读最小集合

每个任务开始时只读：

1. `PROJECT.md`；
2. 当前 Task Card；
3. 相关代码和测试。

只有命中下表时才增加文档：

| 任务类型 | 额外读取 |
|---|---|
| 跨模块设计、目录或依赖方向 | `docs/architecture/overview.md` |
| 模型、Gateway、Provider、网络载荷 | `docs/adr/ADR-001-model-gateway.md` |
| MAIN world、WPS 写入、用户确认、回滚 | `docs/adr/ADR-002-trusted-wps-write.md` |
| Session、竞态、取消、MV3 Worker、storage | `docs/adr/ADR-003-runtime-session-lifecycle.md` |
| 声称某项 WPS 能力“已验证” | `docs/evidence/poc.md` |
| 评估未批准的新依赖、替换既有选型或核对许可证 | `docs/research/open-source-summary.md` |
| 实现已有 Contract/Schema | 只读该 Contract，不读其他 Contract |
| 跨会话恢复、继续历史工作 | `docs/project-log.md`（只读最新一条；不替代当前 Task Card） |
| 追溯旧决策或解释历史冲突 | `docs/archive/` 中相关文件 |

**禁止默认读取 `docs/archive/`、完整研究报告、全部 ADR、全部 Contract。**

## 2. 文档职责

- `PROJECT.md`：当前产品范围、版本路线、安全不变量、当前里程碑和主要风险；每个任务必读。
- `docs/project-log.md`：跨会话续接所需的最新工程快照；只在恢复工作时读，不存产品需求、OA 正文、模型原始响应或凭据。
- `AGENTS.md`：读取路由、工作流、停止条件；不存产品需求细节。
- `docs/architecture/overview.md`：稳定模块边界和数据流；只在跨模块任务读取。
- `docs/adr/`：一份文件只记录一个已接受决策；按主题读取。
- `docs/contracts/`：代码级类型、状态机、消息和错误协议；随对应里程碑创建。
- `docs/evidence/poc.md`：已验证/未验证事实；不定义产品范围或排期。
- `docs/research/open-source-summary.md`：只在重新选型时读取；已批准的 WXT/React/TypeScript 基线不需要重复调研。
- `docs/archive/`：历史追溯；不参与日常实现决策。

冲突顺序：当前用户决定 → `PROJECT.md` → 当前 Task Card → 相关 ADR/Contract → 代码和测试 → PoC 证据。历史归档不能覆盖当前基线。

## 3. 工作流

### 低风险任务

```text
主 Agent 规划 → 单一 Worker 编码 → 主 Agent 审查、运行检查并查看最终差异
```

纯文档、状态或元数据更新可由主 Agent 直接完成；产品代码、测试和修复默认交给 Worker。

### 中风险任务

```text
主 Agent 规划 → 单一 Worker → 一个 Fresh Reviewer
→ 仅在存在阻塞发现时使用单一 Worker 修复
→ 主 Agent 复核修复并运行最终验收
```

### 高风险任务

```text
主 Agent 规划
→ 仅在证据缺口存在时使用 Scout/Researcher
→ 单一 Worker
→ 一个 Fresh Reviewer（涉及写入、信任边界或凭据时，把安全清单并入同一 brief）
→ 仅在存在阻塞发现时使用单一 Worker 修复
→ 主 Agent 复核修复并运行最终验收
→ 用户在真实 OA 测试文档/副本中验收
```

同一工作区同一时间只有一个 Writer。独立 Planner/Oracle 仅用于架构或 ADR 改变、重大重构、需求明显歧义或难以逆转的决策；其他任务由主 Agent 规划。

本仓库编排以本文为准，覆盖 pi-subagents 默认的「单 child 也包 `workflowScript`」。

### 子代理交接与验收

- 只有一个子任务时直接使用单一 agent 调用（`{ agent, task, async: true }`），不得再包一层 `workflowScript`。审查永远是单 child：同一份 diff 只派一个 Fresh Reviewer，禁止再拆 Security Reviewer 或任何并行审查。`workflowScript` + `runs.all` 只用于目标完全不同的只读侦察（例如两个 Scout 看不同模块），默认不用。Writer → Host Gate → Reviewer → Fix Worker 由主 Agent 分阶段推进，不放进一个长脚本自动串联。
- `workflowScript` 只做简单、可静态检查的并行/编排：不嵌入未转义的多行 task 字符串，不在脚本内盲目 `JSON.parse` 子结果，也不根据错误字符串自动启动 Writer。长 brief 写入当前 Task Card 或直接放单一 agent 的 `task` 参数。
- 恢复旧 child 前必须先通过 `children.list`/`status` 确认其明确标记为 `resumable`；状态文件缺失、continuation 未持久化或不可恢复时启动 Fresh Worker，不猜测恢复。
- Oracle/Advisor 可能请求 supervisor 决策时优先单独运行；发生 detach 后按 child run ID 回复并等待，不把 child 已完成误报为顶层 workflow 成功。
- 对用户声称“正在运行”前必须先查询对应 run ID 的 `status`；延迟到达的旧失败通知必须明确标注旧/new run ID，不能当作当前任务状态。
- 长工作流应在主会话上下文稳定时启动；活动期间不主动 reload、切换或替换会话。若已接近压缩阈值，先完成 Compaction 再启动。
- 编码和修复统一使用 `worker`，项目模型覆盖以 `.pi/settings.json` 为准；其他角色继承当前主会话模型与思考强度。
- Fresh Reviewer 按风险启用：低风险默认不用；中风险和高风险都只用一个。高风险把安全关注点写进同一个 Reviewer brief，不另开、不并行第二个 Reviewer。修复后的复核也最多再派这一个角色，仍不并行。Reviewer 只读 Git diff、Task Card 和命名代码接缝，不默认加载全仓库。
- 内置 `reviewer` 不运行其权限之外的 shell 命令，并用精简结构返回 `codeVerdict: PASS | BLOCKED`、`blockingFindings`、`advisoryFindings`、`evidenceLimits` 和 `residualRisks`。
- 安装、lint、typecheck、test、build 和 Git 证据由 Worker 后的 Host Gate 或主 Agent 重新执行；不得把他人报告冒充为 Reviewer 的独立命令证据。
- 只有存在已确认的阻塞发现时才启动单一修复 Worker。中风险修复由主 Agent 定向复核；高风险修复再交 Fresh Reviewer 复核。预期内的工具能力限制写入 `evidenceLimits`，不触发 supervisor 决策。
- `contact_supervisor` 只用于范围、产品、安全或不可逆决策；已由 Task Card 决定的验收责任不得再次上抛。
- Writer / Reviewer 等串行交接：启动后立刻记下 exact run ID，并用**阻塞** `subagent_wait({ id })` 等它结束，然后在同一回合做 `status` → 读结果 → Host Gate / 下一波。不要把接力寄托在 Pi Web 的完成卡片或 `nonBlocking` 唤醒上——卡片出现常常不等于主 Agent 已醒来，用户就得手动说「继续」。
- `nonBlocking: true` 只在用户明确说「你先去做别的、让我继续聊天」时使用。即使用了，也不得把完成通知当成已交接。
- Fleet 是会话级视图，跨会话以 run ID 查询，不以空 Fleet 推断任务已停止。
- 默认调用预算：Worker `maxTurns: 30, graceTurns: 5`；Planner/Reviewer `maxTurns: 12, graceTurns: 2`。父 Agent 负责最终文件清单、状态文档和完成结论。

## 4. Task Card

```text
目标：
范围：
非目标：
允许修改：
安全不变量：
验收标准：
必须运行的测试：
```

复杂任务才增加背景、ADR、真实环境验收和停止条件。

## 5. 必须停止并询问

- 改变 `PROJECT.md` 的版本范围；
- 增加供应商、数据目的地、OAuth 回调/登录域、host permission 或生产依赖；
- 改变 MAIN world、WPS 写入、自动重试或恢复行为；
- 持久化正文、上下文或模型原始响应；把 Key 写入 `storage.sync` 或非 local 存储；
- 提前实现多模型、长文分段或版式写入；
- 真实 OA 行为与相关 ADR/Contract 或 PoC 证据不一致。

当前探针修正前不得运行“可逆替换测试”。代理不得执行 OA 保存、提交或正式流程流转。

## 6. 完成标准

- Task Card 范围内实现完成；
- 指定检查通过；
- 查看实际修改文件；
- 无未批准权限、依赖、网络目的地或日志变化；
- 只同步被本任务影响的 ADR/Contract；
- 记录残余风险；
- 高风险功能由用户完成真实 OA 验收。
