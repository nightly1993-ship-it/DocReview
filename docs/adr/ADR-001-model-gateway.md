# ADR-001：模型调用边界（用户自备 Key）

- **状态**：Accepted（2026-08-25 用户决定 B 取代「Key 只留 Gateway」）
- **何时读取**：模型调用、Provider、网络载荷、认证、Key 存储或多模型任务

## 决策

```text
Extension UI / Content Script
  → ModelGatewayClient（只组四字段本地 DTO）
  → MV3 Background
  → 固定 DeepSeek adapter
  → https://api.deepseek.com/chat/completions
```

1. V1.0 产品不依赖本机或公司 Gateway 进程；M3a 的 `gateway/` 只作已完成 Spike，不是安装前提。
2. 用户在扩展设置里自行填写 DeepSeek API Key；只写入 `chrome.storage.local`，禁止 `storage.sync`、禁止进 Git、日志、页面 DOM 或模型请求体以外的头/查询串泄露。
3. V1.0 扩展内只实现一个固定 DeepSeek **API Key** adapter。V1.1/M5 再加 Provider Registry：API Key 接入与 OAuth/订阅接入；用户显式选择，禁止静默换供应商。
4. 发往 DeepSeek 的业务内容只来自本地四字段：`requestId`、归一化 `text`、`profile`、`locale`。documentSessionId、documentId/frameId、指纹、OA URL 不得外发。
5. DeepSeek 响应在扩展本地仍视为 `unknown`，必须通过统一 Schema；模型 `requestId` 不可信，返回前覆盖为入站 id。
6. 禁止未经批准的静默跨供应商降级。
7. Background 只做单次 HTTPS POST 与读本地 Key；不存正文、不恢复、不重放。Worker 重启则当前核稿失败。

## 结果

- 换电脑：安装扩展并再填一次 Key 即可核稿，不必再部署 Node Gateway。
- 权限基线变为：`storage`（仅 local）、`https://api.deepseek.com/*`、Background。不得用 `<all_urls>`。
- WPS 读取、Resolver、ReviewSession 仍不随供应商改动。
- 代码级 HTTP、类型和错误结构在 M1/M3 Contract 中定义，不在本 ADR 重复。
- M3b 的 DeepSeek adapter 必须是可替换模块，但现在不得实现第二家供应商、模型选择器或 OAuth。
- M5 增加 OAuth 时：令牌只存 `storage.local`；每个供应商的授权/令牌/API host 与回调单独批准；不得用 `<all_urls>`。

## 被取代的旧决策

此前 Accepted 为 `Extension → Local/Company Gateway → Provider`，且「供应商长期 Key 不进入扩展」。用户为即插即用明确改为 BYOK。旧 Gateway Spike 代码可保留，但不再是 V0.2/V1.0 产品路径。
