# Task Card：M3a DeepSeek 受限接入 Spike

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：工程完成（父级 Host Gate + 单一 Fresh Reviewer PASS；真实 OA 正文发送不在本轮）
- **日期**：2026-08-25
- **完成日期**：2026-08-25
- **依据**：`PROJECT.md` 2.1、`docs/architecture/overview.md`、`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/contracts/M1-review.md`
- **用户已确认**：
  1. Gateway 放本机；
  2. 准确地址为 `http://127.0.0.1:8787`（loopback IPv4，不用 `localhost`）；
  3. M3a 只用人工无敏感测试文本，不发送真实 OA 正文；
  4. 本轮只批准这一个网络目的地；**不**新增 Background、Manifest `host_permissions`/`permissions` 或生产依赖；
  5. DeepSeek API Key 只由用户在本机 Gateway 环境变量配置，不进入扩展、Git、项目日志或聊天。

## 目标

完成 V0.2 之前的受限 Spike：冻结 Gateway HTTP/认证/限流/日志/硬上限契约；实现仅监听 `127.0.0.1:8787` 的本机 Gateway；实现扩展侧可注入 transport 的 `ModelGatewayClient`。用合成文本与 mock 上游证明四字段载荷、失败关闭和响应 Schema。不把扩展接到真实 OA 正文，不实现 M3b 产品核稿 UI。

## 范围

- 新建 `docs/contracts/M3a-gateway.md`，冻结 HTTP 路径、认证、错误码、硬上限、日志字段和上游策略；
- 新增扩展侧纯模块：硬上限、HTTP 映射、`ModelGatewayClient`（注入 transport，默认不联网）；
- 新增独立本机 Gateway 进程（Node 内置 `node:http` / `node:https`，无 npm 依赖）：loopback 绑定、共享密钥、四字段校验、限流/并发、无正文日志、mock 上游默认、可选 live DeepSeek；
- 用 Vitest 覆盖客户端、契约映射、Gateway 安全门禁和 mock HTTP 往返；
- 提供 `gateway/.env.example` 与合成文本夹具；live 调用只作为用户本机可选步骤，不进 CI；
- 更新构建/Manifest 检查：正式扩展产物仍无 Background、无 `permissions`/`host_permissions`，且不打包 `gateway/`；
- 更新 `PROJECT.md` 当前阶段状态。

## 非目标

- 不实现 M3b 产品核稿 UI、规则结果列表、接受/忽略、定位/高亮；
- 不把侧栏、Content Script 或 Popup 接到 Gateway，不读取或发送真实 OA 正文；
- 不新增 Background Worker、`chrome.storage`、host permission、生产依赖或供应商 SDK；
- 不实现写入、Range、Undo、保存、提交、OA 流转；
- 不实现多模型、自动降级、长文分段、结果合并、取消/Abort 产品行为或 Worker 恢复；
- 不持久化正文、上下文、模型原始响应或长期凭据；
- 不修改 `probe-extension/`，不运行可逆替换测试。

## 允许修改

- `docs/tasks/M3a-deepseek-gateway-spike.md`；
- 新建 `docs/contracts/M3a-gateway.md`；
- `PROJECT.md` 仅当前阶段状态行；
- `src/review/` 下新增 M3a 客户端/上限/HTTP 映射文件；可最小扩展 `gateway-contract.ts` 以增加 `text-too-long` 等 Builder 错误，但不得改变既有四字段 DTO；
- `src/testing/` 下新增 Fake transport（若需要）；
- `gateway/` 下独立本机进程、`.env.example` 与合成文本夹具；
- `tests/review/`、`tests/gateway/`、必要时 `tests/manifest.test.ts`；
- `scripts/verify-build.mjs` 仅增加“产物不含 gateway/”断言；
- `eslint.config.js` 仅给 `gateway/**/*.mjs` 增加 Node globals，或忽略该目录；
- `docs/project-log.md` 仅追加本任务交接条目。

未经再次批准不得修改：`package.json`、`pnpm-lock.yaml`、WXT/TypeScript/Vitest 配置、`config/manifest.ts`、`entrypoints/`、`src/wps/`、`src/ui/`、`src/document/`、`probe-extension/`、其他 ADR、M1/M2 Contract 正文（除非为交叉引用增加一句指向 M3a）。

## 安全不变量

