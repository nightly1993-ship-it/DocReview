# Architecture Overview

- **何时读取**：跨模块设计、目录调整、模块依赖或新增系统边界时
- **不要读取**：单文件修复、纯样式、已有 Contract 内的实现
- **当前基线**：`PROJECT.md` 2.3

## 模块图

```text
Shadow DOM / Popup
├── 核稿：DocumentSession / ReviewSession / Resolver / 文本 Accept
├── 对话（M5）：页面内存多轮，不得直接写 WPS
├── 版式（M7/M8）：本地 GB/T 规则，独立入口，不调模型
└── 设置：Key + 思考档位（storage.local）
          │
          ▼
MV3 Background
├── DeepSeek transport（仅核稿/对话）
├── 文本 one-shot MAIN
└── 日后版式 one-shot MAIN（另 Contract）
       │                     │
       ▼                     ▼
DeepSeek API            OA WPSOpenApi
```

## 稳定边界

| 边界 | 规则 | 决策文档 |
|---|---|---|
| Extension ↔ DeepSeek | 仅核稿/对话；本地 id/指纹/OA URL 不外发；Key 只在 local | `docs/adr/ADR-001-model-gateway.md` |
| Isolated ↔ MAIN/WPS | 页面不授权写入；文本与版式都是单文档 one-shot | `docs/adr/ADR-002-trusted-wps-write.md` |
| Page ↔ Worker | Session 属于页面；重启不重放写入 | `docs/adr/ADR-003-runtime-session-lifecycle.md` |
| 核稿 ↔ 版式 | 无共享写事务；版式不调用模型 | `PROJECT.md` §2.3 |

## 数据流

**核稿 / 改字**

```text
WPS 原文 → 归一化 + fingerprint → DeepSeek → Schema → UI
→ 用户接受 → 本地 Resolver 定位 → TextTransaction
```

**对话（M5）**

```text
正文 + 用户问题（+ 可选某条建议）→ DeepSeek 多轮 → 仅展示
→ 若要改字，必须生成建议并走核稿 Accept
```

**版式（M7/M8）**

```text
WPS 版式属性（已验证 API）→ 本地 9704 规则 → 报告
→ 用户确认某一白名单项 → 独立 format transaction → 复读
```

## 里程碑归属

| 首次实现 | 模块 |
|---|---|
| M0 | 工程、权限、目录 |
| M1 | Domain、Schema、Normalizer、Resolver、Session |
| M2 | WPS 只读、DocumentSession、侧栏 |
| M3a | 本机 Gateway Spike（非安装前提） |
| M3b | BYOK、DeepSeek、只读核稿 UI |
| M4 | 文本 TextTransaction |
| M4.5 | 加固与试用 |
| M5 | 侧栏 AI 对话 |
| M6 | Provider Registry（API Key + OAuth） |
| M7 | 版式只读检查 |
| M8 | 白名单版式写入 |

未来模块不得提前实现；改变边界时先更新 ADR。
