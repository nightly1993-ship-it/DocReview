# Grok 4.6 xAI Auth 接入

目标：将 SuperGrok / X Premium 的 xAI Device Code 凭据连接到 Grok 4.6，并让核稿与对话使用准确的 xAI model id。

范围：xAI 预置目录、模型协议映射、xAI Auth 设备码链路的本地接线与自动化验证。
非目标：读取浏览器 Cookie、代用户填写或保存 xAI 凭据、修改 ChatGPT 官方产品、自动切换 Provider/model、自动保存 OA。
安全不变量：access/refresh token 只存 `storage.local`；Device Code pending 只存 `storage.session`；不把 OA 标识或正文发给认证端点；敏感 POST 禁止重定向；用户显式选择模型。
验收标准：新配置默认显示 `grok-4.6`，请求体使用 `model: "grok-4.6"` 与 `/v1/responses`；xAI Auth Device Code 使用批准的 `auth.x.ai` 端点；相关测试与构建通过；真实账号登录和实际请求由用户在扩展中完成最后验收。
必须运行的测试：xAI Auth、模型目录/发现、订阅适配器定向测试；`pnpm check`。

状态：本地接入与自动化门禁完成；2026-09-11 已在真实 Chrome 扩展中完成 xAI Device Code 登录，实时模型目录确认包含 `grok-4.6`。未发送 OA 正文做推理验收。
