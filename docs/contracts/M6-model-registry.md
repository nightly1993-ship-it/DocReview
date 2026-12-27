# Contract：M6 Model Registry

- **状态**：实现同步；自动化已覆盖，用户已确认 ChatGPT、SuperGrok、Agent Plan、DeepSeek 可连接；GLM Coding Plan 待真实账号验收
- **依据**：ADR-001、ADR-003、`PROJECT.md` 2.5、`docs/archive/tasks/M6-provider-registry.md`

## 1. 分层

2.1.12 核稿计时：Provider 通过现有后台进度通道单独发送 `docreview-review-phase`，字段严格为 requestId、phase、elapsedMs 及 type；phase 只接受 request/first-data/answer/response/parsed，毫秒数有限且不超过1300000。首数据含流式保活；答案开始取首个内容增量；非流式不虚构这两个阶段。侧栏按当前请求收集数字，另测正文/编号准备、回执等待及本地定位分组耗时，重读/会话切换清理；迟到旧请求忽略。诊断不进入 Provider 请求正文、存储或恢复逻辑，不改变超时/重试策略。

2026-09-10 用户授权的核稿编号扩展：所有 API Adapter 通过共用提示函数附加 M1 DTO 的可选编号辅助信息；只含已核对正文的行号、层级、模板和可选实际序号 label，不包含文件/列表/样式 ID。2.1.10 仅发送一份正文：有编号时以逐段 JSON 行发送原文 text 与独立 automaticNumber 字段，实际序号或“已有自动编号，具体序号未确认”随所在段落提供；不重复附加全文或编号模板。解码后的 text 是摘录/修改的唯一依据，无编号时直接发送原始正文一次。提示要求顺序通读、仅必要时回看相关片段；排序与唯一定位复核在本地执行，不要求模型反复全文检索。2.1.11 恢复编号遗漏、跳号、重号和层级检查：不得仅凭一段无序号断定缺号，但有同组相邻条目证据时仍报告疑似漏号，并说明自动编号待核对。模型可给出预期文字序号供用户核对，原文不包含辅助编号字段；已知自动编号不重复补写。本地仍独立拦截新增段首序号，不能只依赖提示词。

```text
Review / Chat
→ 当前 Provider Profile + Credential
→ Model Catalog
→ API Adapter
→ Auth Driver
→ origin-permission checked, redirect-locked fetch
```

模型是目录数据，不是 Driver。核稿/对话只按 `profile.api` 分发，不出现厂家分支，也不静默切换 Provider。

## 2. Profile / Catalog

`ProviderProfile` 保存：id、显示名、API 协议、Base URL、路径、模型、Auth Driver、Key header 风格、thinking 格式/上限及必要 OAuth 公共元数据；不得包含正文或凭据。

- API：`openai-completions | openai-responses | openai-codex-responses | anthropic-messages | google-generative-ai`；
- Auth：`api-key | oauth-pkce | openai-codex-device | xai-device | agent-plan-key`；
- Profile 严格解析；列表中任一项非法则整个列表失败关闭；
- 旧版内置 GLM Coding Plan 档案仅在 id、协议、端点、认证和模型全部精确匹配时，把 `openai-responses` + `https://open.bigmodel.cn/api/v1/responses` 升级为 `openai-completions` + `https://open.bigmodel.cn/api/coding/paas/v4/chat/completions`，并把 `thinkingFormat` 设为 `glm`。ProviderStore 把同一 Key 的旧 auth binding 改写为新 binding，不因这次端点修正清 Key。近似、自定义或普通 GLM Profile 不推断升级；
- 草稿保存与持久化读取共享同一组不变量：Google 路径必须含 `{model}`，OAuth/Device/Agent Plan 必须使用 Bearer，`maxTokens` 为 1–1,000,000 整数；
- `ProviderStore.upsert` 在任何写入前再次严格校验；绕过 UI 的非法 Profile 整体拒绝，不得修改既有目录或凭据；
- Model Catalog 可按同一 Provider/model 预置覆盖 API/path，不创建新 Adapter/Driver；
- UI 分类、卡片状态与模型选择有纯数据测试 seam；图标来自扩展包内 `provider-icons/`。

