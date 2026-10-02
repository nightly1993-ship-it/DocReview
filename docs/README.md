# 文档导航

日常任务只读根目录 `PROJECT.md`、当前 Task Card 和相关代码/测试；其他文档按 `AGENTS.md` 路由，不默认遍历整个 `docs/`。

## 当前文档

| 路径 | 唯一职责 |
|---|---|
| `architecture/overview.md` | 稳定模块边界、依赖方向和数据流 |
| `adr/` | 已接受决策；一份文件只记录一个决策 |
| `contracts/` | 当前代码级类型、状态机、消息和错误协议 |
| `evidence/poc.md` | WPS/OA 已验证与未验证事实 |
| `references/wps-weboffice-jsapi.md` | WPS 官方 JSAPI 链接目录；只作为候选参考 |
| `references/chrome-development-tools.md` | Chrome 官方技能与 DevTools MCP 的接入、验证和排障 |
| `research/open-source-summary.md` | 已批准选型的精简研究结论 |
| `research/` 其余文件 | 带日期的专项调研、审查与实测记录；任务需要时才读，结论以现行 PROJECT/ADR/Contract 为准 |
| `pilot/` | 真实场景迭代、人工验收、效果口径与安装/回退 |
| `tasks/current.md` | 当前唯一活动 Task Card；无活动任务时不存在 |
| `project-log.md` | 跨会话续接所需的最新工程快照 |
| `third-party-notices.md` | 第三方参考实现与许可说明 |

## 历史文档

`archive/` 保存已完成 Task Card、旧 ADR、旧续接日志、完整调研和历史方案，只用于追溯。历史状态、权限或实现结论不能覆盖当前基线。

## 冲突处理

当前用户决定 → `PROJECT.md` → 当前 Task Card → 相关 ADR/Contract → 代码和测试 → PoC 证据。历史归档不参与日常实现决策。
