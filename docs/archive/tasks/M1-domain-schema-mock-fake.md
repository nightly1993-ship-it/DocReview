# Task Card：M1 Domain / Schema / Mock / Fake

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：已完成（父级验收通过）
- **日期**：2026-08-24
- **依据**：`PROJECT.md` 2.1、`docs/architecture/overview.md` §里程碑归属、`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`

## 目标

实现 M1 本地域基线：纯 TypeScript Domain、strict unknown-response Schema、行尾 Normalizer 与原始边界映射、本地 Fingerprint、LocalResolver、ReviewSession 纯状态机，以及 Gateway 请求/响应接缝的 in-memory Fake/Mock，并为其编写聚焦的 Vitest 测试与代码级契约文档。

## 范围

- 建立 `docs/contracts/M1-review.md` 作为唯一代码级 M1 契约；
- 建立 `src/domain/review.ts` 领域类型（品牌化本地标识、Range、解析报告）；
- 建立 `src/document/normalizer.ts`（行尾归一化 + 边界映射）与 `src/document/fingerprint.ts`（本地 SHA-256）；
- 建立 `src/review/gateway-contract.ts`（四字段请求 DTO + Builder）与 `src/review/gateway-schema.ts`（strict unknown 校验）；
- 建立 `src/review/rule-catalog.ts`（注入的受控本地规则查找）；
- 建立 `src/review/local-resolver.ts`（本地精确解析）；
- 建立 `src/review/review-session.ts`（纯 reducer + 事件处置）；
- 建立 `src/testing/fake-review-gateway.ts`（内存响应队列 + 安全请求记录）；
- 编写 8 个聚焦测试文件覆盖验收标准测试矩阵；
- 更新 `PROJECT.md` 仅声明 M1 进行中。

## 非目标

- 不实现 OA/WPS 连接、内容脚本、Shadow DOM UI、WPS/document Adapter；
- 不实现 Provider、Gateway HTTP client、传输、认证、重试；
- 不实现 Background Worker 生命周期、取消或 `AbortController`；
- 不实现浏览器存储/持久化、日志/遥测、用户接受或写入行为；
- 不实现长文分段、正文传输大小/成本/并发策略、生产规则目录；
- 不引入新依赖、Chrome permissions、host_permissions、网络目的地；
- 不改动 `probe-extension/` 行为或 M0 Task Card。

## 允许修改

- `docs/tasks/M1-domain-schema-mock-fake.md`（本卡片）；
- `docs/contracts/M1-review.md`（新建）；
- `src/` 下 M1 模块文件；
- `tests/` 下 M1 测试文件；
- `PROJECT.md` 仅当前阶段状态行（标记 M1 进行中）。

不应修改：`package.json`、`pnpm-lock.yaml`、`config/`、`entrypoints/`、`wxt.config.ts`、`vitest.config.ts`、`tsconfig.json`、`eslint.config.js`、`scripts/`、`probe-extension/`、M0 相关文件。

## 安全不变量

- 正式 Manifest 不含 `permissions` / `host_permissions`，不打包 `probe-extension/`；
- Gateway 载荷只含 `requestId`、`text`、`profile`、`locale`；不含 OA URL、文档/session/frame id、指纹或原始偏移；
- Gateway 响应视为 `unknown`；未知/额外字段与不安全大小一律拒绝；不接受模型偏移或模型提供的基础文本；
- 位置只由本地快照与 Resolver 计算；`title`/`basis` 只来自本地受控目录；
- 状态机不存储原始 Gateway 响应；无 I/O、时钟、随机、存储、日志、网络或浏览器依赖；
- 不新增权限、依赖、网络目的地或运行时日志。

## 验收标准

- 请求 DTO 恰好四字段；CR 文本被拒；非法 requestId/profile/locale 被拒；额外 session 输入无法通过 Builder 泄漏；
- Schema 接受合法空/非空响应；拒绝缺失/额外键、禁用 offset/basis 字段、错误版本/类型、继承/accessor/symbol 属性、稀疏数组；所有字符串、issues 数量与错误上限在边界与边界+1 处行为正确；
- Normalizer 覆盖 LF/CRLF/单独 CR/混合/连续/空文本；边界映射覆盖全文本、跨越 CRLF 子区间、零长区间、非法区间与代理对 UTF-16 行为；
- Fingerprint 确定、内容敏感、raw CRLF 与 LF 不同、格式 `sha256:` + 64 位小写十六进制；
- RuleCatalog 合法查找、重复 id 拒绝、本地 basis 原样返回；
- Resolver 覆盖唯一命中、缺失、歧义（含重叠命中）、未知规则、no-op、交叉候选重叠与 CRLF raw 映射；
- 状态机覆盖 start/validating/ready、全部 ready 守卫、schema 失败、编辑/文档变化 stale、B 取代 A、A 迟到响应丢弃、重复/非法事件不变；
- Fake 覆盖 FIFO unknown 队列、配置失败、安全请求记录、不修改载荷、无 fetch/browser/storage；
- 既有 `tests/manifest.test.ts` 继续通过；构建产物无权限、无内容脚本、无探针文件；
- `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过。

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

构建后人工检查 `.output/chrome-mv3/manifest.json` 无 `permissions`/`host_permissions`/内容脚本；确认 `package.json`、`pnpm-lock.yaml` 未变化；确认变更源码无 `fetch`/`XMLHttpRequest`/WebSocket/storage/日志/WPS-OA API/浏览器消息代码；确认 fake 记录的 Gateway 请求不含指纹、document-session id、document id、frame id 或 OA URL。

## 残余风险

- 精确匹配对歧义文本选择拒绝而非消歧，可能降低召回但失败关闭；
- UTF-16 偏移不是字素索引；契约与测试保持显式；
- 对原始文本哈希，若 WPS 仅改行尾表示可能产生安全 stale；
- 生产规则内容未定义；M1 只用 fake 受控规则证明本地查找；
- 状态机与真实文档重读及异步传输的集成在 M2/M3 前未验证；
- M1 不确立最终 Gateway 请求体大小限制。