### 2.1.39 厂商目录与输出预算

- 同厂商接入方式合并为卡片；浏览方式/型号不改Registry，点击「使用此模型」才保存并切换。来源显示官方参考、历史账号参考或已从接口获取的列表，不把列表等同账号授权。
- 目录最多512项，ID/显示名最多128字符（替代旧32项/64字符）；同源GET响应最多4MiB，普通POST响应仍1MiB。Google/Anthropic请求较大首批，暂不遍历分页，不能声称穷尽目录。
- 目录刷新按页面epoch与Provider请求序号隔离；手动刷新仅该Provider；配置/凭据变化丢弃旧结果，失败显示参考目录，不替换请求型号。
- 已知型号分别设置建议输出预算与官方硬上限；所有可提交预算的接入方式可在设置修改，Codex不显示未发送的预算。Profile总上限仍1000000。
- 内置端点、已知型号且预算恰为16384的旧配置一次性升级；marker为modelOutputBudgetUpgradeV239。其他手工预算、自定义端点、Key、generation、model和active ID保持。历史16K值无法区分是否手工设置，升级后再次手工设16K不会重复升级。
- 同凭据绑定切换型号保留已有预算，按目标已核实上限收敛；未知型号不推断硬上限。新版Anthropic使用anthropic-adaptive，none/minimal映射low，xhigh/max映射high；旧Haiku仍用manual预算。Kimi/MiniMax新预置使用max_completion_tokens和SSE。
- 本地图标许可证随包，不新增供应商、权限、登录域或运行依赖。官方核对和现场观察见research/vendor-model-catalog-20260930.md。

### 2.1.38 协议兼容与模型发现

- Profile 可选 `compat`，仅 Chat Completions 接受：`maxTokensField: max_tokens | max_completion_tokens`、`jsonMode`、`temperature`、`stream`（后三者为可选 boolean）。拒绝额外字段、访问器及跨协议兼容项；旧 Profile 无需迁移。目录模型可覆盖同类元数据。切换到其他协议删除这些兼容项。
- 缺省 token 字段：思考格式为 openai 时采用 max_completion_tokens，其他格式为 max_tokens；openai 默认不发送 temperature，其他默认发送。显式选项优先。关闭 JSON 模式只省略 response_format，核稿提示和结果 Schema 校验继续生效。
- 自定义/聚合接口显示兼容选项、思考格式与预算，不因当前 none 隐藏入口；官方/订阅保留现有简化界面。stream=true 使用有界 SSE；GLM/官方 DeepSeek 保留必要 SSE，不受 false 覆盖。
- Chat Completions 的 openai 思考格式发送 reasoning_effort，xhigh/max 保守映射 high；none 不发此字段。openrouter 使用 reasoning.effort，none 使用 reasoning.enabled=false。既有存储的 OpenRouter 档案不静默改参数；可在设置显式选择 openrouter 格式。真实模型支持的档位仍由服务商决定，目录发现暂不推断思考能力。
- 发现使用已保存档案与凭据；标准 chat/completions、responses、messages、models/{model}:generateContent 路径可派生同源 models 路径，不识别的路径及带查询参数的路径跳过。仅请求第一页；过滤已知非文本型号、去重，最多512个（2.1.39由32提升），当前型号优先。Google 必须声明 generateContent 能力。未收录型号可手工填写，不保证列表穷尽。
- 网络前后复核绑定、generation和凭据值；Popup 档案/连接状态更新后丢弃旧结果。权限校验、redirect:error、响应预算沿用；发现失败退回上次保存的列表或静态选项，不尝试另一个模型或其他源；不持久化原始目录响应（2.1.69 起只保存解析后的 id/label 列表，见下）。
- 明确非正常结束状态不得作为完整核稿/对话结果；达到 token 上限统一归为 length-cap。流式响应（`openai-completions` SSE）中，内置流式预设须显式收到 `finish_reason: "stop"`，不接受仅含 `[DONE]` 的裸结束；自定义 `compat.stream: true` 兼容档案仍保留缺结束字段的旧兼容响应，并继续走完整 Schema 门禁。Completions 不回退 reasoning_content；SSE error、Codex incomplete 不因随后 DONE 而成功。Responses 请求发送 store=false，此参数不等于对服务商所有日志策略作承诺。

