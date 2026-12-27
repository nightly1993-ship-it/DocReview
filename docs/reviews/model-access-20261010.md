# 2.1.57 模型接入核查与交付（2026-10-10）

范围：OpenAI 目录更新、各厂商手动刷新、Claude Pro 本地订阅接入。保留上一轮 2.1.56 的审查修复；没有操作 OA 正文、写入、保存或发布。

## OpenAI 根因与浏览器证据

旧版按钮实际发出了请求，HTTP 200 返回 8 项，与用户截图一致。问题是目录地址固定携带 `client_version=0.0.0`，账号端按版本筛选导致新型号缺失；旧解析还显示了 `visibility: hide` 的内部型号。删除版本参数会返回 400，不能简单删参数。

同一账号改用实际扩展版本后，目录返回 11 项，过滤隐藏项后为 7 项：`gpt-6.1-sol`、`gpt-6-astra`、`gpt-6-sol`、`gpt-6-luna`、`gpt-5.6-sol`、`gpt-5.6-terra`、`gpt-5.6-luna`。这属于当前账号实测，不推断所有账号资格。

2.1.57 用 `runtime.getManifest().version` 构造请求，保留服务端顺序，只显示可见项。浏览器确认已加载 2.1.57，扩展消息返回上述 7 项；点击设置页更新按钮后显示「已核对，列表无变化 · 7 个型号」，原选 `gpt-5.6-sol` 未被自动替换。

[新版 SIWC 模型与推理文档](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)描述 `api.openai.com/v1/models`；[其认证流程](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)使用新的客户端注册、scope/resource 和 loopback PKCE 流程。本项目已批准的旧 Codex device 客户端与 scope 不同，本次不把旧 token 直接发往新地址。新版认证迁移不是修复目录版本参数的前提。

## 各厂商目录核对

共同规则：用户主动更新跳过应用与 HTTP 缓存；不携带浏览器 cookie，不跟随重定向，仅访问已配置且授权的相同 origin；OAuth 先刷新对应档案的过期凭据。分页有总时限/页数/数量上限。失败区分登录、权限、端点不支持、限流、服务故障和网络问题；不显示上游原始错误，保留同账号上次成功目录，无成功记录才显示内置参考。

