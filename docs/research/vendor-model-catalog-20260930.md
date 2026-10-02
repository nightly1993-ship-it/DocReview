# 模型目录、厂商界面与输出预算核对

日期：2026-09-30。候选：2.1.39。结论分为官方目录核对、本机配置观察和真实账号调用；本轮没有发送核稿正文或调用付费生成接口。

## DeepSeek 截断

本机Chrome加载2.1.38时，仅白名单读取配置：当前preset-deepseek、deepseek-v4-flash、maxTokens=16384；GLM Coding Plan为131072。截图length-cap表示上游输出终止于长度限制。思考与答案共享输出预算，16K偏低是可直接修正的原因；没有保存或读到该次历史usage，不能断言各部分实际消耗。

已在Registry锁内再次核对ID、端点、协议、认证绑定、型号与旧预算，仅将当前DeepSeek预算16384改为131072；Key、型号、active ID和generation未修改。新请求可用该预算；没有自动重试。新源码另有旧16K默认值的一次性迁移，手工其他预算和自定义端点保留。注意无法区分历史16K是否手工设置，迁移后再次设16K会保留。

DeepSeek官方推荐ID是deepseek-flash，旧deepseek-v4-flash为兼容旧名。插件保留已存型号，用户点击「使用此模型」才切换，不能把Ark路由名一并替换。

## 官方目录逐家核对

以下是推荐目录，接口返回和账号实际授权仍可能不同。链接在核对当日访问；不依赖模型自述。

