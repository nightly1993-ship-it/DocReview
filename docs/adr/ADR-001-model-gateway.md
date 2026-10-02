# ADR-001：浏览器原生 Model Registry

- **状态**：Accepted；M6 产品方案已批准并实现，GLM Coding Plan 连接器待真实账号验收
- **何时读取**：模型、Provider、API、OAuth/Device Code、凭据、网络载荷

## 决策

```text
Review / Chat → Model Catalog → Provider Profile → API Adapter → Auth Driver → Background fetch
```

1. 不把 Pi `ModelRuntime` 嵌入 MV3；只参考其分层与获许可实现。
2. 模型是数据，不是 Driver。新增同协议模型优先更新目录。
3. API Adapter 按协议族复用：Chat Completions、Responses、Codex SSE Responses、Anthropic Messages、Google GenerateContent。
4. Auth Driver 按认证族复用：API Key（含 GLM Coding Plan 套餐专属 Key）、通用 PKCE、OpenAI Codex Device Code、xAI RFC 8628 Device Code、Agent Plan 专属 Key。
5. Profile 不含凭据；Key/token 只存 `storage.local`，Device pending 只存 `storage.session`，禁止 sync。
6. 凭据绑定 Profile/auth fingerprint + generation；Popup/Background 使用同源 Web Locks。login/refresh/clear 的迟到结果失败关闭。
7. 用户显式选择模型；Provider 失败不得静默换家。
8. endpoint/authorize/token/device origin 逐 origin 请求 optional 权限，Background 发请求前复核；含正文/凭据/code/verifier/device code 的 POST 均 `redirect:error`。
9. 不发送 OA URL、document/session/frame id 或 fingerprint；不持久化正文、对话或模型原始响应。
10. 不读取浏览器 Cookie；订阅连接器只能使用获批的公开/参考授权流。

## 2.1.38：参考 Pi AI 的兼容能力

保持现有分层与依赖。Profile/Catalog 可声明有界的 Chat Completions 兼容项：输出 token 字段、JSON 模式、温度和可选 SSE；不得声明任意请求字段、URL 或 header。兼容项不属于认证绑定，编辑它们不会删除 Key。

已有凭据的模型发现扩展到已配置的标准协议路径。后台派生同源 `/models`，复核权限、凭据绑定和 generation，禁止重定向；结果只在 Popup 内存用于选项，不自动切换型号。订阅专用路径仍独立处理，未知路径不猜测。

响应适配层检查明确的未完成/截断/过滤/错误状态，不把思考字段作为答案；兼容端点未提供结束字段时仍走现有内容和 Schema 检查。设计对应及限制见 `docs/research/pi-model-access-20260930.md`。

## 订阅连接器

- **ChatGPT Plus/Pro**：使用获批 `auth.openai.com` Codex Device Code 常量和 `chatgpt.com/backend-api/codex/responses`；access JWT 必须安全提取 `chatgpt_account_id`，请求发送对应 account header。标记实验性。
- **SuperGrok/X Premium**：用户补充批准 `https://auth.x.ai/*` 及 Pi 参考 client/scope/device/token 常量；API 使用 `https://api.x.ai/v1` Responses/Completions，`grok-4.7` 预置走 `/responses`。标记实验性。
- **官方 DeepSeek**：Chat Completions 在已配置官方 Base URL（`https://api.deepseek.com` 或其 `/v1`）且 thinkingFormat 为 deepseek 时使用有界 SSE；thinking.type 与顶层 reasoning_effort 分开发送，复用现有进度/超时/完整响应门禁。不影响其他兼容端点及 GLM 的独立参数映射；每次请求的 Profile/凭据和流状态隔离。
- **GLM Coding Plan**：使用套餐专属 Key，经现有 API Key/Bearer Driver 与 OpenAI Chat Completions Adapter 固定调用 `https://open.bigmodel.cn/api/coding/paas/v4/chat/completions`（`stream: true`，因非流式 + max 思考无法结束）；默认 `glm-5.3`，可显式选择 `glm-5.3-flash`。请求发送 `thinking: { type: "enabled", clear_thinking: false }`，七档本地思考级别必须显式映射为 `reasoning_effort`：`none/minimal/low → low`、`medium/high → high`、`xhigh/max → max`，不得发送 `thinking.type: disabled`，不得因省略字段而落入服务端默认档位。不回退到智谱普通 API、其他模型或 Provider；待真实账号验收。
- **火山方舟 Agent Plan**：使用 `api/plan/v3` 套餐专属 Key，普通方舟 Key 不适用；静态模型目录可选择 Responses/Completions并允许用户手工调整模型 ID。

## 边界

- “通用”不表示一个 OAuth 表单覆盖全部厂家；特殊认证只新增 Auth Driver，不改核稿/对话逻辑。
- 会员订阅不自动等于公开 API 权限；各订阅连接器只能按自身端点和凭据边界调用，未完成真实账号验收的连接器不得称为已验证。
- 不支持未知私有 RPC、Cookie 导入、多 Provider 自动回退或长文自动分段。
- M3a Gateway 仍是隔离 Spike，不是产品安装前提。

## 后果

接入页与模型增长主要由数据驱动；凭据和网络边界集中在少数 Driver/transport 中，可用 fixture 与存储/竞态单测验证。供应商条款和服务端变化仍需用户以真实账号逐项验收，不能由自动化替代。


## 2.1.42 在途合并与本地缓存

- 相同 Provider、认证绑定与 generation 的 OAuth 刷新共享一个在途 Promise；完成即移除，清除/登录/绑定变化仍由存储代际守卫决定。模型请求前重新读取当前凭据，不能使用已被清除或替换的刷新结果。
- ProviderStore 合并同一实例的初始化和迁移；失败可再次执行，相关 storage 变化使初始化失效。设置页以两次批量存储读取生成仅含档案、选择和连接代际的快照，不将凭据交给 UI 状态；发送请求仍采用实时凭据复核。
- 模型目录仅在设置页面内存缓存，以认证绑定、协议路径、凭据代际为键；成功 5 分钟、失败 30 秒，有显式刷新入口。同一档案的在途请求合并，全局最多 2 个；仅失效受影响档案，迟到结果不接纳。切换型号不使其他厂商目录失效。
- Codex SSE 与 Completions 共用有界流传输，丢弃协议与思考事件，仅保留有界答案、型号和数值用量。要求完成事件；截断、失败、畸形流不能仅凭 DONE 成功。进度首条答案立即发送，其余按 250ms 节流。
