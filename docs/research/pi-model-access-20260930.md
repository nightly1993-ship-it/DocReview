# Pi AI 接入设计应用记录（2.1.38）

## 依据与选择

按用户提供的 [Pi AI README](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md) 核对统一协议、Provider/模型目录、显式兼容参数、思考选项和完成原因。沿用仓库现有 Catalog → Profile → Adapter → Auth Driver → Background 分层，将适合浏览器扩展的部分落实到现有实现。没有新增生产依赖、供应商、登录域或权限。

OpenRouter 的独立 reasoning 参数另参照[官方 reasoning tokens 文档](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)。文档和模型能力会变化，下面记录的是本轮实际实现范围。

## 落地内容

| Pi 中的设计 | 插件实现 | 用户收益 |
|---|---|---|
| API 与供应商分开 | 保留五类协议适配和独立认证驱动 | 同协议接口共享核稿、对话与错误校验 |
| 显式兼容能力 | 有界 compat：输出 token 字段、JSON 模式、温度、SSE | 自定义网关拒绝某参数时可在设置调整 |
| 模型目录承载差异 | CatalogModel 可覆盖 compat，按实际协议保留 | 不必为单个型号新增驱动 |
| 统一思考入口、分协议转换 | 补齐 OpenAI Completions 与 OpenRouter 参数 | 思考设置实际进入对应请求 |
| 动态模型目录 | 已连接档案派生同源模型列表，保留订阅专用路径 | 减少手工查找/填写模型 ID |
| 正常结束与未完成分开 | 校验 stop/status/stop_reason/finishReason | 截断的合法 JSON 不再被误判为完整结果 |
| 文本与思考分开 | 移除 reasoning_content 答案后备 | 避免思考过程进入核稿答案或对话 |

Responses 请求同时显式设置 store=false。该参数用于请求服务商不保存响应对象，不代表对其所有日志或数据保留政策作承诺。

## 使用与兼容

- 重载扩展后，在「模型设置」选择自定义/聚合接口；Chat Completions 显示「兼容接口选项」。原配置可继续使用，修改兼容项不删除 Key。
- 关闭 JSON 模式只取消接口的 response_format 参数，核稿仍要求 JSON 并进行原有 Schema 校验。
- GLM/官方 DeepSeek 保留必要的流式路径；其他 Completions 可显式开启 SSE，沿用现有接收预算、超时及完成校验。
- OpenAI Completions 的 openai 思考格式缺省使用 max_completion_tokens，不发送 temperature；xhigh/max 映射 high。none 省略 reasoning_effort，不保证关闭服务商默认思考。
- OpenRouter 新目录档案使用 openrouter 思考格式，已有档案可在设置显式修改。reasoning.effort/关闭思考是否可用取决于所选型号；本轮不解析每个模型的动态思考能力。
- 模型发现仅在已连接档案的既有源发送 GET，不发送公文。返回只保留有界 ID/标签供用户显式选择；缺少权限、不支持列表或请求失败时保留静态目录。未知路径不猜测，不新增自动重试。
- 常规 API 读取第一页、去重并显示最多32个型号；当前型号优先，已知非文本模型被过滤。该列表不保证穷尽，仍可手工填 ID。Google 必须声明 generateContent 能力。
- 显式未完成/错误状态被拒绝；缺少结束元数据的旧兼容接口继续使用现有内容/Schema 校验。

## 安全与回归证据

- compat 严格检查字段、类型、属性描述符及适用协议，拒绝任意 URL/header/载荷覆写；旧档案无需存储迁移。
- 模型发现复用 exact-origin 权限、redirect:error 和有界响应；网络前后验证凭据绑定、generation和值。Popup 配置变化后丢弃旧结果，列表与响应不持久化。
- 新增38项回归：协议参数、思考映射、模型目录、终止状态、凭据变更竞态及编辑兼容项保留 Key。全量92文件1617项、lint、typecheck通过。
- 构建最初因 version_name 未同步被发布包门禁拦截；同步为2.1.38后 pnpm build通过，18文件823.80kB。门禁继续保留。
- 2.1.37构建已备份至 `.output/backups/chrome-mv3-2.1.37-before-pi-models-20260930`。新产物在 `.output/chrome-mv3`。
- Chrome只读检查仍加载2.1.36。没有重载用户扩展，没有调用真实模型做公文测试，没有修改/保存OA。

## 待真实环境验收

用户在Chrome扩展管理页重新加载DocReview，刷新公文页并确认2.1.38；检查原账号仍连接，模型选择显示动态或静态来源，用测试文字分别验证常用模型的核稿与对话。自定义接口可按服务商要求验证兼容选项。真实账号发现结果、各模型思考档位及延迟本轮未逐家验证；不宣称已实现Pi全部功能或支持所有服务商。
