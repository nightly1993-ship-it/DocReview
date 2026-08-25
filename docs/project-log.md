# DocReview 项目续接日志

本文件只记录跨会话继续开发所需的工程状态与交接信息，不替代 `PROJECT.md`、Task Card、ADR 或 Contract。按时间倒序追加；不得记录 OA 正文、模型原始响应、Cookie、API Key 或其他凭据。

## 2026-08-25 16:50 +0800

### 下次续接点

先读 `PROJECT.md`（规划 2.3）和本条。当前 Task Card：无进行中实现；下一档由用户在 M6 / M7 中指定。

**Git**

- 分支 `main`；本地 baseline：`049cfcd feat: complete V1.0 text review through sidebar chat`；未 push。

**已完成并经用户认可**

- M2 只读侧栏（已在 baseline 提交）。
- M3a：本机 Gateway Spike 仍在树中，**不是安装前提**。
- M3b：BYOK，Popup 填 DeepSeek Key（只 `storage.local`），核稿列表、分组编号、忽略可折叠、侧栏可拖/全屏。
- M4：侧栏「接受」写入唯一匹配短文本；写后本地重定位其余建议，不必重新核稿；最小差异替换；不依赖 WPS Undo。
- M4.5：Popup 文案、已打开页面监听 Key 变更。
- M5：侧栏底部「与 AI 讨论」；不写公文；历史仅页面内存。

**产品路径（有效）**

- Extension → Background → `https://api.deepseek.com/chat/completions`，模型 `deepseek-v4-flash`。
- 思考档位通用：`none | minimal | low | medium | high | xhigh | max`（`none` 关闭思考）。
- 核稿展示：Schema 通过即全部显示；写入仍必须 LocalResolver 唯一定位。
- 对话不得直接写 WPS；版式模块尚未开工。

**已批准权限**

- `storage`、`scripting`、`webNavigation`
- host：`https://api.deepseek.com/*`、`http://192.168.1.2:8089/*`、`http://192.168.1.7:8089/*`
- 无 `<all_urls>`、无 `storage.sync`

**排期（勿提前实现）**

```text
V1.0 文本核稿试点（当前能力）
→ M6 / V1.2 多模型（Key + OAuth）
→ M7 / V1.3 版式只读（本地 9704，不靠 AI）
→ M8 / V2.0 白名单版式写入（逐项验证）
```

用户未指定下一实现时不要开工 M6/M7。

**残余风险**

- 文本写入以测试文档为准；中文多段/表格未系统验证。
- Range.Text 仍可能影响局部样式；WPS 撤销/恢复不可作为一致性保证。
- PageSetup/Font/ParagraphFormat 未验证，不得声称 9704 自动排版可用。
- 探针可逆写测试不得再跑、不得拷进正式代码。
- 代理不得点 OA 保存/提交/同意。

**续接时建议命令**

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

最近一次完整门禁：416 项测试量级 + build/verify-build 通过（M5 落地时）。

## 2026-08-25 16:45 +0800

### 下次续接点

- 用户确认侧栏对话可用。M5 已完成。
- 下一实现按 2.3：M6 多模型，或 M7 版式只读检查。未指定则先等用户选。
- 工作树仍有大量未提交变更（M3a–M5）。

## 2026-08-25 16:40 +0800

### 下次续接点

- 用户认为文本核稿部分可以了，已开 **M5 侧栏对话**。
- 对话走同一 DeepSeek Key/思考档位；不写 WPS；历史仅页面内存。

## 2026-08-25 16:25 +0800

### 下次续接点

- 用户说写入「现在可以了」；已开 M4.5：状态收口、Popup 文案、已打开公文页监听 Key 变更。
- 不要开工 M5 对话或 M7 版式。
- 工作树仍有大量未提交的 M3a–M4 变更。

## 2026-08-25 16:20 +0800

### 下次续接点

- 用户确认增加：侧栏 AI 对话；独立 GB/T 9704 版式模块（不靠 AI）。
- 规划升为 **2.3**：V1.0 仍只做文本核稿+改字；V1.1=对话（M5）；V1.2=多模型（M6）；V1.3=版式只读（M7）；V2.0=白名单版式写（M8）。
- 已改 `PROJECT.md`、`docs/architecture/overview.md`、`docs/adr/ADR-002-trusted-wps-write.md`。对话不得直接写 WPS；版式不得调模型、不得并进 M4 文本事务。
- 工程上 M4 测试文档写入可用；下一实现波仍是 M4.5/用户继续试用，不要开工 M5/M7。

## 2026-08-25 15:32 +0800

### 下次续接点

- M4 工程完成：Accept → 新鲜复读 + Resolver 唯一定位 → 单 frame one-shot `Range.Text` → 复读/恢复/`uncertain` 锁；成功一条后同批其余 stale。
- Host Gate：38 文件 / 408 测试、lint、typecheck、build；权限恰好 `storage`+`scripting`+`webNavigation`，host 仍仅 DeepSeek。
- Reviewer PASS；已补：写后复读失败视为 uncertain；WPS frame 用 origin 精确匹配；session+fingerprint 双守卫；锁死横幅不因重读消失。
- 未 commit。待用户在**专用测试文档**点接受验收；代理不保存/提交/流转。
- 真实写入仅在短英文 PoC 上验证过；中文多段/CRLF 为残余风险。

## 2026-08-25 15:05 +0800

### 下次续接点

- 分支 `main`；未 commit、未 push。
- M3b 用户已在真实 OA 跑通只读核稿：Key 可用、侧栏可拖/全屏、忽略可折叠、建议按类型分组编号、思考档位 none–max。接受仍为本地标记。
- 产品路径：BYOK + Background 直连 `https://api.deepseek.com`，模型 `deepseek-v4-flash`，默认关闭思考；展示不再用 Resolver 丢卡；写入仍必须 Resolver。
- 用户要求保存日志并继续 **M4 单条安全文本修改**。
- M4 开工前已读 ADR-002 / PoC：只验证过短英文 `test` 的 `Range.Text`；禁止复用探针空正文写 `test`、禁止写时 `allFrames`、禁止依赖 Undo。
- 下一波：M4 Task Card + Contract 后单一 Worker；Host Gate；一个带安全清单的 Reviewer；用户在测试文档验收。代理不得保存/提交/流转 OA。

## 2026-08-25 12:40 +0800

### 下次续接点

- M3b 实现与后续用户验收、展示/超时/思考档位迭代见上一条；本条只保留当时工程快照。
- 当时 Host Gate：lint / typecheck / 测试 / build 通过；Manifest 为 `storage` + DeepSeek host + background。
