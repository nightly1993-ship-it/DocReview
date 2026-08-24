# ADR-005：Text Change Transaction

- **状态**：Accepted at planning level（M4 前必须形成可执行 Contract）
- **日期**：2026-08-24

## 背景

PoC 证明 `test → testX → test` 的一次 Range 路径，但没有覆盖复杂文档、部分写入、frame reload、重复执行或恢复失败。通用 Undo 已证明可能撤销过多。

## 决策

### 适用范围

V0.3/V1.0 仅允许：

- 正文；
- 同一段落；
- 纯文本短片段；
- 本地唯一定位；
- 文档未变化；
- 非只读、非锁定状态。

### 状态机

```text
prepared → applying → verified
                   ↘ restored
                   ↘ failed
                   ↘ uncertain
```

### 必须步骤

```text
可信用户确认
→ 一次性授权
→ issue/transaction 串行认领
→ 单 document 定向
→ 校验 document/review/request/fingerprint
→ 校验 Range 原文和上下文
→ 写入 replacementText
→ 复读 Range 和相关片段
→ verified
```

任一写前校验不一致：不写入，issue 变为 stale。

写后验证失败：仅当当前 Range 仍等于预期 replacementText 时显式写回 originalText，并再次复读。

无法证明成功、无法证明安全恢复、frame reload、活动文档变化、返回丢失或恢复再次失败：进入 `uncertain`，锁死当前 DocumentSession 的后续写入，要求人工核对或重开文档。

### 幂等与重启

- 写消息不得自动重试；
- Background ledger 仅用于拒绝重复 transactionId；
- Worker 重启不得重放 `claimed/applying` 事务；
- 写入禁止 `allFrames`；
- 通用 Undo 只可作为用户辅助，不是系统保证。

## 结果

安全性优先于连续操作便利。每次成功 Accept 后，同批其余建议 stale。

## M4 前必须补齐

- 精确输入/输出 Schema；
- ledger TTL 和错误码；
- WPS 部分写入及超时判定；
- `uncertain` 的 UI、审计和人工解锁流程；
- 真实 OA 异常测试矩阵。
