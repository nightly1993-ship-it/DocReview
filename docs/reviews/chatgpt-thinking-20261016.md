# ChatGPT 全部当前型号思考强度修复（2.1.62）

## 原因与修复

原能力层刻意排除 `openai-codex-responses`，所以设置只能显示禁用的“服务默认”；请求适配器同时 `void thinkingLevel`，即使已有 high 偏好也不发送。旧注释把 reasoning 与不支持的 JSON 格式/输出预算字段混为一谈。

新增 `codex-thinking.ts`，设置显示、核稿与对话共用精确型号映射。当前账号目录全部七个型号支持 low/medium/high/xhigh/max：GPT-6.1 Sol、GPT-6 Astra/Sol/Luna、GPT-5.6 Sol/Terra/Luna。minimal 映射 low；none 是服务默认、省略 reasoning，不发送 effort:none。未知型号不推断；不添加涉及客户端任务委托的 ultra。不改变原偏好、凭据、型号、权限或接口地址。

## 依据与现场核对

- [OpenAI reasoning 文档](https://developers.openai.com/api/docs/guides/reasoning)：通过 `reasoning.effort` 控制思考；具体档位依型号而异。订阅端点支持范围另外核对，不将公共 API 文档当成账号权限证据。
- 2026-10-16 DevTools 确认已加载 DocReview 2.1.61，当前 GPT-5.6 Sol、已保存 high。
- 使用扩展已有绑定凭据和已授权同源目录 GET，只提取当前可见型号及档位枚举；七个可见型号均声明上述五档。只读本机 Codex 型号目录的档位元数据与之相符；不读取其他客户端凭据。
- 真实合成短句请求：GPT-5.6 Sol，`reasoning.effort: high`，HTTP 200，收到 completed，返回 model 与 effort 均一致，耗时 1536ms。仅返回状态、枚举与耗时，不记录凭据、答案、思考文本或原始响应。其余型号未逐一执行真实推理，不外推为全部服务调用已验收。
- 当前真实设置页控制台无 error/warn。真实扩展仍待用户重新加载。

## 检查

- provider 定向测试：25 文件 356 项通过，含新增 18 项 Codex 回归；七个型号 × 全部七个存储偏好 × 核稿/对话校验请求与界面映射，另测未知型号、旧 none 格式与共享传输路径。
- lint、typecheck 通过。
- 实际 2.1.62 构建在隔离、禁外网的 Chrome 中通过 UI 回归：选择器可用，六个选项（服务默认加五档），high 原值保持、逐档自动保存、重开仍为 max，型号与合成凭据/generation 不变，页面错误 0。既有 Claude 和布局/弹窗回归通过。
- `pnpm --config.verifyDepsBeforeRun=false build` 通过，26 文件 967.69 kB；manifest 2.1.62，权限门禁通过。使用该参数绕过本机 pnpm 启动时自动重装依赖检查，未安装/替换依赖。
- Git 差异检查通过；仓库原有大量未提交变更，本轮只改 ChatGPT 能力/请求/提示、相关测试和发布记录。

## 用户验收

在 Chrome 扩展页重新加载 DocReview，重开完整设置并刷新公文页，确认 2.1.62。ChatGPT 各型号的设置应可选择低、中、高、极高、最强；无需重新登录，已保存 high 继续使用。实际公文效果与各档位质量/耗时由用户验收；本轮没有操作 OA 写入或保存。

回退包：`.output/backups/chrome-mv3-2.1.61-before-chatgpt-thinking-20261016`。
