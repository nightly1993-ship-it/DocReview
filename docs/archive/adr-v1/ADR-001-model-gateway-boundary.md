# ADR-001：Model Gateway 边界

- **状态**：Accepted
- **日期**：2026-08-24

## 背景

旧规划同时在浏览器扩展和本地/公司网关设计 Provider 抽象，可能重复维护供应商适配、健康检查和模型注册。

## 决策

采用：

```text
Extension → ModelGatewayClient → Local/Company Gateway → Provider Adapter
```

1. 浏览器扩展不实现 `DeepSeekProvider`、`OpenAICompatibleProvider` 或 Provider Registry；
2. V1.0 网关只需固定 DeepSeek adapter；
3. V1.1 才在网关侧建立 Provider Registry，扩展增加 `listModels()` 和选择 UI；
4. Gateway 网络载荷只含正文、批准 Profile、locale 和无业务语义的随机 requestId；
5. documentSessionId、documentId/frameId、文档指纹、OA URL 和会话参数只留在扩展本地；
6. Gateway 响应在扩展本地仍为不可信 `unknown`，必须通过统一 SchemaValidator；
7. 禁止未经批准的静默跨供应商降级。

## 结果

- 从 `127.0.0.1` 切换到公司 Gateway 时，WPS、Resolver 和 UI 不需要重构；
- 扩展无法直接接触供应商长期 API Key；
- 本地 Gateway 必须独立落实 loopback、Host/Origin/Bearer、固定上游、限流和日志脱敏；
- 多模型功能延期到 M5/V1.1。

## 后续

M1 创建 `model-gateway` Contract；M3a 冻结首个实际 HTTP 协议和错误结构。
