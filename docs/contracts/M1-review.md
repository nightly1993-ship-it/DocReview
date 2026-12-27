# Contract：M1 Review Domain / Schema / Mock / Fake

> 类型名中的 `Gateway*` 是早期接缝命名，仍被代码复用；当前产品网络架构以 ADR-001/M6 为准。

- **里程碑**：M1 Domain/Schema/Mock/Fake
- **状态**：与 M1 代码实现同步
- **依据**：`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/architecture/overview.md`
- **代码级范围**：纯 TypeScript Domain、strict unknown-response Schema、行尾 Normalizer 与边界映射、本地 Fingerprint、LocalResolver、ReviewSession 纯状态机、Gateway 请求/响应接缝的 in-memory Fake。
- **实现路径**：核稿逻辑位于 `src/review/core/`，Gateway DTO/Schema 位于 `src/review/gateway/`，Fake 位于 `src/testing/review/`。

本文档只定义代码级类型、限制、状态机、映射与错误枚举；不定义 HTTP 传输、认证、限流或正文传输大小策略（归 M3a/M3b）。

## 1. 信任边界

- 本地文档/session 标识、文档指纹、OA URL 只留在扩展本地，永不进入 Gateway 请求。
- Gateway 响应在本地始终视为 `unknown`，必须通过统一 Schema 校验。
- 模型只提供 `ruleId`；`title`/`basis` 只来自本地受控 `RuleCatalog`。
- 位置（Range、offset）只由本地快照与 Resolver 计算；模型提供的 `offset/start/end/range/basis/citation` 一律按未知字段拒绝。

## 2. Gateway 请求 DTO（仅定义，不传输）

```ts
interface GatewayReviewRequest {
  requestId: string;
  text: string;
  profile: string;
  locale: string;
  numbering?: {
    source: 'saved-docx' | 'live-editor';
    paragraphs: readonly { line: number; level: number; pattern?: string; label?: string }[];
  };
}
```

- 四个必需字段，加可选 `numbering`（用户 2026-09-10 授权补齐自动编号识别）；Builder 每次构建全新对象，绝不展开 session/文档对象。旧四字段仍有效。
- 编号只含已保存 DOCX 正文与本次核稿正文一致时的段首 LF 行号、0–8 层级、可选 ≤64 字编号模板与实际序号 label；最多 2000 项，行号严格递增且不越正文行数。`%1` 等只存在于模板；label 由本地受支持的格式/起始/重启规则计算，未知时省略。numId、styleId、文件字节/URL 等不发送。
- 额外键、稀疏数组、accessor、symbol、非法数值/模板/label 拒绝。编号是辅助语义，只进入模型阅读数据的独立编号字段，绝不加进 text、原文摘录、指纹或 WPS Range；缺失/空数组不授权自动补号。
- 2.1.59：`live-editor` 为已核对构建上编辑器实时显示的编号（与本次正文逐字比对后映射行号），`saved-docx` 为已保存文件推算。补号是否可写由写入时的实时确认决定（M4「编号修改」），不由本字段授权。响应 Schema 不变：模型修改自动编号时以“编号 + 该段开头文字”作为 `originalText`，由本地识别为编号修改，不改变 text、指纹或 Range 的来源。
- `text` 必须是行尾归一化文本（不含 `\r`）。
- `requestId`：1–64 ASCII，匹配 `[A-Za-z0-9_-]+`。
- `profile`：1–64 字符，必须存在于注入的本地已批准 Profile 集合。
- `locale`：2–35 字符，保守 BCP-47-like 语法 `^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$`。
- M1 不冻结正文传输大小限制。

Builder 错误码：`request-id-invalid`、`profile-unsupported`、`locale-invalid`、`text-contains-cr`。返回结构化 `{ok,value}` / `{ok:false,errors}`。

## 3. Gateway 响应 Schema（unknown → strict）

仅以下形状通过：

```ts
interface ValidatedGatewayResponse {
  schemaVersion: 1;
  requestId: string;
  issues: ValidatedGatewayIssue[];
}
interface ValidatedGatewayIssue {
  ruleId: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
}
```