## 3. Credential

### 2.1.58 Claude 本地代理思考格式

- `thinkingFormat: claude-proxy` 用于 CLIProxyAPI 的 Chat Completions；已核实的自适应型号提供 low/medium/high/max，原样发送顶层 reasoning_effort，不复用通用 openai 格式的 max→high 映射。当前 v8.0.23 代理会把 xhigh 转成 max，因此本地 xhigh 也明确映射 max；none/minimal 映射 low，不能伪称已关闭 Opus 5.5 思考。
- 档位能力以精确型号白名单为准；未核实/旧型号只显示服务默认且不发送 reasoning_effort，不以名称推断支持。默认仍 max_tokens、关闭 JSON 模式和 temperature；已有兼容项优先，不改变用户预算。
- `claudeProxyThinkingUpgradeV258` 一次性将经过严格解析的 preset-claude-local / none 改为 claude-proxy；不改变其他字段、认证绑定、Key/generation 或当前选择。自定义 ID、显式其他格式和迁移后的主动 none 均保留。
- 配置提示依据当前连接元数据；已存凭据不读入输入框，不要求重新填写。保存后没有凭据时提示准确的缺失项，不声称 Key 已保存。

### storage.local

- `providerProfiles`：不含凭据；
- `activeProviderId`：用户显式选择；
- `providerSecret:{id}`：access/API Key、可选 refresh/expiry/Codex account id、auth binding、generation；
- `providerSecretGen:{id}`：单调 generation；
- 旧 `deepseekApiKey` 只迁移到 `preset-deepseek`，迁移后删除旧键。

Credential 绑定 Profile id、API/origin/path、Auth Driver、header 风格及 OAuth endpoints/client/scope fingerprint。任何绑定变化清除旧凭据。变更通过跨 Popup/Background 的 Web Locks 串行；login/refresh 必须匹配捕获的 generation，成功 login 消耗预留 generation，防止并发完成覆盖。

### storage.session

`deviceAuthPending:{profileId}` 只包含一次 Device Code 流程所需的 device/user code、验证 URL、expiry/interval、binding/generation。严格解析；完成、过期、取消、拒绝、传输或响应失败、binding/generation 变化时删除。

禁止 `storage.sync`，禁止持久化正文、对话、模型原始响应、PKCE verifier 或写事务。

## 4. Auth Driver

### API Key / Agent Plan Key

Bearer、`x-api-key`、`x-goog-api-key` 三种有界 header。GLM Coding Plan 复用 API Key/Bearer Driver，只接受其套餐专属 Key，UI 明示智谱开放平台普通 API Key 不适用；Agent Plan 只接受 Bearer 套餐专属 Key，UI 明示普通方舟 Key 不可用。火山方舟 Coding Plan（2.1.68）是独立档案 `preset-ark-coding-plan`：按官方“Coding Plan 个人版快速开始”复用 API Key/Bearer Driver，填写方舟控制台「API Key 管理」创建的方舟 API Key，UI 明示 Agent Plan 专属 Key 不能用于此套餐；认证绑定按档案区分，Key 不与“火山方舟 API”或 Agent Plan 共用。阿里云百炼 Token Plan（2026-12-14）是独立档案 `preset-bailian-token-plan`：复用 API Key/Bearer Driver，填写百炼控制台「我的订阅 → Token Plan」生成的专属 API Key（通常以 `sk-sp-` 开头），UI 明示普通按量付费 Key 或 Coding Plan Key 不能用于此套餐。

