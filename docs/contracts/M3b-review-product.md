# Contract：M3b 只读核稿产品（历史里程碑）

> Provider、模型和 Manifest 权限部分已由 M6 扩展；本合同只用于追溯 M3b 当时的固定 DeepSeek 边界。当前状态以 `PROJECT.md`、ADR-001 和 M6 合同为准。

- **里程碑**：M3b 只读核稿产品
- **状态**：与 M3b 代码实现同步
- **依据**：`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/contracts/M1-review.md`、`docs/contracts/M3a-gateway.md`（仅参考，非产品路径）
- **代码级范围**：DeepSeek 适配器、Key 存储、Background 消息、侧栏核稿 UI 编排与失败关闭。不改写 `src/wps/` 写入面。

## 1. 模型边界

```text
Content Script → runtime message（四字段 DTO）→ Background → DeepSeek adapter → https://api.deepseek.com
```

- 页面/侧栏永不接触 API Key；Key 只由 Background 读取并放入 `Authorization` 头。
- 业务载荷只含四字段：`requestId`、归一化 `text`、`profile`、`locale`。
- documentSessionId、documentId/frameId、指纹、OA URL 不得进入消息或请求体。
- 响应始终视为 `unknown`，必须通过既有 `validateGatewayResponse`；模型 `requestId` 不可信，适配器返回前覆盖为入站 id。

## 2. DeepSeek 适配器（单一可替换）

```ts
interface DeepSeekReviewer {
  review(request: GatewayReviewRequest): Promise<DeepSeekReviewResult>;
}
type DeepSeekReviewResult =
  | { ok: true; value: ValidatedGatewayResponse }
  | { ok: false; error: 'no-key' | 'upstream-failed' | 'timeout' | 'transport-failed' | 'schema-invalid' | 'request-id-mismatch' };
```

- 固定 URL `https://api.deepseek.com/chat/completions`，模型固定 `deepseek-v4-flash`。
- 用户在 Popup 选择通用思考档位 `none | minimal | low | medium | high | xhigh | max`（`storage.local`；旧值 `off` 视为 `none`）。DeepSeek：`none` 关闭思考，`minimal` 映射为 `low`，其余原样作为 `reasoning_effort`。以后别的模型复用同一档。
- 超时随档位 90s/120s/180s/240s；不重试；最终 URL 的 host 必须是 `api.deepseek.com`。
- 上游 JSON 结构：`choices[0].message.content` 为模型 JSON 字符串；解析失败 → `upstream-failed`。
- 模型 JSON 作为 candidate，覆盖 `requestId` 后过 Schema；失败 → `schema-invalid`；id 仍不匹配 → `request-id-mismatch`。
- 提示词明确要求模型只输出受控 `ruleId` 集合，降低 `unknown-rule-id` 拒绝率。
- 提示词要求每条建议指出具体的错误、歧义、前后不一致或不合规范之处，原文通顺、意思明确、符合公文用语习惯时不为换说法、调语气或用词偏好提出修改（2.1.69，用户 2026-11-11 要求；S1–S3 实测每篇约 1～3 条纯风格建议）。“充分提出有用的修改建议”的要求保留；效果以真实模型核稿为准，本地只核对提示词文字。

## 3. Key 存储

```ts
interface KeyStore {
  getKey(): Promise<string | null>;
  setKey(key: string): Promise<void>;
  clearKey(): Promise<void>;
  hasKey(): Promise<boolean>;
}
```

- 只写 `chrome.storage.local`（经注入的 `LocalStorageAdapter` 以便测试）。
- 禁止 `storage.sync`、禁止日志/DOM/错误文本泄漏。
- Key 键名：`deepseekApiKey`。`maskKey` 仅用于 UI 脱敏显示（前 4 + … + 后 4）。

## 4. Background 消息协议

| 消息（内容 → 后台） | 成功响应 | 失败响应 |
|---|---|---|
| `{ type: 'docreview-has-key' }` | `{ ok: true, hasKey: boolean }` | `{ ok: false, error }` |
| `{ type: 'docreview-review', request }` | `{ ok: true, value: ValidatedGatewayResponse }` | `{ ok: false, error }` |

- `request` 必须严格四字段（无额外键/accessor/symbol），并经 Builder + 固定 profile/locale 校验；否则 `payload-invalid`。
- Background 不持久化正文；Worker 重启时进行中的核稿失败（MV3 默认行为），不恢复、不重放。
- 错误码：`no-key`、`payload-invalid`、`upstream-failed`、`timeout`、`transport-failed`、`schema-invalid`、`request-id-mismatch`、`internal-error`。

## 5. ReviewSession 接线与身份守卫

复用 M1 纯状态机与 ADR-003 守卫：

1. `START_REVIEW`：identity = `{ requestId, documentSessionId: session.id, sourceFingerprint: session.fingerprint }`。
2. 请求发送前先本地失败关闭：正文为空、正文 > 20000（`MAX_TEXT_UTF16`）、无 Key → 不进入 reducer，UI 显示说明。
3. 响应成功 → `RESPONSE_ARRIVED` → `VALIDATION_SUCCEEDED`（三个身份全部匹配才 `ready`）。
4. 响应失败：`schema-invalid`/`request-id-mismatch` → `RESPONSE_ARRIVED` + `VALIDATION_FAILED`；其余 → `REQUEST_FAILED`。
5. 新读/失效/关闭：重置 review 状态；迟到的旧响应被 generation 与 reducer 双重丢弃。

## 6. 展示与受控目录

- M3b 只读展示：Schema 通过的 issue 全部显示，不再用 LocalResolver 丢弃卡片。
- 写入（M4）仍必须先经 LocalResolver 唯一定位，不得把模型位置当 Range。
- 本地目录能匹配的 `ruleId` 才显示规范 title/basis；未知 ruleId 标题为「AI 建议」，依据为「仅供阅读参考」。
- 模型自由文本只显示为“AI 说明”。

## 7. 侧栏 UI 状态

```ts
interface SidebarReviewState {
  status: 'idle' | 'requesting' | 'validating' | 'ready' | 'failed' | 'stale';
  issues: readonly ResolvedIssue[];
  rejectedCount: number;
  accepted: readonly number[];
  ignored: readonly number[];
  message: string | null;
}
```

- `accepted`/`ignored` 只改页面内存，不触发 WPS 写入（写入属 M4）。
- ready 后每个 issue 显示本地 title/basis、原文、建议、AI 说明；用户可接受/忽略切换。
- idle 时按 `无 Key / 正文为空 / 正文超 20000 / 可核稿` 显示说明或“开始核稿”按钮。

## 8. Manifest 权限（逐项批准）

- `permissions: ["storage"]`，只用 `chrome.storage.local`。
- `host_permissions: ["https://api.deepseek.com/*"]`。
- Background 仅由 `entrypoints/background.ts` 声明。
- 禁止 `<all_urls>`、`storage.sync`、第二家供应商 host、CORS `*`。
