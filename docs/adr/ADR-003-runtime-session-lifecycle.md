# ADR-003：Session 与 MV3 生命周期

- **状态**：Accepted
- **何时读取**：DocumentSession、ReviewSession、异步竞态、取消、iframe reload、MV3 Worker 或 storage

## 状态所有权

| 状态 | 权威位置 | 重启/重载策略 |
|---|---|---|
| DocumentSession | 页面 Content Script | frame/文档变化后失效并新建 |
| ReviewSession/当前结果 | Content Script/侧栏 | 页面生命周期结束即丢弃 |
| 用户 DeepSeek API Key | 仅 `chrome.storage.local`（禁止 sync） | 缺失则拒绝核稿；不用于恢复请求 |
| 核稿过程态 | 页面内存 | 页面结束即丢弃；Background 不保存 currentReview |
| transaction ledger | `chrome.storage.session` | 只去重和失败关闭，不恢复执行 |
| AbortController | Background 内存 | 仅优化取消，不是安全依据 |

Background 不以全局变量保存 currentReview、currentProvider 或 pendingTransaction。

## Review 结果接纳

仅当以下条件同时成立才进入 ready：

```text
response.requestId === currentReview.requestId
AND currentReview.documentSessionId === currentDocument.documentSessionId
AND freshReadFingerprint === currentReview.sourceFingerprint
AND currentReview.status in ['requesting', 'validating']
```

- 发起 B 后 A 立即失效；A 即使返回也只能 `discarded`。
- 核稿期间编辑导致 fingerprint 变化时结果 `stale`。
- iframe reload、活动文档切换或打开另一公文会使旧 ReviewSession 失效。
- V1.0 每成功 Accept 一条建议后，同批其他建议全部 `stale`。

## 写入串行与重启

- Content Script 对单 DocumentSession 串行认领 issue。
- Background 对写 transaction 使用单一串行队列；ledger 不被假定具有 CAS 语义。
- 写消息不自动重试。
- Worker 重启发现 `claimed/applying` 时只标记 `uncertain`，绝不重放。
- 浏览器会话结束后 ledger 可丢弃，因为旧 DocumentSession 同时失效。

## 实施阶段

- M1：纯状态机测试；
- M2：DocumentSession；
- M3：ReviewSession、取消和乱序回包；
- M4：transaction ledger。

代码级字段和错误枚举由对应 Contract 定义，不在本 ADR 重复。
