# Architecture Overview

- **何时读取**：跨模块设计、目录调整、模块依赖或新增系统边界时
- **不要读取**：单文件修复、纯样式、已有 Contract 内的实现
- **当前基线**：`PROJECT.md` 2.1

## 模块图

```text
UI / Content Script
├── document/session
├── review/session
├── review/schema + resolver
├── ModelGatewayClient
└── WpsHostCoordinator
          │
          ▼
MV3 Background
├── Gateway transport
├── transaction ledger
└── one-shot MAIN executor
       │                     │
       ▼                     ▼
Model Gateway           OA WPSOpenApi
└── Provider adapter
```

## 稳定边界

| 边界 | 规则 | 决策文档 |
|---|---|---|
| Extension ↔ Model Gateway | 扩展不含供应商 Provider；本地文档/session 标识不外发 | `docs/adr/ADR-001-model-gateway.md` |
| Isolated world ↔ MAIN/WPS | 页面不授权写入；高风险写入是单文档 one-shot transaction | `docs/adr/ADR-002-trusted-wps-write.md` |
| Page ↔ MV3 Worker lifecycle | Session 属于页面；Worker 重启不恢复或重放高风险操作 | `docs/adr/ADR-003-runtime-session-lifecycle.md` |

## 数据流

```text
WPS 原始文本
→ Normalizer + fingerprint
→ GatewayRawResponse (unknown)
→ SchemaValidator
→ LocalResolver
→ UI
→ 用户确认
→ TextTransaction
```

模型自由文本是 `explanation`；受控 `basis` 由本地 `ruleId` 附加。

## 里程碑归属

| 首次实现 | 模块 |
|---|---|
| M0 | 工程、权限、目录 |
| M1 | Domain、Schema、Normalizer、Resolver、Session 纯状态机、Mock/Fake |
| M2 | WPS 只读 Adapter、DocumentSession、Shadow DOM |
| M3 | ModelGatewayClient、DeepSeek、ReviewSession |
| M4 | TextTransaction |
| M5 | Provider Registry |
| M6/M7 | Format read/write |

未来模块不得提前实现；需要改变边界时先更新 ADR。