### 通用 PKCE

- S256 verifier/state；
- 授权和 token endpoint 由严格 Profile 提供；
- token exchange / refresh POST 使用 redirect lock；
- login 开始时预留 generation，完成时只能写回同一绑定/generation。

### OpenAI Codex Device Code

使用已归档 M6 Task Card 中获批的 `auth.openai.com` 常量。start/poll 为 JSON POST，授权码再以 form POST 交换 token；refresh 使用 form grant。start 响应兼容数字或十进制字符串 `interval`（0 安全归一为 1 秒）以及 `user_code` / `usercode` alias；alias 冲突、非法或超界 interval 继续失败关闭。access token 必须是 JWT，且批准 claim `https://api.openai.com/auth.chatgpt_account_id` 存在，才能保存。Codex 请求发送 Bearer + `ChatGPT-Account-Id`，不读取 Cookie。

### xAI RFC 8628

使用用户补充批准的 `auth.x.ai` device/token origin、client id 与 scopes。start 和 device grant 为 form POST；`authorization_pending` / `slow_down` 有界处理，拒绝/过期/异常均失败关闭并清 pending；refresh token 可轮换。

## 5. Network

- 固定 host 不新增供应商登录/API origin；optional HTTP(S) 只按具体 origin 运行时申请；
- Popup 在保存/登录前申请 Base API + authorize/token/device origins；Background 请求前再次 `permissions.contains`；
- 所有含正文、credential、authorization code、PKCE verifier 或 device code 的 POST 统一走 `createRedirectLockedPostJson`，固定 `redirect: 'error'`；
- Provider 响应按 `unknown` 严格解析，错误详情替换 active credential 后才可显示；
- 不把 OA URL、document/session/frame id、fingerprint 发给模型。

## 6. API Adapter

- Chat Completions、Responses、Anthropic Messages、Google GenerateContent 默认为非流式结果；GLM Coding Plan 与官方 DeepSeek（`thinkingFormat: deepseek` 且 Base URL 精确为 `https://api.deepseek.com` 或其 `/v1`）的 Chat Completions 使用 `stream: true`，边读边拼接 `delta.content`、把 `reasoning_content` 仅用于侧栏预览且不整包存入内存；累计接收上限128MiB（包含每个delta的协议开销，不整包缓存）；单条SSE行与答案缓存各不超过8Mi字符，HTTP错误预览仍仅8Ki字符，非流式上限仍1MiB；超限、响应不可读与接收中断分别提供固定原因和数值，不暴露原始异常；首次数据等待沿用思考档位预算（max/xhigh 240 秒），收到数据后空闲上限 60 秒；核稿所有档位总时限为 20 分钟（非流式核稿同为 20 分钟）；聊天保留 max/xhigh 30 分钟、其余 10 分钟，即使流仍活跃也受总时限约束；超时详情仅包含本地阶段、时限与耗时，无 `[DONE]`/`finish_reason` 则失败关闭；
- DeepSeek 思考参数为 `thinking: { type: "enabled" }` 与顶层 `reasoning_effort`；关闭思考仅发送 `thinking: { type: "disabled" }`，minimal 映射 low，其他档位使用 API 兼容值。非官方兼容端点不自动开启流式。各次请求捕获各自 Profile/凭据，切换不混用流状态；核稿遇到 `finish_reason: length` 明确报长度截断，其他非 stop 结束原因也不接受为完整核稿，即使片段已是合法 JSON。
- Codex Responses 请求自建 body：`stream:true`、`store:false`、`instructions`+`input`、`text.verbosity:"low"`，不发送 json_object / max_output_tokens。2.1.62 起当前账号目录的全部七个型号（GPT-6.1 Sol、GPT-6 Astra/Sol/Luna、GPT-5.6 Sol/Terra/Luna）按用户选择发送 `reasoning.effort: low|medium|high|xhigh|max`，minimal 映射 low；none 表示服务默认、省略 reasoning，不发送 effort:none；未知型号同样省略。界面与核稿/对话共用映射；保持原偏好与凭据，不新增客户端委托档位 ultra。header `originator: "pi"`（获批参考实现标识）+ `ChatGPT-Account-Id`；只解析 SSE `output_text`/completed answer，忽略 reasoning，错误或 malformed event 失败关闭；
- xAI 复用 Responses/Completions；SuperGrok 的 `grok-4.7` 预置使用 `https://api.x.ai/v1/responses`，请求体原样发送 `model: "grok-4.7"`，并使用 Responses 的 `input` / `max_output_tokens` / `text.format` 字段；其他模型的协议由目录项显式指定。GLM Coding Plan 复用 Chat Completions，固定 Base URL `https://open.bigmodel.cn/api/coding/paas/v4` 和路径 `/chat/completions`，`stream: true`，发送 `thinking: { type: "enabled", clear_thinking: false }` 与 `reasoning_effort`（`none/minimal/low → low`、`medium/high → high`、`xhigh/max → max`），不得发送 `thinking.type: disabled`，也不得因省略字段而落入服务端默认档位；输出预算默认 `maxTokens: 131072`（推理 token 计入 completion，16K 会让 `max` 思考吃光额度、答案为空，存储中的旧 16K 内置档案由 ProviderStore 就地升级且不动 Key）；Agent Plan 模型预置使用 Chat Completions（`openai-completions`）；
- review 输出重写不可信 requestId 后进入 M1 Schema；chat 文本有既有限长。