| 值 | 限制 |
|---|---:|
| `requestId` | 1–64 UTF-16 code unit；`[A-Za-z0-9_-]+` |
| `issues` | 0–100 |
| `ruleId` | 1–64；`[a-z0-9][a-z0-9._-]*` |
| `originalText` | 1–2048 UTF-16 code unit |
| `suggestedText` | 0–2048 UTF-16 code unit |
| `explanation` | 1–4096 UTF-16 code unit |
| 返回的校验错误 | 最多 32 条 |

校验行为：

- 只接受 `unknown` 输入；
- 只接受纯对象（原型为 `Object.prototype` 或 `null`），且只接受自有数据属性；通过 `Reflect.ownKeys` + 属性描述符拒绝继承、symbol、accessor、非契约属性；
- 拒绝缺失键、未知键、稀疏数组、错误类型、错误版本、超限值、可被强转但不合法的值；
- 文本字段出现 `\r` 即拒绝（响应必须使用规范 LF）；
- 模型提供的 `offset/start/end/range/basis/citation` 等任何额外属性直接拒绝，不静默丢弃；
- 错误对象只含 `path` 与 `code`，绝不包含模型原始文本。

错误码：`not-object`、`accessor-property`、`symbol-key`、`unknown-key`、`missing-key`、`wrong-type`、`wrong-version`、`sparse-array`、`too-many-issues`、`too-long`、`too-short`、`invalid-format`、`contains-cr`。

## 4. 本地受控规则 RuleCatalog

```ts
interface ControlledRule {
  ruleId: RuleId;
  title: string;
  basis: string;
}
```

- 模型只提供 `ruleId`；`title`/`basis` 只来自注入的本地目录。
- 创建目录时重复的本地 ruleId 被拒绝（`duplicate-rule-id`）。
- M1 不虚构生产策略目录；测试使用显式 fake 规则。
- 查找：`get(ruleId: string)`，键来自校验后的响应字符串。

## 5. Normalizer / 边界映射 / Fingerprint

### 归一化

- `\r\n` → `\n`；单独 `\r` → `\n`；
- 其余每个 UTF-16 code unit 原样保留（不 trim、不折叠空白、不做 Unicode 归一化、不改大小写）。

### 边界映射

- 返回 `normalizedBoundaryToRawBoundary`，长度 = `normalizedText.length + 1`；
- 索引为 UTF-16 code unit 边界的零基索引；区间半开 `[start, end)`；
- 由 CRLF 产生的单个 `\n`：其起点映射到 `\r` 之前，终点映射到 `\n` 之后；
- `mapNormalizedRangeToRaw` 先校验整数边界；违反前提抛出 `RangeError`；
- Resolver 的 Range 只来自该映射；模型偏移不参与。

### Fingerprint

- 本地 Web Crypto SHA-256；
- 哈希版本帧 + 原始快照文本（非 Gateway 文本）：`docreview.raw.v1\0${rawText}`；
- 编码 `sha256:` + 64 位小写十六进制；
- 对原始表示哈希，使行尾表示变化产生安全 stale；
- 指纹绝不进入 `GatewayReviewRequest`、fake 请求记录、错误或日志。

## 6. LocalResolver

对每个校验通过的候选：

1. 在本地目录查 `ruleId`，未知 → `unknown-rule-id`；
2. `suggestedText === originalText` → `no-change`；
3. 在归一化快照文本上做精确、大小写敏感匹配；
4. 重叠出现通过每次前进一个 UTF-16 code unit 检出；
5. 0 次命中 → `source-not-found`；多次命中 → `source-ambiguous`；
6. 唯一命中经边界映射转为 raw 区间；
7. 附加本地 `title` 与 `basis`；
8. 全部候选解析后，交叉候选重叠区间的每个成员都标记 `range-conflict`，不做 first-wins。

候选拒绝原因：`unknown-rule-id`、`source-not-found`、`source-ambiguous`、`no-change`、`range-conflict`。

