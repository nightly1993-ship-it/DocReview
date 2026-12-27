# Claude Pro / Max 本地接入（2026-10-10）

状态：用户明确批准安装并启动后，CLIProxyAPI v8.0.23 已安装到 `~/.docreview-claude-proxy/`，监听 `127.0.0.1:8317`；用户完成浏览器登录，合成对话与核稿真实调用成功。已确认扩展内本地密钥保存及具体 origin 授权，目录 GET 返回 19 项，用户选择 `claude-opus-5-5`。2.1.58 已构建，修复思考强度后待用户重载。没有读取 Claude Code/浏览器其他应用的凭据。

安装包：官方 GitHub Release 的 `CLIProxyAPI_8.0.23_darwin_aarch64.tar.gz`，SHA-256 `3c056b42ec4c80d06a74d3c5abf47ae0adb06285e32f5cf31a29bdd07017feb3`，同时核对 Release digest 与 checksums；版本输出为 v8.0.23 / d318bcc3。服务使用 `--local-model`，目录来自该版本内置元数据，不自动下载公共模型元数据。要更新代理内置目录需另行更新服务版本；扩展的手动刷新只重新读取代理当前目录，不证明每个型号都拥有订阅资格。

## GitHub 结论

- [CC Switch](https://github.com/farion1231/cc-switch#local-routing--failover) 当前 README 明确排除 Claude Official 的本地路由；Aggregation 也不支持 Claude 官方订阅。其切换 Claude 官方登录/查询额度功能不等于为本扩展提供订阅 API。
- [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) 提供 Claude Code OAuth 和 OpenAI 兼容 HTTP 接口。[项目登录文档](https://help.router-for.me/configuration/provider/claude-code) 使用 `--claude-login`，回调端口 54545。这是第三方方案，不是 Anthropic 对本扩展签发的官方集成授权。
- 此轮核对发布版 v8.0.23（2026-10-09），MIT。仅参考配置与接口，扩展未导入/打包第三方代码，未增加 npm 依赖或 manifest 权限。本机辅助程序属于独立可选部署。

官方资料应分开理解：[Claude Code 认证](https://code.claude.com/docs/en/authentication)支持 Pro/Max；[订阅使用说明](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)仍描述 SDK/第三方用量可来自订阅，但[SDK 概览](https://code.claude.com/docs/en/agent-sdk/overview)保留第三方产品提供 claude.ai 登录需事先获批的限制。因此不能把开源代理的技术可行性写成官方保证；此轮没有伪造官方登录按钮或借用其他应用 token。

## 可审阅部署方案

模板：`docs/pilot/claude-local-proxy.example.yaml`。部署前核对所安装版本，换成随机本地访问密钥；真实配置及 auth 目录放到仓库外的 `~/.docreview-claude-proxy/`，目录权限 700、文件 600。扩展只保存本地访问密钥，Claude OAuth token 仅由本地服务保管。

关键依据：v8.0.23 的 [`request_logging.go`](https://github.com/router-for-me/CLIProxyAPI/blob/v8.0.23/internal/api/middleware/request_logging.go) 在 request-log 关闭时仍会为错误请求收集/暂存正文；[`server.go`](https://github.com/router-for-me/CLIProxyAPI/blob/v8.0.23/internal/api/server.go) 在 commercial-mode 开启时不挂载该中间件。因此模板同时设置 commercial-mode 与关闭日志，不能仅设置 request-log: false。禁用控制面板/管理接口、远程监听、额外重试与替换提示词；仅登录一个 Claude 账号，禁用 aliases、其他提供方和自定义转发。

网络：扩展 → `http://127.0.0.1:8317/v1` → 代理持有账号的 Anthropic 接口。授权域由所核对代理版本的 Claude OAuth 实现决定；本次用 `--local-model` 固定本地模型元数据。不得开启云端 auth 存储、远程管理、内容日志、遥测插件或转发到其他供应商。

当前服务已启动，浏览器登录已完成，无需再执行登录。电脑重启后可在终端启动服务（终端保持打开；没有安装开机启动项）：

```sh
umask 077
"$HOME/.docreview-claude-proxy/bin/cli-proxy-api" --config "$HOME/.docreview-claude-proxy/config.yaml" --local-model >/dev/null 2>&1
```

服务仅保存用户本次登录产生的凭据，未创建开机服务或修改 Claude Code/CC Switch 原配置。目录权限 700、OAuth/配置文件 600，服务以 umask 077 运行；标准输出/错误丢弃。模板关闭 request cloaking；若该配置下订阅请求被拒，显示真实错误，不能静默改成伪装模式、API 计费或其他模型。

## 扩展配置与验收

1. 已配置用户重载到 2.1.58 后打开设置，思考格式自动修复为「Claude 本地代理（四档思考）」，无需重新登录或填写密钥。首次配置才需后续密钥步骤。
2. 在 Finder 双击 `~/.docreview-claude-proxy/copy-local-key.command`（或在终端执行该文件），它仅把本地服务密钥复制到剪贴板，不打印密钥。粘贴到「本地代理访问密钥（非 Claude 密码）」。Base URL 使用 `http://127.0.0.1:8317/v1`、路径 `/chat/completions`；仅允许 loopback 地址、OpenAI Chat Completions 与 Bearer。
3. 保存并授予具体本机 origin 权限；手动更新列表。仅显示 Claude 模型。代理列表可能来自其缓存目录，不代表已经逐型号推理成功。
4. 明确选择实际返回的 model ID。先用合成短句做对话/核稿，检查返回、实际型号、取消与失败表现；同时验证错误/超时路径未创建正文或响应文件。通过后才在测试公文中验收。

本机实测（合成数据）：目录 GET 200，只有一个 Claude 凭据；`claude-sonnet-5-5` 对话返回预期标记（1.53 秒），核稿通过实际扩展适配器提取 schemaVersion 1 / 1 条建议（2.11 秒）；请求与响应 model ID 一致。未保存模型原始响应，未使用 OA 正文。检查未生成 logs/usage/request-logs 文件；错误密钥在本地鉴权阶段返回 401。自动测试另覆盖兼容接口、密钥绑定、模型选择与失败提示；本次实测不代表其他 Claude 型号、长文或额度耗尽场景均已验证。

## 2.1.58 思考强度与设置核对

Opus 5.5 的本地代理选项为低、中、高、最强；v8.0.23 代理将极高转换为最强，所以不提供重复档位。思考格式使用 claude-proxy，不选 none 或通用 openai。32768 输出上限有效，思考与回答共用；不是每次固定消耗 32768 tokens。长稿在强思考下是否足够仍取决于实际输出，长度截断时再调整预算。

保持 OpenAI Chat Completions、Bearer、`http://127.0.0.1:8317/v1`、`/chat/completions`、输出长度「按思考格式选择」（实际 max_tokens）、JSON 关闭、温度关闭、流式默认即可。四档真实短句调用均 HTTP 200，所选与返回均为 claude-opus-5-5；仅记录状态/时长，不保存正文或原始输出。

官方依据与代理转换细节见 `docs/reviews/claude-thinking-20261010.md`。模型原生能力与代理映射不同，不将 HTTP 200 当作长稿质量或耗时保证。