## 7. UI / 业务接线

- 三类卡片：会员订阅、官方 API、聚合与自定义；
- 卡片显示本地图标、连接状态、当前模型、登录/配置与管理入口；
- ChatGPT/SuperGrok 标“实验性”，GLM Coding Plan 与 Agent Plan 明示各自的套餐专属 Key；火山方舟卡片内三条入口分别标“Coding Plan”“Agent Plan”“API Key”，Coding Plan 说明需填方舟 API Key、不可填 Agent Plan 专属 Key、未做真实账号验收；
- Registry 当前模型同时用于核稿和 M5 对话；对话不能触发 WPS 写入。
- 核稿侧栏等待 Background 回执时使用“核稿总时限 20 分钟 + 5 秒”的独立看门狗；流式核稿按实际网络数据块（含 SSE 注释保活）发送节流进度，不生成虚构思考文本；每次进度更新都会重挂该看门狗为“空闲 60 秒 + 15 秒”，长而活跃的思考链不会被侧栏提前判死。看门狗超时明确提示未收到后台进度/回执；回执丢失后进入既有 `timeout` 失败态，迟到回执不得覆盖该状态。

## 8. 模型选择

- 连接后优先从同一 API origin 发现可用模型；刷新失败时保留同一缓存键（认证绑定、协议路径、凭据代际）的上次成功列表，无成功记录才显示静态参考目录；同账号刷新 token 后代际变化，旧列表随之清空（2.1.42）；
- 下拉同时显示模型名称和 id，只列入可用于核稿/对话的模型；
- 用户选中的 id 必须原样进入请求体；过期 id 失败时提示重选，不自动换型号或 Provider；
- GLM Coding Plan 默认 `glm-5.3`，也可显式选择 `glm-5.3-flash`；失败不得回退智谱普通 API；
- 火山方舟三条入口地址固定且互不替代：方舟 API `https://ark.cn-beijing.volces.com/api/v3`（按量计费，`thinkingFormat: none`）、Coding Plan `https://ark.cn-beijing.volces.com/api/coding/v3`（`thinkingFormat: deepseek`）、Agent Plan `https://ark.cn-beijing.volces.com/api/plan/v3`（`thinkingFormat: deepseek`），均为 Chat Completions `/chat/completions`、非流式。Coding Plan 默认 `doubao-seed-2.1-pro`，预置官方 2026-11-05 模型名（含由控制台选定实际模型的 `ark-code-latest`）；官方未给输出上限的型号不设上限钳制。失败不得回退方舟普通 API 或 Agent Plan；同为 `ark.cn-beijing.volces.com` 一个 exact origin，不新增 host；
- 阿里云百炼 Token Plan（2026-12-14，用户要求接入；2026-12-17 实测补强）：独立厂商卡片「阿里云 · 百炼 → Token Plan」（`preset-bailian-token-plan`，随包 MIT 图标 `provider-icons/bailian.svg`），固定华北2北京端点 `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1` + `/chat/completions`，`compat: { jsonMode: false, temperature: false, stream: true }`、`thinkingFormat: bailian`（`none` 显示「服务默认」且省略参数，`minimal` 映射 `low`，`low/medium/high/xhigh/max` 原样发送顶层 `reasoning_effort`，不发 `thinking_budget`/`enable_thinking`；`bailianThinkingUpgradeV269` 一次性无损迁移已存 `none` 档案）、`maxTokens: 32768`，默认 `qwen4-max`（官方输出上限 262,144，含思考），预置官方参考型号（含账号目录实测在线的 `glm-5.4`、`glm-5.3`、`glm-5.2`、`glm-5.1`、`glm-5`，GLM-5 系列输出上限 131,072，切换模型及一次性 `modelOutputLimitClampV269` 自动将超上限预算钳制至已知型号上限）并支持通过卡片「手动更新模型列表」请求同源 `GET /compatible-mode/v1/models` 同步当前套餐可用文本模型（自动排除图像、视频、语音、决策模型、向量/重排等非对话型号，兼容 `has_more: null`，最近一次成功列表按绑定键存入 `storage.local`）。上游返回 `max_tokens` / `max_completion_tokens` / `max_output_tokens` / `maxOutputTokens` 超出模型范围错误时，诊断分类为固定枚举 `max-tokens-range`，核稿与对话侧栏明确提示调低输出上限。仅按 exact origin 运行时申请 optional 权限，不新增固定 host；失败不得回退按量付费接口或 Coding Plan；
- 验收以实际请求的型号为准（设置中所选型号、侧栏「模型」，以及诊断信息中的 requested/served），不使用模型自述判断型号。

