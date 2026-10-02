# Task Card：M6 纯扩展多模型 / 订阅接入

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：实现完成，自动化门禁通过；ChatGPT 登录流程待用户重新测试，SuperGrok/Agent Plan 尚未真实验收
- **日期**：2026-08-27
- **用户硬约束**：插件即插即用；首批支持 ChatGPT Plus、SuperGrok、火山方舟 Agent Plan；同时保留 API Key 接入
- **研究依据**：Pi Agent（MIT）Provider/OAuth 源码、CodexBar 文档、Volcengine Ark CLI、社区 Agent Plan Provider

## 目标

```text
Model Catalog（数据）
→ Provider Profile / Preset
→ API Adapter（协议族）
→ Auth Driver（认证族）
→ redirect-locked Background fetch
```

- 分类接入页：会员订阅 / 官方 API / 聚合与自定义；
- 本地图标、连接状态、当前模型、登录/管理入口；Provider 共用图标，模型用文字徽标；
- Registry 当前模型同时服务核稿与 M5 对话，不增加厂家分支；
- 不改变 M0–M5 WPS 写入门禁。

## 已实现范围

### Model Catalog / API Key

- 官方 API：OpenAI、Anthropic、Gemini、DeepSeek、xAI、火山方舟、Kimi、GLM、MiniMax；
- 聚合/自定义：OpenRouter、OpenAI-compatible、Anthropic-compatible、本地兼容服务；
- DeepSeek 旧 `deepseekApiKey` 一次性迁移到绑定档案的 `storage.local` 凭据；
- Agent Plan 使用套餐专属 Key，UI 明示普通方舟 Key 不可用。

### API Adapter

- `openai-completions`；
- `openai-responses`；
- `openai-codex-responses`（SSE）；
- `anthropic-messages`；
- `google-generative-ai`。

xAI 公开 Responses / Chat Completions 复用 OpenAI 协议族。方舟 Agent Plan 按模型目录预置选择 Responses 或 Chat Completions；模型不是 Driver。

### Auth Driver

- API Key；
- 通用 OAuth 2.0 Authorization Code + PKCE；
- OpenAI Codex Device Code（ChatGPT Plus / Pro）；
- xAI RFC 8628 Device Code（SuperGrok / X Premium）；
- Agent Plan 专属 Key。

ChatGPT 与 SuperGrok 在真实账号验收前标记“实验性”，不声称会员必然等于 API 权限。

## 用户批准的订阅网络常量

### OpenAI Codex

- client_id：`app_EMoamEEZ73f0CkXaXp7hrann`；
- device start：`https://auth.openai.com/api/accounts/deviceauth/usercode`；
- device poll：`https://auth.openai.com/api/accounts/deviceauth/token`；
- verification：`https://auth.openai.com/codex/device`；
- token / refresh：`https://auth.openai.com/oauth/token`；
- redirect_uri：`https://auth.openai.com/deviceauth/callback`；
- API：`https://chatgpt.com/backend-api/codex/responses`；
- 真实账号首轮测试曾因 OpenAI 返回字符串 `interval` / `usercode` alias 被旧严格解析拒绝，随后因 Popup 自动开页导致设备码不可见；现已有界兼容解析，设备码显示在弹窗顶部且不自动开页。最新门禁为 50 文件 / 569 测试，定向 Fresh Reviewer `PASS`，等待用户重新测试。

### xAI

用户已补充批准新增登录 origin `https://auth.x.ai/*`，采用 Pi 参考常量：

- client_id：`b1a00492-073a-47ea-816f-4c329264a828`；
- scope：`openid profile email offline_access grok-cli:access api:access`；
- device：`https://auth.x.ai/oauth2/device/code`；
- token / refresh：`https://auth.x.ai/oauth2/token`；
- API：`https://api.x.ai/v1`。

以上供应商 origin 均不加入固定 `host_permissions`，只通过 optional HTTP(S) 能力按具体 origin 运行时申请。

## 安全不变量

