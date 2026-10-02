# Task Card：M3b 只读核稿产品（BYOK）

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：工程完成（Host Gate + 单一 Reviewer PASS；待用户在 OA 填 Key 验收）
- **日期**：2026-08-25
- **依据**：`PROJECT.md` 2.2、`docs/architecture/overview.md`、`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/contracts/M1-review.md`
- **用户已确认**：插件内填写 DeepSeek Key，只存 `chrome.storage.local`；Background 直连 `https://api.deepseek.com/*`；可发送当前公文归一化正文；接受不写 WPS；不加生产依赖；不要求本机 Gateway

## 目标

完成 V0.2/M3b：安装扩展后用户自行填写 Key，即可在 OA 侧栏对当前只读快照做一次固定 DeepSeek 核稿。展示原文、建议、“AI 说明”和本地规范依据；可忽略或仅本地标记接受。换电脑只需再装扩展并再填 Key。不写 WPS，不保存、不提交公文。

## 范围

- Popup 或侧栏设置：保存 / 清除 / 脱敏显示 Key；只写 `storage.local`；
- Background：用本地 Key 向固定上游 `https://api.deepseek.com/chat/completions` 发单次 POST；模型固定 `deepseek-v4-flash`，关闭 thinking；不跟随到其他 host；
- 把 M2 `DocumentSession` 与 M1 `ReviewSession` / Resolver / RuleCatalog 接到侧栏；
- 仅当文档 `ready`、已有 Key、归一化正文 1–20000 字时允许“开始核稿”；超限或缺 Key 失败关闭，不截断、不分段；
- 发往模型的业务内容只来自四字段；OA URL、session/frame id、fingerprint 不得外发；
- 响应当 `unknown`，过既有 Schema，覆盖 requestId，再经 Resolver；
- 侧栏展示 requesting / validating / ready / failed / stale 与已解析 issue；
- 忽略与本地接受只改页面内存，不调用 WPS 写入；
- 更新 Manifest 与 `verify-build.mjs`：只允许本卡片批准的 `storage`、Background、`https://api.deepseek.com/*`；
- Vitest 覆盖 Key 存储边界、四字段拷贝、身份守卫、缺 Key、超长、失败关闭。

## 非目标

- 不把本机 `gateway/` 接到产品路径，不要求用户启动 Node 进程；
- 不实现 WPS 写入、Range、Undo、保存、提交、OA 流转；
- 不实现长文分段、多模型注册表、模型选择器、OAuth 登录、版式、批量接受后重排；
- DeepSeek 调用做成单一可替换 adapter，方便 M5 再接别家，但本任务不预埋第二家 host 或 OAuth 依赖；
- 不持久化正文、模型原始响应、核稿结果或侧栏开关；
- 不使用 `storage.sync`；
- 不修改 `probe-extension/`，不运行可逆替换测试。

## 允许修改

- 本 Task Card；新建 `docs/contracts/M3b-review-product.md`；
- `PROJECT.md` 当前阶段状态；
- `config/manifest.ts`、`entrypoints/`（含 Background、Popup 设置）、`src/ui/`、`src/review/`、`src/testing/`；
- `tests/`、`scripts/verify-build.mjs`；
- `docs/project-log.md`。

未经再次批准不得修改：`package.json`、`pnpm-lock.yaml`、WXT/TypeScript/Vitest 配置、`src/wps/` 写入面、`probe-extension/`、其他供应商 URL。

## 安全不变量

- 网络目的地只有 `https://api.deepseek.com`；禁止 `<all_urls>`、禁止 CORS `*`；
- Key 只进 `chrome.storage.local`；Background 读 Key 发 `Authorization`，不把 Key 交给页面或日志；
- Background 不存正文、不恢复、不重放；Worker 重启则当次核稿失败；
- 页面消息仍无写权限；
- `title`/`basis` 只来自本地目录；模型自由文本只显示为“AI 说明”。

## 验收标准

- 未启动本机 Gateway 时，填 Key 后能对当前只读快照核稿并看到结果；
- 换用空的新配置文件时，不残留 Key；清除 Key 后不能再核稿；
- 超长正文、缺 Key、上游失败、Schema 失败、fingerprint 变化均失败关闭或 stale；
- 正式构建权限集合与批准清单逐项相等；无新生产依赖；文档未被修改。

## 必须运行的测试

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
git diff --check
```

## 停止条件

- 需要第二个供应商、`storage.sync`、扩大 host、或任何 WPS 写入：停止并询问。