## 9. 不保证

- 网页会员必然拥有 API/订阅连接器权限；
- 未知私有 RPC、Cookie 登录或服务端长期不变；
- 会员资格、OAuth 流程、型号目录或供应商服务条款长期不变；
- 自动回退、长文分段、正文或对话恢复。

## 2.1.13 解析和设置补强

模型JSON尾逗号修复仅作用于字符串外的结构逗号，不得修改originalText/suggestedText/explanation中的字面逗号、括号、转义字符。响应Content-Length只用于提前拒绝，不能证明正文有界；没有可用ReadableStream时拒绝，禁止退回无界text()读取。请求结束/拒绝时清理计时器并中止剩余传输。

Popup的修改、登录、检查、清除、档位保存使用同一个页面内互斥入口；处理中重复操作不执行、不排队。存储失败后档位保留最近一次成功值，显示固定错误。初始/重新加载与Device状态结果继续受epoch约束；不改变Provider凭据绑定、授权端点或默认模型。

## 2.1.41 用量、能力和目录

- `docreview-review-usage` 仅携带 requestId 与严格白名单 usage；预算、输入/输出/思考/总 tokens 均为有界数值，结束原因是有限枚举。缺失字段显示接口未提供，不能用零代替。截断仍拒绝接受核稿结果，但保留数值证据；不增加自动重试。页面只接收当前请求的进度，不持久化。
- 设置按所选型号、API 与适配器真实映射显示思考档位。自定义协议以实际适配器优先；预算不足的 Anthropic 手动思考不展示虚假可用档位。已知目录型号不代表账号权限；未知型号明确提示未核实。旧全局偏好不在切换时静默改写。
- `options.html` 是完整设置页，工具栏弹窗保留当前接入切换和设置入口；完整页沿用 Registry、凭据和操作互斥逻辑。弹窗启动不刷新所有厂商目录。
- 普通 API 目录读取最多 4 页、512 个去重型号、总计 4 MiB、共用 30 秒截止时间。Google 使用 pageToken，Anthropic 使用 after_id，明确提供 has_more/last_id 的兼容接口使用 after；上游 URL 绝不作为下一页地址，始终从原始配置路径派生。每页检查权限和凭据代际，重复游标/异常响应失败关闭。
- 动态目录参与搜索；界面显示刷新时间、页数和达到上限提示。订阅目录保持已验证路径，不猜测分页参数。
- 2.1.69（2026-11-05 用户决定）：模型列表**只手动更新**——完整设置页打开时不再自动请求任何厂商目录，只有卡片上的「手动更新模型列表」发起请求。最近一次成功结果存入 `storage.local` 的 `providerModelLists`：每个档案只存经 `parseListModelsResponse` 同一校验的 id/label 列表（≤512 项）、页数、截断标志与更新时间，以及公开绑定键（认证绑定、聊天路径、凭据 generation；不含 Key/token）；整体最多 64 个档案。下次打开设置页先读取并显示“上次更新的列表”与更新时间；绑定键不符（断开连接、换 Key/重新登录、改端点、token 轮换导致 generation 变化）或数据不合规即删除该条，退回静态参考。手动更新失败保留上次列表。列表只供用户选择，不改变当前型号或档案。