| 厂商/方式 | 核对后的推荐ID或处理 | 来源 |
| --- | --- | --- |
| OpenAI API | gpt-6-luna/sol/astra；gpt-5.6-luna/terra/sol；gpt-5.4-mini | [官方模型目录](https://developers.openai.com/api/docs/models/all) |
| ChatGPT订阅 | 保留此前账号参考目录，明确标为历史参考；连接后刷新结果优先 | [Codex模型入口](https://developers.openai.com/codex/models)；未把API目录当成订阅授权 |
| Anthropic | claude-sonnet-5-5、claude-opus-5-5、claude-fable-5-1、claude-haiku-4-5 | [模型目录](https://platform.claude.com/docs/en/models/overview) |
| Gemini | gemini-3.8-flash、gemini-3.5-flash-lite、gemini-3.1-pro-preview；2.5标为旧账号 | [官方目录](https://ai.google.dev/gemini-api/docs/models) |
| DeepSeek | deepseek-flash、deepseek-v4-pro；旧Flash仅保留已存配置 | [模型与参数](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) |
| xAI API/订阅 | grok-4.7；订阅资格不等于接口授权 | [官方目录](https://docs.x.ai/developers/models) |
| 方舟API | doubao-seed-2-1-pro-260628 | [认证与调用示例](https://docs.volcengine.com/docs/ark/base-url-and-authentication?lang=en) |
| 方舟Agent Plan | doubao-seed-2.1-pro/lite、doubao-seed-evolving、doubao-seed-2.0-mini、deepseek-v4.1-flash、deepseek-v4-pro、glm-5.3/5.3-flash/latest、minimax-m3、kimi-k3、kimi-k2.7-code、ark-code-latest | [官方套餐文档](https://docs.volcengine.com/docs/ark/agent-plan-personal-zcode?lang=zh)，浏览器读取公开页面折叠示例；不能使用普通API的ID规则 |
| Kimi | kimi-k3、kimi-k2.7-code/highspeed、kimi-k2.6；kimi-k2.5及moonshot-v1提示已下线 | [模型目录](https://platform.kimi.com/docs/models) |
| GLM API | glm-5.3-flash、glm-5.3、glm-5.2 | [模型概览](https://docs.bigmodel.cn/cn/guide/start/model-overview) |
| GLM Coding Plan | 保留glm-5.3、glm-5.3-flash专属端点 | 既有已核对接入配置；不扩展新认证 |
| MiniMax | MiniMax-M3、MiniMax-M2.7、MiniMax-M2.7-highspeed；排除仅Token Plan的M3.1 Flash Preview | [官方模型说明](https://platform.minimax.io/docs/guides/models-intro.md) |
| OpenRouter | openai/gpt-6-luna、anthropic/claude-sonnet-5.5、deepseek/deepseek-v4.1-flash、google/gemini-3.8-flash | [公开模型接口](https://openrouter.ai/api/v1/models)，核对时464项；不等同账号授权 |
| 自定义/本地 | 保留示例、手工ID和端点 | 无可统一核实的厂商目录，UI明确为示例 |

## 预算与协议

默认值是插件为核稿留出的预算，不保证用尽，也不保证所有文章不会截断。实际服务限制还包括上下文、账号和接口约束。

| 型号/接入 | 新预置预算 | 已核实硬上限/说明 |
| --- | ---: | --- |
| DeepSeek Flash / Pro | 131072 | 393216 |
| OpenAI API目录内型号 | 65536 | 128000 |
| GLM API / Coding Plan目录内型号 | 131072 | 131072 |
| Claude / Gemini | 32768 | 未在本轮写入统一硬上限 |
| Kimi K3 | 131072 | 1048576；插件Profile总上限仍1000000 |
| Kimi其他推荐型号 | 32768 | 不推断统一硬上限 |
| MiniMax M3 | 131072 | 524288 |
| MiniMax M2.7 / Highspeed | 65536 | 204800 |
| 方舟Agent Plan | 按型号32768–131072 | 按官方套餐示例分别记录，不套直接厂商的上限 |
| xAI、方舟API、OpenRouter | 32768 | 不推断统一硬上限 |
| ChatGPT订阅 | 服务管理 | Codex适配器不发送该预算，UI不显示无效设置 |

[Kimi参数](https://platform.kimi.com/docs/api/chat.md)及[MiniMax兼容接口](https://platform.minimax.io/docs/api-reference/text-chat-openai.md)推荐max_completion_tokens，已采用并开启现有SSE接收，Kimi省略温度。其他自定义兼容设置仍由用户保留。

[Claude思考配置表](https://platform.claude.com/docs/en/build-with-claude/thinking)明确最新三个型号拒绝manual budget。预置采用adaptive；none/minimal请求low、xhigh/max请求high，其余保留公共支持档位；设置页说明此模式不保证关闭思考。Haiku4.5保留旧manual模式及答案预留。

## 界面与目录容量

- 17种既有接入方式合为11张厂商/服务卡；相同厂商切换订阅/API只改变展示。
- 明确当前连接、待选请求ID、目录来源及刷新状态；只有「使用此模型」更新实际请求配置。
- 增加厂商/推荐模型搜索、只看已连接、手工ID和旧名提示。本地Logo来自LobeHub Icons，MIT版权随包，无远程加载。
- 发现结果最多512项、ID/标签128字符，GET响应4MiB；POST仍1MiB、SSE既有上限不变。Google/Anthropic扩展首批数量；暂不遍历分页，不声称列表完整。
- Popup按epoch和请求序号拒绝迟到结果，单卡刷新只请求该连接；保留后台凭据变化校验。原始目录响应不持久化。

## 检查与交付

- 定向Provider/传输289项；全量94文件1635项、lint、typecheck全部通过。
- Playwright干净Chrome运行实际VendorCatalog组件及样式：11卡、Logo加载、接入方式/模型浏览不写配置、显式应用才回调、搜索、已连接筛选、380px无横向溢出，页面错误0。桌面及窄窗截图均目视检查。这是组件交互验证，未代替扩展真实账号验收。
- pnpm build通过，.output/chrome-mv3：2.1.39、19文件、847.14kB；MV3内容脚本、权限、随包资产及生产JSX检查通过。
- 旧包备份：.output/backups/chrome-mv3-2.1.38-before-vendor-ui-20260930。
- 用户在扩展页重载DocReview，再刷新公文页；确认2.1.39，检查厂商卡片、连接/目录、显式选择deepseek-flash、输出预算与核稿结果。各厂商真实生成及订阅账号权限仍需真实账号验收。代理未保存OA、未自动重试核稿、未重载用户扩展。
