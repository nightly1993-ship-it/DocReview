# ADR-002：可信 WPS 写入边界

- **状态**：Accepted；M4 文本写入 Contract 见 `docs/contracts/M4-text-write.md`。版式写入不得复用本文的 Range 文本语义，须另立 Contract。
- **何时读取**：MAIN world、WPS 写入、用户确认、Range 校验、恢复或 `uncertain`

## 信任边界

- 页面和 MAIN world 不是写入授权来源。
- Shadow DOM 只隔离样式，不自动证明用户意图。
- 常驻页面接口不得包含 `REPLACE_RANGE`、`APPLY_FORMAT`、任意脚本执行或任意 WPS 方法转发。
- 读取/定位命令仍需校验来源、参数、目标 frame 和响应大小。

## 用户授权

1. Accept 来自扩展控制 UI 的可信用户事件和瞬时 user activation。
2. 拒绝页面消息、`.click()`、`dispatchEvent()` 等合成触发。
3. 一次性授权绑定 issueId、transactionId 和 DocumentSession，短 TTL、单次消费。
4. 页面内确认无法通过遮挡/点击劫持测试时，最终确认迁移到 extension-owned UI。

## Transaction

```text
prepared → applying → verified
                   ↘ restored
                   ↘ failed
                   ↘ uncertain
```

写入必须：

1. 只定向一个已校验 documentId；不支持时使用一个重新验证的 frameId + navigationEpoch。
2. 禁止 `allFrames` 和自动重试。
3. one-shot MAIN executor 内复核 session、request、fingerprint、Range、原文和上下文。
4. 写后立即复读。
5. 仅在当前 Range 仍等于预期 replacementText 时显式写回 originalText。
6. 无法证明成功或安全恢复、frame reload、活动文档变化、返回丢失或恢复失败时进入 `uncertain`，锁死写入。
7. 通用 Undo 不是一致性保证。

V1.0 只允许正文、同段、纯文本短片段、唯一定位、文档未变化、非只读/非锁定场景。GB/T 版式检查与写入属于 V1.3/V2.0，常驻 MAIN 仍不得增加 `APPLY_FORMAT`。

## PoC 限制

当前探针空正文分支会写入 `test` 且不恢复原空正文，写测试还使用 `allFrames: true`。修正前不得再次运行可逆写测试，不得复用到正式代码。

## 后续 Contract

M4 前补齐 transaction Schema、ledger TTL、错误码、部分写入判定、审计事件和 `uncertain` 人工解锁流程。
