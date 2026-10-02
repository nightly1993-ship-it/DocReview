# 按 Chrome 官方扩展技能审查 DocReview（2026-10-02）

依据：[Chrome「使用 AI 构建扩展」](https://developer.chrome.com/docs/extensions/ai/build-with-ai?hl=zh-CN#modern_web_guidance) 推荐的 `chrome-extensions` 技能（与 `modern-web-guidance@0.0.191` 包内容逐文件一致）、Modern Web Guidance 指南 `defer-rendering-heavy-content`，审查对象为 2.1.42 源码。只读审查，未改产品代码、未连接 OA、未调用模型。

## 已有基线（审查确认，无需改动）

- MV3 合规：无远程代码/`eval`/内联脚本，无 `web_accessible_resources`；异步 `onMessage` 均 `return true`。
- `permissions.request` 位于用户手势同步链；网络请求前复核 origin 权限并 `redirect: 'error'`。
- Device Code pending 存 `storage.session`；模型请求有限心跳，SW 内存状态仅限可丢失的端口/任务。
- MAIN↔Isolated 消息使用精确 targetOrigin；差异计算有界（≤1M 单元）且 `useMemo`。
- 检查结果（在隔离副本中重新安装 Linux 依赖运行）：lint、typecheck、105 文件 1685 项测试、`pnpm build` 及构建门禁全部通过，产物 22 文件 875.22 kB。

## 优化提升项

### P1 安全与稳定

1. **固定扩展 ID（manifest `key`）。** 当前未声明 `key`，以“加载已解压”安装时 ID 由目录路径派生：换目录即换 ID，同一资料夹下 `storage.local` 中的 Key/OAuth token、已授予的可选 origin 都随之丢失；不同机器 ID 也不同，自定义 OAuth 回调 `https://<id>.chromiumapp.org/` 无法统一（固定 ID 不会在机器间同步本地凭据）（安装文档的回退步骤要求“相同路径”正是这个原因）。建议生成一次密钥对，公钥写入 `config/manifest.ts`，私钥 `.pem` 不入库（`.gitignore` 已忽略）。注意：首次加入 `key` 时 ID 会变一次，需要重新配置凭据，属于版本范围决定。依据：技能规则 8。
2. **限制 `storage.local` 只对扩展可信上下文开放。** 默认情况下 `storage.local` 对 content script 开放，而 Key/OAuth token 存在其中；content script 与 OA 页面同进程。建议后台启动时（特性检测后）调用 `browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`，并把 `entrypoints/wps-reader.content.tsx:144` 唯一的思考档位读取改由后台在 `has-key` 响应中返回。
3. **后台消息按发送方分级校验。** `entrypoints/background.ts:555` 只传入 `tab.id`/`documentId`，13 种消息对所有扩展上下文开放：设置页专用的 `oauth`/`device-auth`/`list-models` 也可由 OA 页 content script 触发。建议：设置类要求 `!sender.tab && sender.url?.startsWith(runtime.getURL('/'))`；页面类要求 `sender.frameId === 0 && sender.origin === 'http://192.168.1.2:8089'`。改动小，与第 2 项共同封住“OA 渲染进程失陷→读 Key/发起授权”路径。

### P2 性能与体验

4. **子框架登记重试没有上限。** `wps-reader-main.content.ts:131` 每 250 ms 向 top 重发 `frame-announce`，只有收到 ack 才停止。顶层不是 OA 源（门户嵌套 OA、WPS 在其他页面打开）或注册表满额被拒时会永久重试；targetOrigin 不匹配时 Chrome 每次都会记一条控制台错误。建议：先用 `location.ancestorOrigins` 末项判断顶层源，不匹配就不登记；重试改为指数退避并设上限（如 10 秒），页面重新可见时再恢复。
5. **侧栏在所有 OA 页面加载并显示“核稿”按钮。** Isolated 脚本匹配 `http://192.168.1.2:8089/*` 全站，370 kB（gzip 117 kB，含 React）在每个 OA 顶层页解析并挂载；无编辑器的列表页也显示按钮。可选方案：检测到 WPS 帧登记或首次读取成功后再显示按钮/动态加载侧栏；或把 `matches` 收窄到公文编辑页路径（需真实 OA URL 规则）。属产品取舍，需确认。
6. **声明最低 Chrome 版本。** 静态 content script 的 `world: "MAIN"` 需 Chrome 111+；更旧的内核（常见于国产双核浏览器）会忽略该字段、把脚本跑在隔离世界，表现为“没有找到可读取的文档编辑器”而非明确报错。建议 `minimum_chrome_version: '111'`（或按实际验收版本取更高值），让旧内核在安装时就被拒绝。

### P3 细节

7. **可选 origin 只增不减。** 全仓无 `permissions.remove`：删除档案或改 baseUrl 后旧 origin 仍保持授权。建议删除/修改时计算仍需的 origin，撤销其余（固定 host_permissions 除外），并监听 `permissions.onRemoved` 刷新设置页状态。
8. **扩展重载后旧侧栏直接消失。** `ctx.onInvalidated` → `ui.remove()`（`wps-reader.content.tsx:1868`）。建议移除前显示一条不依赖扩展 API 的提示“DocReview 已更新，请刷新公文页”。
9. **长问题列表延迟渲染。** 问题卡最多 100 张且各含差异（复核更正：`requesting` 阶段只渲染进度，`ready` 后才渲染列表，流式进度不会重绘问题卡；应测首次展开、滚动、接受/忽略）。按 Modern Web Guidance `defer-rendering-heavy-content`，对首屏以外的 `.docreview-issue` 加 `content-visibility: auto` 与 `contain-intrinsic-size: auto none auto 160px`；用 DevTools MCP 性能录制对比前后再决定是否保留。
10. **进度消息定向到原文档。** `notifyTab` 回退路径 `tabs.sendMessage(tabId, message)` 可加 `{ documentId }`（已在 owner 中记录），避免同一标签页导航后把思考流发给新页面。
11. **扩展图标。** 未声明图标，工具栏显示默认字母图标；补 16/32/48/128 PNG 便于试用用户识别（技能允许省略，属体验项）。

## 不建议本轮做

- `CHROMEWEBSTORE.md`：官方页面建议用它记录权限理由和上架信息，但本项目不发布商店（`AGENTS.md` §6）。如需给信息安全部门做权限说明，可再单独生成。
- 去掉 `webNavigation`：写入/定位依赖它精确找到唯一 WPS 帧，替代方案需新增 WPS 源的隔离脚本，复杂度高于收益。

## 建议验证方式

用 DevTools MCP（`--categoryExtensions`）在测试公文页：`list_extensions` 确认版本 → `reload_extension` → 刷新页面后 `list_console_messages` 观察第 4 项的重复错误是否消失 → 对 100 条问题的合成结果做 `performance_start_trace`/`stop_trace` 对比第 9 项。真实写入、保存仍按 M4/M8 由用户在测试副本验收。

## 复核修订（2026-10-02，采纳 Codex 复核意见）

实施顺序调整为：**②③④⑩ → ⑥⑧⑪ → ⑦；⑤⑨ 先测量；① 作为一次明确的身份迁移单独安排**（含重新登录/配置与回退方案）。

- ②：`reviewResponseWatchdogMs()` 已忽略思考档位（固定 20 分钟 + 5 秒，`src/review/provider/thinking.ts:111`），直接删除内容脚本 `wps-reader.content.tsx:144` 的读取即可，不扩展 `has-key` 协议。`setAccessLevel` 在后台每次启动时调用并做特性检测；加回归检查确保内容脚本不再引用 `browser.storage`。
- ③：按“消息类型 → 允许上下文”白名单校验：`sender.id === runtime.id`；设置类匹配扩展页面精确 URL（popup/options），页面类匹配 `sender.origin`、`frameId === 0` 与 `documentId`；`onConnect` 同样校验。不以 `!sender.tab` 作为唯一依据。
- ④：源检查 + 退避之外必须有恢复入口，覆盖顶层延迟初始化和用户重新读取。**实施时改为“不永久停止”而非拉取式**：顶层不知道未登记子帧的 origin，向每个批准 origin 逐一广播本身就会产生 targetOrigin 不匹配错误，合同又禁止 `*`。因此子帧在约 10 秒快速窗口后退避到 4 秒稳定慢速、页面重新可见时重启快速窗口；顶层一就绪，最迟一个慢速周期内完成登记（2.1.43）。
- ⑩：端口表 `reviewProgressPorts` 目前按 `tabId` 保存（`background.ts:449`），需与 `tabs.sendMessage` 回退路径一起改为按 `documentId` 隔离；原文档不存在时丢弃。
- ⑤：隐藏按钮/延迟挂载不消除静态脚本解析成本；真正减负需轻量静态入口 + 后台 `scripting.executeScript({ files })` 按需注入（项目禁止 web_accessible_resources，不能用内容脚本动态 `import()`）。帧登记不能证明存在 WPS 编辑器，判断信号应来自 MAIN 世界检测到 `WPSOpenApi`。无可靠 URL 规则前不收窄匹配。
- ⑥：111 是 MAIN world 下限；最终取值按实际使用的 API 与最低版本实测确定。
- ⑦：撤销前需考虑多档案共享同源、OAuth 登录/令牌域、在途授权与档案保存失败的顺序。
- ⑧：先停用旧监听与操作，只保留静态、可关闭的刷新提示，不保留可点击写入的旧侧栏。
- ⑨：收益集中在浏览器渲染阶段，不省 React 执行与差异计算；用 DevTools MCP 实测后再决定。

## 实施进度

| 批次 | 项目 | 版本 | 状态 |
|---|---|---|---|
| 第一批 | ②存储隔离、③消息权限分级、④登记重试收敛、⑩进度按文档隔离 | 2.1.43 | 已交付，待真实公文验收（`docs/archive/tasks/security-hardening-r1.md`） |
| 第二批 | ⑥最低 Chrome 111、⑧重载后刷新提示、⑪扩展图标 | 2.1.44 | 已交付，真实 Chrome 待核对（`docs/archive/tasks/polish-r2.md`） |
| 第三批 | ⑦回收旧 origin 权限、⑨长列表延迟渲染 | 2.1.45 | 已交付（`docs/archive/tasks/remaining-r3.md`）；⑨ 实测首次展开 1098→128 ms（100 卡、4x CPU） |
| 测量后不做 | ⑤侧栏按需加载 | — | 真实 OA 页 DocReview 主线程 26 ms（4x 92 ms），收益不抵改动风险 |
| 已完成 | ①固定扩展 ID | 2.1.46 | ID 固定为 `eggpallcomdofimbkpkcfghieabkeold`，已迁移（`docs/pilot/fixed-id-migration.md`）；Key 由用户重新填写 |
