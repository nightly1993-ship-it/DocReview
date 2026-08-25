# 泛微 OA 公文 AI 核稿扩展

- **规划版本**：2.1（精简文档基线）
- **状态**：已确认
- **日期**：2026-08-24
- **当前阶段**：M2 已完成；M3a 尚未开始

> 每个开发任务默认只读本文件、当前 Task Card、相关代码/测试；其他文档按 `AGENTS.md` 路由读取。

## 1. 产品目标

在不修改泛微 OA 源码、不引入第二套 WPS 的前提下，为 OA 已有 WPS WebOffice 增加页面内 AI 核稿：

- 读取活动文档正文；
- 使用 DeepSeek 发现文本问题；
- 在 OA 页面展示原文、建议和“AI 说明”；
- 由用户逐条接受或忽略；
- 仅在严格门禁下执行单条短文本替换；
- 保持 OA/WPS 原有编辑、保存和提交流程。

V1.0 只验证两件事：AI 是否能发现有价值的问题，以及用户是否愿意真实使用该流程。

## 2. 当前范围与版本路线

| 版本 | 范围 |
|---|---|
| V0.1 | WPS 只读 + 页面侧栏 |
| V0.2 | 固定 DeepSeek 的只读核稿 |
| V0.3 | 单条安全文本修改 |
| V1.0 | 文本 AI 核稿受控试点 |
| V1.1 | 多模型 |
| V1.2 | GB/T 9704 版式只读检查 |
| V1.3 实验 / V2.0 | 白名单版式调整 |

里程碑顺序：

```text
M0 工程基线
→ M1 Domain/Schema/Mock/Fake
→ M2 WPS 只读 + 侧栏
→ M3a DeepSeek 受限接入 Spike
→ M3b 只读核稿产品
→ M4 单条安全文本修改
→ M4.5 加固、评测和小范围试用
→ V1.0
→ M5 多模型 → M6 版式只读 → M7 版式写入
```

## 3. 当前非目标

V1.0 不做：

- 多模型注册、选择或自动降级；
- GB/T 版式检查和任何版式写入；
- 长文自动分段与结果合并；
- 同一核稿批次连续接受多条建议并重排偏移；
- 自动保存、提交或推进 OA 流程；
- 正文、上下文或模型原始响应的长期持久化；
- 未经确认的自动或批量修改。

项目始终不做：初始化第二套 WPS、直接操作 Canvas/SVG 内部 DOM、把模型位置直接作为可信 Range、依赖通用 Undo 保证一致性。

## 4. 核心安全不变量

1. AI 只提出建议；用户针对当次写入明确确认。
2. 模型输出先过 Schema；位置只由本地快照和 Resolver 计算。
3. 写前校验 session、request、fingerprint、Range、原文和上下文。
4. 写后必须复读；不能证明成功或安全恢复时进入 `uncertain` 并锁死。
5. 写入只定向一个文档，禁止 `allFrames`；MAIN world 不常驻通用写命令。
6. Worker 重启后不续跑、不重放写事务。
7. OA 会话、本地文档/session 标识和指纹不得发送给 Gateway/Provider；供应商长期 Key 不进入扩展。
8. 模型自由文本只显示为“AI 说明”；“规范依据”必须解析到受控 `ruleId`。
9. V1.0 每成功接受一条建议后，同批其余建议全部 `stale`。
10. 任何关键能力异常时默认只读、失败关闭。

高风险细节只在相关 ADR 中维护，避免在多份文档重复。

## 5. 架构摘要

```text
Shadow DOM UI / Content Script
├── DocumentSession / ReviewSession
├── SchemaValidator / LocalResolver
├── ModelGatewayClient
└── WpsHostCoordinator
          │
          ▼
MV3 Background Service Worker
├── Gateway transport
├── 短期 transaction ledger
└── one-shot MAIN executor
       │                         │
       ▼                         ▼
Local/Company Gateway       OA WPSOpenApi
└── Provider adapter
```

三项架构决定：

- 模型边界：Extension → ModelGatewayClient → Gateway-side Provider；
- 写入边界：可信用户确认 → 单文档 one-shot transaction；
- 运行时边界：Session 属于页面，Background 可重启且不恢复高风险操作。

跨模块任务再读 `docs/architecture/overview.md`；具体规则只读对应 ADR。

## 6. 最近完成里程碑：M0

M0 只负责工程基线：

- 初始化 Git；
- 隔离 PoC 与正式代码；
- 创建 WXT + React + TypeScript 工程；
- 配置 lint、typecheck、Vitest、build；
- 建立最小权限 Manifest 和基础目录。

M0 不实现 Domain、WPS Adapter、DeepSeek 或写事务。

目标 OA/WPS 域名是 **M0 退出门禁**，不是开始门禁。域名未知时，正式 Manifest 只能是不含生产 `host_permissions` 的骨架；PoC 的 `<all_urls>` 只能留在隔离探针中。

## 7. 当前主要风险

| 风险 | 当前策略 |
|---|---|
| PoC 只有 `test\r` 短样本 | 只认定 API 路径已打通；复杂文档逐阶段验证 |
| 探针空正文分支会写入 `test`，且写测试使用 `allFrames` | 修正前不得再次运行可逆写测试 |
| 旧模型响应覆盖新结果 | requestId + Session + fresh fingerprint，不一致即 discarded/stale |
| Worker 重启导致状态不明 | 不恢复、不重放；状态不明即 uncertain |
| 页面伪造消息或确认 | 页面消息无写权限；必要时用 extension-owned 确认 UI |
| 本地 Gateway 滥用或泄密 | M3a 前落实 loopback、认证、固定上游、限流和无正文日志 |
| 长文成本、超时和截断 | M3a/M3b 冻结硬上限；V1.0 超限直接拒绝 |
| 模型效果不足 | M4.5 以固定评测集、人工接受率和真实用户试用决定 V1.0 |
