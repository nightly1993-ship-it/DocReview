# Contract：M3a Model Gateway HTTP / Auth / Limits

- **里程碑**：M3a DeepSeek 受限接入 Spike
- **状态**：与 M3a 代码实现同步
- **依据**：`docs/adr/ADR-001-model-gateway.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/contracts/M1-review.md`
- **代码级范围**：本机 Gateway HTTP、认证、硬上限、限流、日志字段、错误码、扩展侧 `ModelGatewayClient` 与注入 transport。不定义产品 UI、ReviewSession 取消或 WPS 写入。
- **实验实现**：`experiments/local-gateway/`；不是正式扩展的安装前提或运行依赖。

M1 已冻结四字段 DTO 与 unknown 响应 Schema。本文只冻结传输与门禁；不得放宽 M1 Schema。

## 1. 端点与绑定

| 项 | 值 |
|---|---|
| 监听地址 | `127.0.0.1` |
| 端口 | `8787` |
| 基础 URL | `http://127.0.0.1:8787` |
| 核稿 | `POST /v1/review` |
| 健康检查 | `GET /health` → `{"ok":true}`，无认证、无版本/密钥信息 |
| 其他方法或路径 | `404` + `not-found` |

- 进程必须 `listen({ host: "127.0.0.1", port: 8787 })`。
- 禁止绑定 `0.0.0.0`、`::`、`localhost`（避免 IPv6/`::1` 歧义）。
- 不发送 CORS 头。M3a 不服务浏览器跨源调用。
- 不跟随到非固定上游的 HTTP 重定向。

## 2. 请求

```http
POST /v1/review HTTP/1.1
Host: 127.0.0.1:8787
Authorization: Bearer <token>
Content-Type: application/json
```

JSON 体必须恰好是 M1 `GatewayReviewRequest`：

```ts
interface GatewayReviewRequest {
  requestId: string;
  text: string;
  profile: string;
  locale: string;
}
```

补充门禁（在 M1 Builder 规则之上）：

| 字段 | M3a 规则 |
|---|---|
| `requestId` | 同 M1：1–64，`[A-Za-z0-9_-]+` |
| `text` | 无 `\r`；UTF-16 code unit 长度 1–20000 |
| `profile` | 必须等于 `official-v1` |
| `locale` | 必须等于 `zh-CN` |
| HTTP body | 原始字节 ≤ 98304（96 KiB，容纳 20000 汉字的 UTF-8 JSON） |
| JSON | 仅自有数据属性；拒绝额外键、数组根、accessor |

运行时拷贝只取上述四键，禁止 `...payload` 展开。

## 3. 成功响应

```ts
interface ValidatedGatewayResponse {
  schemaVersion: 1;
  requestId: string;
  issues: ValidatedGatewayIssue[];
}
```

- HTTP `200`，`Content-Type: application/json`。
- 形状必须能通过既有 `validateGatewayResponse`。
- Gateway 在返回前把 `requestId` **覆盖为入站请求的 requestId**，不信任模型回显。
- `issues` 仍受 M1 上限：0–100；各文本字段长度与禁 `\r` 规则不变。

## 4. 错误响应

```ts
interface GatewayErrorBody {
  ok: false;
  error: { code: GatewayErrorCode };
}
```

只允许这两个层级的键。禁止 `message`、堆栈、正文摘录、上游原文。

| HTTP | `error.code` | 条件 |
|---:|---|---|
| 401 | `unauthorized` | 缺/错/非 Bearer token |
| 400 | `request-id-invalid` | requestId 非法 |
| 400 | `profile-unsupported` | profile ≠ `official-v1` |
| 400 | `locale-invalid` | locale ≠ `zh-CN` |
| 400 | `text-contains-cr` | text 含 `\r` |
| 400 | `payload-invalid` | JSON 无法解析、非对象、额外键、缺键、类型错误 |
| 413 | `text-too-long` | text 长度为 0 或 > 20000 UTF-16 code unit |
| 413 | `body-too-large` | 原始 body > 98304 字节 |
| 409 | `busy` | 已有一个核稿请求在途 |
| 429 | `rate-limited` | 滑动 60s 窗口内已接受 ≥ 10 个 `/v1/review` |
| 422 | `schema-invalid` | 上游 JSON 不能通过 M1 Schema |
| 502 | `upstream-failed` | live 上游网络/HTTP/协议失败 |
| 504 | `timeout` | 超过 30s |
| 404 | `not-found` | 未知路径或方法 |
| 500 | `internal-error` | 未分类内部失败（仍不得写正文） |

