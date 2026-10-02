# Task Card：M4 单条安全文本修改

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：已完成（工程验收 + 用户测试文档写入可用）
- **日期**：2026-08-25
- **依据**：`PROJECT.md` 2.2、`docs/adr/ADR-002-trusted-wps-write.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/evidence/poc.md`、`docs/contracts/M1-review.md`、`docs/contracts/M3b-review-product.md`
- **用户已确认**：开始 M4；点「接受」后在严格门禁下替换当前公文中的一处短文本。

## 目标

完成 V0.3/M4：用户在扩展侧栏对**一条**已展示建议点击「接受」后，仅当新鲜复读 + LocalResolver 唯一定位成功时，向**一个**已批准 WPS frame 写入建议文本，写后复读证明成功；失败则尝试把该处恢复为原文；无法证明则 `uncertain` 并锁死继续写入。不保存、不提交、不流转 OA。

## 范围

- 新建 `docs/contracts/M4-text-write.md`（transaction 状态机、错误码、门禁、uncertain）；
- Accept 必须来自 Shadow DOM 可信用户事件（`event.isTrusted`）；拒绝合成点击；
- 写前：重新只读全文 → 指纹/session 校验 → 对该条 `originalText`/`suggestedText` 跑 LocalResolver → 必须唯一命中且原文仍等于快照；
- 写入：Background `chrome.scripting.executeScript` **one-shot MAIN**，只打入**一个** WPS frame（`http://192.168.1.7:8089`）；用本地 raw Range 设置 `Range.Text`；禁止 `allFrames` 写；
- 写后立即复读全文；仅当目标处变为 `suggestedText` 才算 verified；
- 恢复：仅当当前 Range 仍等于 `suggestedText` 时写回 `originalText`；否则 `uncertain`；
- 一次成功 Accept 后更新本地快照，其余建议可继续接受（写前仍新鲜复读 + 唯一定位），不必重新核稿；
- 侧栏区分：写入中 / 已写入 / 无法定位 / 文档已变 / 不确定已锁死；
- 更新 Manifest：在已有 `storage` 上增加 `scripting`、`webNavigation`（用于定位单一 WPS frameId）；host 仍只有 DeepSeek + 现有 CS；
- Fake WPS + Vitest 覆盖门禁、唯一/歧义/变化、verified/restored/failed/uncertain；
- 不运行、不复制 `probe-extension/` 可逆替换测试。

## 非目标

- 不自动保存、提交、流转；
- 不批量接受、不重排其余建议偏移；
- 不依赖 Undo；
- 不写格式/版式；不初始化第二套 WPS；
- 不把模型 offset 当 Range；
- 不加新 npm 依赖、不加 `<all_urls>`。

## 允许修改

- 本 Task Card；新建 `docs/contracts/M4-text-write.md`；
- `PROJECT.md` 当前阶段；`docs/project-log.md`；
- `config/manifest.ts`、`scripts/verify-build.mjs`、`tests/manifest.test.ts`；
- `entrypoints/background.ts`、`entrypoints/wps-reader.content.tsx`、必要时新建 one-shot 写入模块；
- `src/wps/` 只新增写入 one-shot（不得把写命令做进常驻 MAIN reader）；
- `src/review/` transaction / accept-guard；`src/ui/Sidebar.tsx` 接受反馈；
- `src/testing/` Fake；`tests/`。

不得修改：`package.json`、lockfile、`probe-extension/`、DeepSeek 上游 host。

## 安全不变量

- 页面消息不能授权写入；常驻 MAIN 不含写命令；
- 只定向一个 document/frame；禁止写路径 `allFrames`；
- 写前复核 session、指纹、Range、原文；写后复读；
- 空文档/找不到原文/多处命中/只读失败：不得写入，尤其不得写死 `test`；
- Worker 重启不重放写事务；
- 代理不得点 OA 保存/提交/同意。

## 验收标准

- 测试文档中，唯一定位的短替换能写入并在复读中看到建议文本；
- 歧义/文档已变/找不到：不写，并提示；
- 成功一条后同批不能再接受；
- 构建权限恰好为 `storage` + `scripting` + `webNavigation`，host 仍仅 DeepSeek；无 `<all_urls>`；
- lint / typecheck / test / build / verify-build 通过。

## 必须运行的测试

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
git diff --check
```

## 真实环境验收

用户在专用测试文档（不要用正式公文）点接受；代理不操作保存/提交。

## 停止条件

- 需要扩大 host、`allFrames` 写入、或复用探针写测试：停止并询问。
