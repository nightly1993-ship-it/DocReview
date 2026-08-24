# ADR-002：MAIN World Trust Boundary

- **状态**：Accepted（写入细节须在 M4 前复核）
- **日期**：2026-08-24

## 背景

`WPSOpenApi` 位于 MAIN world。页面消息的 Schema 校验只能证明消息形状合法，不能证明请求来自可信扩展逻辑。长期暴露通用写命令会增加误用和伪造入口。

## 决策

### 常驻能力

只允许受限读取/定位命令，例如：

```text
GET_CAPABILITIES
READ_DOCUMENT
READ_RANGE
READ_FORMAT（M6 才启用）
LOCATE_RANGE
```

仍需校验来源、类型、参数范围、目标 frame 和响应大小。

### 禁止常驻

```text
REPLACE_RANGE
APPLY_FORMAT
任意脚本执行
任意 WPS 方法转发
```

### 写入授权

1. 页面和 MAIN world 不是写入授权来源；
2. Shadow DOM 主要用于样式隔离，不等同于身份认证；
3. Accept 必须由扩展控制 UI 的可信用户事件和瞬时 user activation 产生；
4. 拒绝页面消息、`.click()`、`dispatchEvent()` 等合成触发；
5. 一次性授权绑定 issueId、transactionId 和 DocumentSession，短 TTL、单次消费；
6. 若页面内确认不能通过合成事件、遮挡和点击劫持测试，最终确认迁移到 Chrome extension-owned UI。

### 写执行

1. 通过扩展内部 `chrome.runtime` 通道请求 Background；
2. 只定向一个已校验 documentId；不支持时使用一个重新验证的 frameId + navigationEpoch；
3. Background 使用 one-shot `chrome.scripting.executeScript({ world: 'MAIN' })`；
4. 写入禁止 `allFrames`；
5. one-shot executor 内完成写前复核、写入、写后复读和受保护恢复；
6. 零个、多个或身份不一致的执行结果均进入 `uncertain` 并锁死写入。

## PoC 处置

当前探针空正文分支会写入 `test` 且不恢复原空正文，写测试还使用 `allFrames: true`。修正前不得再次运行可逆写测试，不得复用到正式实现。

## 结果

扩展不新增可被页面长期调用的通用 WPS 写 API。宿主 API 异常、活动文档变化或返回丢失均按失败关闭处理。

## 后续

M2 开工前据此定义只读 bridge Contract；M4 前复核可信确认、单文档定向和 transaction executor 细节。