长度为 0 的 `text` 使用 `text-too-long`（失败关闭，不提供“空文档核稿”）。

## 5. 认证与密钥

| 变量 | 用途 |
|---|---|
| `DOCREVIEW_GATEWAY_TOKEN` | 本机共享密钥；启动时长度必须 ≥ 32 |
| `DEEPSEEK_API_KEY` | 仅 `live` 模式需要；只留在 Gateway 进程环境 |
| `DOCREVIEW_GATEWAY_MODE` | `mock`（默认）或 `live` |

- 比较 token 必须恒定时间（长度对齐后 `crypto.timingSafeEqual`）。
- 任何认证失败统一 `401 unauthorized`，不区分缺头/错头/错值。
- token 或 Key 缺失/过短：进程拒绝启动（非监听后再失败）。
- 扩展侧 token 只存在于注入配置的内存字段；M3a 不读 `chrome.storage`、环境变量或 DOM。

## 6. 硬上限（失败关闭）

| 上限 | 值 |
|---|---:|
| `text` UTF-16 code units | 20000 |
| HTTP body bytes | 98304 |
| 请求超时 | 30000 ms |
| 并发 in-flight `/v1/review` | 1 |
| 速率 | 10 / 60s（滑动窗口，按接受请求计数） |
| 自动重试 | 0 |
| 请求排队 | 无 |

超限必须拒绝，不得截断 text、丢弃 issue 或静默重试。

## 7. 上游（仅 Gateway，仅 live）

| 项 | 值 |
|---|---|
| URL | `https://api.deepseek.com/chat/completions` |
| 模型 | `deepseek-chat` |
| Host 允许列表 | 仅 `api.deepseek.com` |
| 扩展可见性 | 扩展永不接触该 URL 或供应商 Key |

- mock 模式：不创建到公网的 socket；返回固定、Schema 合法、基于合成规则 id 的响应。
- live 模式：把模型响应当 `unknown`；不得把模型自由文本写入日志；Schema 失败返回 `schema-invalid`。
- 禁止用户配置上游 URL、模型名或供应商。
- 禁止静默降级到其他供应商或 mock（`live` 失败就是 `upstream-failed`/`timeout`/`schema-invalid`）。

## 8. 日志

允许字段：`ts`、`requestId`、`status`、`code`、`textLength`、`issueCount`、`latencyMs`、`mode`。

禁止字段与内容：`text`、`originalText`、`suggestedText`、`explanation`、Authorization、token、API Key、OA URL、document/session/frame id、fingerprint、模型原始响应、堆栈中的载荷。

## 9. ModelGatewayClient

```ts
interface GatewayTransport {
  postJson(input: {
    url: string;
    headers: Readonly<Record<string, string>>;
    body: string;
    timeoutMs: number;
  }): Promise<{ status: number; bodyText: string }>;
}

type GatewayClientSuccess = { ok: true; value: ValidatedGatewayResponse };
type GatewayClientFailure = { ok: false; error: GatewayErrorCode | 'transport-failed' | 'request-id-mismatch' };
```

- 基础 URL 冻结为 `http://127.0.0.1:8787`。
- 只 POST `/v1/review`；只发送四字段 JSON 与 `Authorization`、`Content-Type`。
- 先跑 Builder + 20000 上限，再调用 transport。
- 将 transport 抛错映射为 `transport-failed`；不重试。
- `200` 体作为 `unknown` 进入 `validateGatewayResponse`；再要求 `value.requestId === request.requestId`。
- 非 200：解析错误体，仅当形状恰好为契约错误体时采用其 `code`，否则 `transport-failed`。
- Client 不持有 OA/session/fingerprint；调用方不得把这些字段传入 transport。

## 10. 明确非目标

- 浏览器 `fetch`、Background、host permission、CORS；
- 产品 ReviewSession 取消/Abort UI；
- 真实 OA 正文、写入、多模型、长文分段。