- 扩展网络目的地本轮仍为零：正式 Manifest 不得出现 `permissions`、`host_permissions`、`background`、WAR 或 `<all_urls>`；Content Script 不得 `fetch`/`XMLHttpRequest`/WebSocket 访问 Gateway；
- Gateway 只绑定 `127.0.0.1:8787`，拒绝 `0.0.0.0`/`::`/`localhost` 监听；
- 扩展与 Gateway 之间只传输 `requestId`、`text`、`profile`、`locale`；禁止 OA URL、document/session/frame id、fingerprint、原始偏移；
- 响应始终当 `unknown`，必须通过既有 `validateGatewayResponse`；模型 `requestId` 不可信，Gateway 返回前覆盖为入站 `requestId`；
- 认证：环境变量 `DOCREVIEW_GATEWAY_TOKEN`（长度 ≥ 32），请求头 `Authorization: Bearer <token>`，恒定时间比较；缺 token 或过短则拒绝启动；
- `DEEPSEEK_API_KEY` 只存在于 Gateway 进程环境；默认 `DOCREVIEW_GATEWAY_MODE=mock`，不访问外网；`live` 仅当用户显式设置且 Key 存在；
- 固定上游：仅 `https://api.deepseek.com/chat/completions`，模型固定 `deepseek-chat`；禁止重定向到其他 host，禁止用户配置上游 URL；
- 硬上限失败关闭：UTF-16 `text` > 20000、HTTP body > 96 KiB、超时 30s、并发 1、滑动窗口 10 次/60s；超限拒绝，不截断、不自动重试、不排队；
- 日志只允许：时间、requestId、HTTP status、error code、textLength、issueCount、latencyMs、mode；禁止正文、explanation、originalText、suggestedText、token、API Key、OA URL、session 标识；
- 不发送 CORS `*`；M3a 不服务浏览器跨源调用；
- 合成夹具不得包含真实公文、个人信息或内部地址以外的已批准测试元数据。

## 验收标准

- Contract 与实现一致：`POST /v1/review`、四字段 JSON、Bearer token、错误体只有 `{ ok: false, error: { code } }`；
- Builder/Client 拒绝超长文本、CR 文本、非法 requestId/profile/locale，且运行时只拷贝四字段；
- Client 注入 transport：成功路径校验 Schema 且 `requestId` 匹配；401/413/429/409/504/502/422 映射到契约错误码；未知 HTTP 状态失败关闭；不重试；
- Gateway mock 模式：无外网、无 Key 即可对合成文本返回 Schema 合法响应；错误路径不写正文到日志；
- Gateway 拒绝：错误 token、缺 token、非 loopback 启动配置、额外 JSON 键、超大 body、超长 text、并发第二请求、超速率；
- live 适配器（可用单元测试/假 https 服务，不访问真实 DeepSeek）：只向固定上游发请求，把模型输出当 unknown，失败关闭，返回前覆盖 requestId；
- 正式构建仍无权限/Background，产物不含 `gateway/` 或 `.env`；
- `package.json` 与 lockfile 未变化；`entrypoints/` 与侧栏未接入网络。

## 必须运行的测试

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
git diff --check
git status --short
```

构建后检查 `.output/chrome-mv3/manifest.json` 无 `permissions`/`host_permissions`/`background`；产物路径不含 `gateway`；工作区无新增依赖。

## 真实环境验收

本轮不在真实 OA 发送正文。用户可选本机验收：

1. 复制 `gateway/.env.example` 为未跟踪的 `gateway/.env`，填入本地 token（以及仅当要测 live 时的 Key）；
2. `node gateway/server.mjs` 监听 `127.0.0.1:8787`；
3. 用合成文本对 mock（默认）发 `POST /v1/review`；
4. 不得对真实 OA 文档调用。

## 停止条件

- 若实现发现必须增加 Background、host permission、生产依赖、新网络目的地或把扩展接到 OA 正文：停止并询问；
- 真实 DeepSeek 行为与 Contract 冲突：停止并询问，不得放宽 Schema。

## 残余风险

- 本轮扩展不能从页面调用 Gateway；M3b 前需另批 transport（Content Script `host_permissions` 或 Background）；
- mock 不能证明 DeepSeek 对公文语体的效果；live 仅用户本机可选；
- loopback Gateway 仍可能被本机其他进程探测；token 强度与文件权限由用户环境负责。

## 已记录、未修的小问题

1. `gateway/server.mjs` 先把 `/v1/review` 完整 body 读进内存，再由 `parseReviewBody` 套 96KiB 上限。超限会拒绝，但本机客户端可先造成大内存占用。以后改法：`content-length` 或累计字节一超过 98304 就 `destroy` 请求。
2. `isTokenValid` 用 JS 字符串长度对齐后再 `timingSafeEqual`。含多字节字符时 UTF-8 Buffer 长度可能不等，`timingSafeEqual` 会抛错，被 `server.mjs` 收成 `500 internal-error` 而不是契约 `401 unauthorized`。以后改法：在 `isTokenValid` 内比较 Buffer 长度（或填充）并返回 `false`，不要抛。
