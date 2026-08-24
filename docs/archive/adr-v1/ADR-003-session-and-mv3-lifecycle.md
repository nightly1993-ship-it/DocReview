# ADR-003：Session 与 Manifest V3 生命周期

- **状态**：Accepted
- **日期**：2026-08-24

## 背景

Manifest V3 Background Service Worker 不保证长期存活。异步模型请求还会遇到乱序回包、取消后回包、iframe reload、活动文档切换和重复 Accept。

## 决策

### 状态所有权

| 状态 | 权威位置 | 生命周期策略 |
|---|---|---|
| DocumentSession | 对应页面 Content Script | reload/切换后失效并新建 |
| ReviewSession/当前结果 | Content Script/侧栏 | 页面生命周期结束即丢弃 |
| 固定模型 | V1.0 Gateway 配置 | 每次调用可重新 health check |
| V1.1 模型偏好 | `chrome.storage.local` | 只保存非敏感偏好 |
| 短期 Gateway token | 内存或 `chrome.storage.session` | 缺失/过期即重新认证 |
| transaction ledger | `chrome.storage.session` | 无正文，只去重和失败关闭，不恢复执行 |
| AbortController | Background 内存 | 仅优化取消，不是安全依据 |

禁止使用 Background 全局变量作为以下状态源：

```ts
let currentReview;
let currentProvider;
let pendingTransaction;
```

### Review 结果接纳

仅当以下条件同时成立才可进入 ready：

```text
networkResponse.requestId === currentReview.requestId
AND currentReview.documentSessionId === currentDocument.documentSessionId
AND currentReview.sourceFingerprint === localSourceSnapshot.fingerprint
AND freshReadFingerprint === currentReview.sourceFingerprint
AND currentReview.status in ['requesting', 'validating']
```

本地 session/fingerprint 不发送给 Gateway。

### Worker 重启

- 允许在途网络请求失败；
- 不猜测恢复旧 Review 结果；
- 不自动续跑或重放写 transaction；
- ledger 中出现 `claimed/applying` 时，当前事务进入 `uncertain`；
- 浏览器会话结束后 ledger 可丢弃，因为旧 DocumentSession 同时失效。

### 写入串行化

Content Script 对单 DocumentSession 使用串行队列。Background 对所有写 transaction 使用单一串行执行队列，并在执行前写入 ledger。`chrome.storage.session` 本身不被假定具有 CAS 语义；若无法证明单一认领，拒绝写入。

## 结果

Background 尽可能无状态；高风险状态与页面生命周期绑定；Worker 重启默认失败关闭。

## 后续

M1 实现纯状态机测试；M2 接入 DocumentSession；M3 接入 ReviewSession；M4 接入 transaction ledger。