- 不依赖本机 Pi/CLI/Native Host；不读取浏览器 Cookie；
- access/refresh/API Key 只存 `storage.local`，不进入 Profile、DOM、日志或 `storage.sync`；
- Device Code pending 只存 `storage.session`，完成、过期、失败或取消后清除；
- Credential 绑定 Profile/auth fingerprint + generation；Popup/Background 共用 Web Locks，迟到 login/refresh 不能复活或覆盖新凭据；
- Codex 从 access-token JWT 的批准 claim 提取 `chatgpt_account_id`，请求使用 `ChatGPT-Account-Id`；
- endpoint / authorize / token / device origin 均逐 origin 请求 optional 权限；Background 发请求前再次检查；
- 任何含正文、code、verifier、key/token 的 POST 都使用 `redirect: 'error'`；
- 不发送 OA URL、document/session/frame id 或 fingerprint；不静默切换 Provider；
- 对话不写 WPS；Background 不持久化/重放正文或写事务。

## 自动化验收

- 三个内置订阅档案和分类/卡片纯数据 seam；
- DeepSeek 旧 Key 迁移与核稿/对话回归；
- OpenAI / xAI device start、poll、token、refresh；
- Codex SSE、xAI Responses、Agent Plan Responses/Completions fixture；
- pending session 清理、JWT/account 绑定、generation/Web Locks 竞态；
- 凭据泄露、严格载荷、redirect lock、动态 origin 与 Manifest 固定权限边界。

## 非目标与真实环境验收

- 不支持私有 RPC、Cookie 导入或“任意会员自动可用”；
- 不做长文分段、多模型自动回退、正文/对话持久化；
- 代理不运行真实登录或真实供应商请求；不运行 OA 保存/提交/流程操作；
- ChatGPT Plus/Pro、SuperGrok、Agent Plan 的账号资格、条款适用性与服务端兼容性必须由用户在真实账号中逐项验收，验收前不得标记“已验证”。

## 真实账号验收清单（由用户执行）

准备：只使用不含敏感信息的测试公文或副本；确认账号和套餐允许相应用途。扩展不会替用户保存、提交或流转 OA。

### 1. 先做 DeepSeek 回归

1. 打开扩展的“模型接入”；
2. 确认 DeepSeek 显示“已连接”，并选为当前模型；
3. 在测试公文中发起一次核稿，再问一句简单的追问；
4. 预期：核稿和对话都正常，失败时不会自动换到别家模型。

### 2. ChatGPT Plus / Pro

1. 在 `chrome://extensions` 重新加载 DocReview 后打开扩展；
2. 点击 ChatGPT 卡片的“登录”；
3. 设备码会出现在弹窗**顶部**（不要发给任何人）；先点“复制设备码”，再点“打开验证页”；
4. 在 OpenAI 页面填入这 9 位代码并完成授权；
5. 回到扩展点击“检查登录”，直到显示“已连接”；
4. 选定一个 Codex 模型，在测试公文中分别试一次核稿和对话；
5. 预期：页面仍标“实验性”；失败时显示错误，不自动切换 Provider。

### 3. SuperGrok / X Premium

按 ChatGPT 的相同步骤操作，但在 xAI 页面完成设备码授权。完成后分别测试一次核稿和对话；页面在验收前仍应显示“实验性”。

### 4. 火山方舟 Agent Plan

1. 点击 Agent Plan 卡片的“配置 Key”；
2. 输入 **Agent Plan 套餐专属 Key**，不要使用普通方舟 API Key；
3. 保存后从下拉重选当前目录型号（默认 `doubao-seed-2-1-turbo-260628`，Chat Completions）；旧 slug 不会自动替换；
4. 至少测试默认模型一次核稿和对话；若切换其他目录 id，确认请求体 `model` 与所选 id 一致。

### 5. 记录结果

只记录以下信息：Provider 名称、测试时间、模型名、登录/核稿/对话是否成功、页面显示的普通错误码。禁止记录 Key、token、设备码、公文正文或模型原始响应。

任一步骤出现账号资格、条款提示、登录域变化、接口不兼容或真实行为与本 Task Card 不一致时，立即停止并反馈；不要反复重试，也不要改用 Cookie。
