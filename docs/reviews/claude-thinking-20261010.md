# Claude 代理思考强度与设置核对（2.1.58）

## 根因与设置

用户截图及扩展存储元数据一致：本地接入已选 `claude-opus-5-5`、总思考设置 max，但初始预设为 `thinkingFormat: none`，UI 因而禁用强度且请求不带思考参数。设置入口不检查凭据是否已保存，仍显示“请输入 API Key”。这两项是扩展缺陷。

真实扩展已保存本地密钥并授予 `http://127.0.0.1:8317/*`，后台目录 GET 成功返回 19 个 Claude 型号，含当前型号。未输出密钥、token 或其他应用凭据。

| 设置 | 核对结果 |
|---|---|
| 模型 | claude-opus-5-5，请求与实际返回一致 |
| 协议、认证 | openai-completions、API Key / Bearer；这里的 Key 是本地代理访问密钥 |
| 地址、路径 | http://127.0.0.1:8317/v1 + /chat/completions |
| 思考格式 | 从 none 修为 claude-proxy；低、中、高、最强四档 |
| 输出长度参数 | 保留“按思考格式选择”，实际发送 max_tokens |
| JSON、温度 | 均关闭，保留现有适配设置 |
| 流式 | 默认（本路径非流式）；合成实测通过，长稿耗时仍需观察 |
| 输出上限 | 32768 合法，保留用户值；思考与回答共用，不是每次固定消耗。Opus/Sonnet 5.5 的本地目录补充 128000 上限 |
| 密钥提示 | 已保存则明确可留空保留；不再要求重新输入 |

## 官方与代理依据

[Anthropic Effort](https://platform.claude.com/docs/en/build-with-claude/effort)描述 Opus 5.5 原生 low/medium/high/xhigh/max，默认 medium，自适应思考不能关闭；高强度需要给思考和回答留足输出空间。

当前安装的 [CLIProxyAPI v8.0.23 模型定义](https://github.com/router-for-me/CLIProxyAPI/blob/v8.0.23/internal/registry/models/models.json)声明上述模型的 effort 能力；[Chat Completions → Claude 转换器](https://github.com/router-for-me/CLIProxyAPI/blob/v8.0.23/internal/translator/claude/openai/chat-completions/claude_openai_request.go)将 reasoning_effort 变成 adaptive thinking 和 output_config.effort，并接受 max_tokens / max_completion_tokens。

转换器调用的 [MapToClaudeEffort](https://github.com/router-for-me/CLIProxyAPI/blob/v8.0.23/internal/thinking/convert.go)在模型支持 max 时把 xhigh/max 都转成 max；因此这个代理路径只能可靠呈现四个独立档位。这里不增加模型 ID 后缀、不修改代理、不伪造第五档。原有通用 OpenAI 格式会把 xhigh/max 保守压到 high，也不能直接拿来代替专用代理格式。

## 实现边界

- 专用格式在核稿和对话发送相同的 effort。已知型号列表按已核对的代理自适应元数据精确匹配；未知、旧型号只显示服务默认，不假设支持。
- none/minimal 在已核实的代理自适应型号映射 low；xhigh 映射 max。UI 显示实际映射；服务默认与关闭思考不混写。
- 旧 preset-claude-local 的 none 通过一次性 marker 迁移；严格解析仍限制 loopback/Completions/Bearer。不改密钥、generation、地址/端口、型号、预算或兼容项，不重写自定义档案或后续明确设置。
- 这次没有更换 Provider、模型、代理版本或登录方式，没有增加权限和依赖，没有操作 OA。

## 验证

- 真实订阅：使用仓库实际 Adapter，给 `claude-opus-5-5` 逐档发送合成短句；low/medium/high/max 均 HTTP 200，返回指定标记、finish_reason stop、型号一致，max_tokens 均 32768；耗时分别 1.463 / 1.337 / 1.383 / 1.830 秒。该短句验证参数接受和完整响应，不证明长文质量、思考用量或固定延迟。原始响应不落盘。
- lint、typecheck；Vitest **125 文件 / 1949 项**通过。新增核稿/对话参数一致、有效档位、未知型号、兼容参数保持、精确迁移/不重迁与凭据保持、已保存密钥提示回归。
- 隔离 Chrome 使用假密钥、禁止外部请求，加载实际 2.1.58 构建：旧 none 档案自动升级；下拉启用且只有四档；低与最强均能保存；密钥输入框空白且显示已保存，无错误要求输入 API Key。截图已目视检查，页面错误 0；既有宽度/缩放、图标、工具栏弹窗检查亦通过。脚本为 `scripts/browser-regression.mjs`，图片在 `.output/ui-regression/claude-settings.png`（合成配置）。
- `pnpm --config.verifyDepsBeforeRun=false build` 通过：26 文件，976.46 kB，manifest 2.1.58；构建门禁、固定 ID、权限检查通过。
- 回退包 `.output/backups/chrome-mv3-2.1.57-before-claude-thinking-20261010`；实际 diff 已检查，上一轮未提交变更保留。

用户下一步：重载扩展并重新打开设置，确认思考格式与四档选项；原本已保存的 max 显示为最强，不需重填密钥。刷新测试公文页后验收。未代用户重载扩展或保存公文。
