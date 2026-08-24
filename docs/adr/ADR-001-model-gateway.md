# ADR-001：Model Gateway 边界

- **状态**：Accepted
- **何时读取**：模型调用、Gateway、Provider、网络载荷、认证或多模型任务

## 决策

```text
Extension → ModelGatewayClient → Local/Company Gateway → Provider Adapter
```

1. 浏览器扩展不实现 `DeepSeekProvider`、`OpenAICompatibleProvider` 或 Provider Registry。
2. V1.0 Gateway 只需固定 DeepSeek adapter；完整 Registry 和模型选择延期到 V1.1。
3. 网络载荷只含正文、批准 Profile、locale 和无业务语义的随机 requestId。
4. documentSessionId、documentId/frameId、文档指纹、OA URL 和会话参数只留在扩展本地。
5. Gateway 响应在扩展本地仍视为 `unknown`，必须通过统一 Schema。
6. 禁止未经批准的静默跨供应商降级。
7. 供应商长期 Key 只存在于 Local/Company Gateway，不进入扩展。

## 结果

- 从本地 Gateway 切换到公司 Gateway 时，WPS、Resolver 和 UI 不重构。
- M3a 前必须定义 Gateway 认证、固定上游、大小/并发限制和日志策略。
- 代码级 HTTP、类型和错误结构在 M1/M3 Contract 中定义，不在本 ADR 重复。