| 接入 | 目录路线与官方依据 | 本轮验证范围 |
|---|---|---|
| OpenAI API Key | [`GET /v1/models`](https://developers.openai.com/api/reference/resources/models/methods/list) | 路由、解析、状态码回归；无本次 API Key 实测 |
| ChatGPT 订阅 | 已批准 Codex 账号目录，附实际客户端版本 | 真实账号 GET、设置页更新及无变化提示通过 |
| Anthropic API | [`GET /v1/models?limit=1000`](https://platform.claude.com/docs/en/api/models/list)，`after_id` 分页 | 路由、分页和解析回归；无 API Key 实测 |
| Gemini | [`GET /v1beta/models?pageSize=1000`](https://ai.google.dev/api/models)，`pageToken` 分页，筛选 `generateContent` | 路由、分页、能力筛选回归；无账号实测 |
| DeepSeek | [`GET /models`](https://api-docs.deepseek.com/api/list-models/) | 真实账号 GET 返回 `deepseek-flash`、`deepseek-v4-pro` |
| xAI / Grok | [`GET /v1/models`](https://docs.x.ai/developers/rest-api-reference/inference/models) | 路由、文本型号筛选和 OAuth 回归；本次无可用连接实测 |
| Kimi | [`GET /v1/models`](https://platform.kimi.com/docs/api/list-models) | 路由、兼容解析回归；无账号实测 |
| MiniMax | [`GET /v1/models`](https://platform.minimax.io/docs/api-reference/models/openai/list-models) | 路由、兼容解析回归；无账号实测 |
| OpenRouter | [`GET /api/v1/models`](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)，按输出模态筛选 | 路由、输出模态筛选回归；无本次账号实测 |
| GLM / Coding Plan | [官方模型说明](https://docs.bigmodel.cn/cn/guide/start/model-overview)未核实公开 List Models 合约；保留同源兼容 `/models` 探测 | 当前存有档案但无有效凭据；不能声称官方目录接口或账号可用性已验证，失败可手填型号 |
| 方舟 / Agent Plan | [官方套餐说明](https://docs.volcengine.com/docs/ark/agent-plan-personal-zcode?lang=zh)不等于目录 API 合约；保留已配置 API 路径派生的同源 `/models` 探测 | 未核实官方目录合约及本次账号可用性；端点不支持时明确提示并允许手填 |
| Claude Pro / Max | 本机 CLIProxyAPI 的 `/v1/models` 与 `/v1/chat/completions` | 用户新登录账号、真实合成对话/核稿成功；扩展填写本地密钥/授予权限待用户操作 |
| 自定义 / 本地兼容 | 由所选协议和已保存接口派生同源 `/models` | 合成真实 HTTP 服务测试通过；不保证任意兼容服务都实现目录 |

模型列表表示服务报告的目录，不等于逐型号推理验收。没有凭据的厂商只验证协议与回归，不能写成真实账号测试通过。

## Claude Pro 接入与实际调用

用户接受本地服务，并明确批准安装 CLIProxyAPI v8.0.23。CC Switch 主项目的本地路由/聚合说明排除 Claude 官方订阅；采用支持 Claude OAuth 的 CLIProxyAPI。源码日志审查、固定版本校验、配置及后续使用见 [本地接入说明](../pilot/claude-local-proxy.md)。扩展未引入第三方 npm 包或新增 manifest 权限。

服务仅监听 `127.0.0.1:8317`，配置和 OAuth 在仓库外私有目录。扩展使用单独的本地访问密钥；代理配置关闭正文/响应日志、控制面板、远程管理、重试和提示词替换，且只保存一个 Claude 账号。以 `--local-model` 启动，目录来自版本内置元数据。启动进程使用 umask 077，标准输出/错误丢弃，未设置开机启动。

真实合成测试：

- `claude-sonnet-5-5` 对话 HTTP 200，1.53 秒，finish_reason `stop`，精确返回预期标记；用量 36 输入 / 11 输出 tokens。
- 通过仓库实际 API Adapter 构造核稿请求，HTTP 200，2.11 秒；提取 schemaVersion 1、1 条建议，必需字符串字段齐全；请求/响应型号一致。
- 本地目录鉴权与错误密钥拒绝通过；无 logs/usage/request-logs 文件。OAuth 文件已收紧为 600，目录 700。

测试仅用合成短句，正文和模型原始响应均未写入证据文件。长文、其他型号、配额不足与真实 OA 核稿仍待使用中逐项验收。测试秒数是单次观测，不是延迟承诺。

## 自动检查与构建

- lint、TypeScript 通过；Vitest **124 文件 / 1937 项**全部通过。
- 新增目录版本/隐藏项、厂商路线、错误原因、强制刷新/列表无变化、OAuth 刷新及账号竞态、本机地址限制和端口保持回归。
- 新增本地真实 HTTP 合成测试，验证目录过滤、Bearer 鉴权、实际 adapter 核稿请求/响应与错误密钥；不依赖在线账号，不能代替上面的真实订阅实测。
- `pnpm --config.verifyDepsBeforeRun=false build` 通过，输出 `.output/chrome-mv3`：26 文件，974.07 kB；manifest 2.1.57，构建门禁及固定 ID 检查通过。
- 2.1.56 回退包：`.output/backups/chrome-mv3-2.1.56-before-model-access-20261010`。

最终实际差异已检查；上一轮 WPS/版式变更保留，未提交、推送或发布。当前浏览器已重载到 2.1.57；Claude 本地服务与账号验证已完成，扩展密钥/权限接线步骤详见本地接入说明。刷新测试公文页后再验收核稿；不执行保存或正式流转。
