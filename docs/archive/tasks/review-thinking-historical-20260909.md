# 历史任务转存说明

2026-09-09 整理迭代基线：原活动卡已与当前主线不符，原样保留如下。本次转存不补充真实账号/思维预览验收结论。

# 核稿时显示模型思维过程

目标：AI 核稿等待期间在侧栏展示模型思维链（流式 `reasoning_content`），让用户看到进度。不改核稿 JSON 结果，不持久化思维内容。

授权：用户确认「ai核稿的时候，能让我看到思维过程吗」。

范围：
1. GLM Coding Plan SSE 读取时回调思维增量；Background 向当前 OA tab 推送 `docreview-review-thinking`（requestId + 有界 text）。
2. Isolated 仅在进行中的同 requestId 核稿展示；结束/失败/重置即丢弃。
3. 侧栏 `requesting` 下滚动展示思维预览。非流式/无思维的 Provider 仍只显示「正在请求」。
4. 不新增权限/依赖/host；不写入 storage；不把思维写入 Gateway Schema。

非目标：不改对话窗；不把思维当作核稿建议；不声称其他 Provider 也能流式展示。

允许修改：
- `src/review/auth/redirect-locked-fetch.ts`
- `src/review/gateway/model-gateway-client.ts`
- `src/review/provider/api-adapters.ts`
- `src/review/provider/deepseek-adapter.ts`
- `src/review/messages.ts`
- `src/review/background-handler.ts`
- `entrypoints/background.ts`
- `entrypoints/wps-reader.content.tsx`
- `src/review/core/review-ui.ts`
- `src/ui/Sidebar.tsx`、`src/ui/sidebar.css`
- `src/testing/review/fake-gateway-transport.ts`
- 对应 tests
- `docs/tasks/current.md`

安全不变量：思维只在页面内存；失败不换家；Key 不进 DOM。

验收：合成 SSE 含 reasoning 时 onThinking 收到文本；侧栏 requesting 展示预览；无 `[DONE]` 仍失败关闭。真机由用户重新加载扩展后试。

状态：2026-09-08 三例分诊：①写入未确认=MAIN/桥双世界验证误判（写成功被回滚）→已改为全程桥内验证+恢复也桥内确认；②source-ambiguous=原文多处出现（封面/控制页），门禁正确→提示词已要求摘录至全文唯一；③source-not-found=模型摘录与正文非逐字→提示词已要求逐字摘录。1007/1007，已 build。请重新核稿后再试这三条。