返回确定性报告：`{ resolved, rejected }`。被拒绝的候选永不 become actionable。结构合法的空 issue 列表可产出零解析 issue 的 ready review。

## 7. ReviewSession 纯状态机

### 状态

```text
idle → requesting → validating → ready
                          ↘ failed
                (any active) → stale
```

`discarded` 是事件处置，不是当前状态替换：A 的迟到响应不得把活动请求 B 变成 discarded 状态。

### 会话上下文（仅本地保留）

```ts
interface ReviewIdentity {
  requestId: RequestId;
  documentSessionId: DocumentSessionId;
  sourceFingerprint: string;
}
```

### 状态字段

```ts
interface ReviewSessionState {
  status: ReviewStatus;        // idle | requesting | validating | ready | stale | failed
  identity: ReviewIdentity | null;
  failureReason: 'gateway-failed' | 'schema-invalid' | null;
  staleReason: 'document-changed' | 'source-changed' | null;
}
```

### 事件与转移

| 当前状态 | 事件 | 守卫/结果 | 下一状态 |
|---|---|---|---|
| any | `START_REVIEW(B)` | 取代先前活动请求 | `requesting(B)` |
| `requesting` | `RESPONSE_ARRIVED(id)` | id 匹配当前请求 | `validating` |
| `requesting` | `RESPONSE_ARRIVED(id)` | id 不匹配 | 不变；事件 `discarded` |
| `requesting` | `REQUEST_FAILED(id)` | id 匹配 | `failed(gateway-failed)` |
| `validating` | `VALIDATION_FAILED(id)` | id 匹配 | `failed(schema-invalid)` |
| `validating` | `VALIDATION_SUCCEEDED` | 响应 request id 不匹配 | 不变；事件 `discarded` |
| `validating` | `VALIDATION_SUCCEEDED` | 当前 document-session 不匹配 | `stale(document-changed)` |
| `validating` | `VALIDATION_SUCCEEDED` | fresh fingerprint 不匹配 | `stale(source-changed)` |
| `validating` | `VALIDATION_SUCCEEDED` | 三个身份全部匹配 | `ready` |
| requesting/validating/ready | `SOURCE_OBSERVED` | session 或 fingerprint 不匹配 | `stale` |
| 终态 | stale/重复事件 | 无合法转移 | 不变 |
| 终态 | `START_REVIEW` | 新独立审查 | `requesting` |

附加规则：

- ready 仅当 ADR-003 条件全部成立，且状态必须先到 `validating`；
- 原始 Gateway 响应绝不存入状态；
- 发起 B 后 A 立即失效；A 后续事件被丢弃且不改变 B；
- 状态转移函数无 I/O、时钟、随机、存储、日志、网络或浏览器依赖；
- M1 不加入取消/Abort、Worker 恢复、持久化、acceptance、写入或 transaction 事件。

## 8. Fake/Mock

`src/testing/review/fake-review-gateway.ts`：in-memory Fake，无网络、fetch、存储、浏览器或定时器调用。

- FIFO `unknown` 响应队列；队列耗尽后 `request()` resolve `undefined`；
- 可配置 `failNext` 模拟下一次 Gateway 失败；
- 安全请求记录：记录对象为冻结副本，`recordedRequests()` 返回拷贝，绝不修改调用方载荷；
- 记录内容只含四个 DTO 字段；本地 session/document/frame/指纹/OA URL 永不出现；
- 响应以 `unknown` 原样返回，调用方仍须经过 `validateGatewayResponse`。

## 9. 明确非目标（M1 不实现）

- OA/WPS 连接、内容脚本、Shadow DOM UI；
- WPS/document Adapter、Provider、Gateway HTTP client、传输、认证、重试；
- Background Worker 生命周期、取消、`AbortController`；
- 浏览器存储/持久化、日志/遥测；
- 用户接受/写入行为、MAIN world executor、transaction；
- 长文分段、正文传输大小/成本/并发策略；
- 生产规则/basis 目录；
- 新依赖、权限、host permission、网络目的地。