## 2.1.42 增量响应和设置读取

- Codex 生产路径逐条消费 SSE，不再把整个事件流塞入非流式 1MiB 缓冲。累计接收上限 128MiB，单行及答案上限各 8Mi 字符，必须收到有效的 response.completed；response.incomplete/failed/error、畸形数据或完成后的答案片段失败关闭。reasoning 不作为答案，也不累积存储。
- Completions/Codex 进度首条答案立即通知，其余通知间隔至少 250ms；阶段通知仍每阶段一次，用量只输出白名单数值。
- 设置快照不是认证依据，只输出 Profile、active 与连接 generation；生产 storage 支持批量 get。迁移在同一 Store 实例内合并，相关 storage 变化后重做。真正发送前的凭据与权限复核保留。
- OAuth 同绑定、同 generation 的刷新合并为一个在途操作，成功/失败后均清理；clear/login 胜过迟到结果。
- 目录在设置页内存缓存：成功 5 分钟、失败 30 秒、并发最多 2 个、同档案合并在途请求；显式刷新忽略 TTL。绑定/路径/凭据变化只清除该档案；选择型号不清全部目录。不持久化凭据快照；目录持久化规则见上文 2.1.69 条。
- 有限模型任务协议与取消见 ADR-003。此机制不新增自动重试，不改变 WPS 写入或保存。

## 2.1.57 手动目录更新与 Claude 本地接入

- Codex 目录 client_version 使用 manifest 真实版本；不再固定为 0.0.0；显式隐藏型号不展示，服务端顺序保留。已保存型号即使不在列表中仍保留，不自动迁移。
- 全厂商展示手动更新入口，连接后可用；手动更新绕过 TTL 和 HTTP 缓存；明确显示成功/列表未变及上次成功时间，失败仅显示白名单原因（401/403/404/405/429/5xx、网络、格式、空目录、凭据/权限）。上游原始错误不进入 UI。
- 模型发现为目标档案刷新 OAuth；后台成功回包附带实际请求所用的非敏感凭据代次 `credentialGeneration`。凭据旋转后，设置页同时核对接入绑定、路径和当前代次才展示和保存目录，迟到或无法核对的结果丢弃。分页、大小、权限和 generation 门禁不变。
- Claude Pro/Max 本地接入是显式配置的第三方代理，允许本机 HTTP/HTTPS loopback，固定 Chat Completions + Bearer；代理访问密钥与真实 Claude OAuth 分离。代理配置/部署已由用户授权，真实账号验收单独记录。运行指南见 `docs/pilot/claude-local-proxy.md`。
