# Contract：M2 WPS 只读 / DocumentSession / 侧栏

- **里程碑**：M2 WPS 只读 + 页面侧栏（V0.1）
- **状态**：与 M2 代码实现同步
- **依据**：`PROJECT.md` 2.1、`docs/architecture/overview.md` §里程碑归属、`docs/adr/ADR-002-trusted-wps-write.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/evidence/poc.md`
- **批准访问范围**：OA 顶层页为 `http://192.168.1.2:8089/*`。WPS 编辑器支持 `http://192.168.1.7:8089/*` 和 `http://10.20.11.21:65501/*`（2026-12-28 用户授权新增并保留旧址）。
- **批准生命周期边界**：检测到的 frame 刷新/离开立即使旧结果失效；无法检测的同 frame SPA 切文档、renderer 崩溃（无 pagehide）或静默跨源跳转作为 M2 只读残余风险；M3/M4 使用任何快照前必须 fresh reread + fingerprint
- **批准 HTTP 指纹边界**：优先 Web Crypto SHA-256；普通 HTTP 下 `crypto.subtle` 不可用时允许无依赖、无网络的纯 TypeScript SHA-256 fallback，保持同一 framing 与 `sha256:` 格式；Web Crypto 可用但执行失败时必须失败关闭，不静默回退

本文档只定义 M2 代码级类型、消息协议、flat registry 路由、聚合、错误枚举与 DocumentSession 生命周期；不定义 AI 接入、Gateway、传输、认证或写入事务（归 M3/M4）。

## 1. 信任边界

- 页面与 MAIN world 都不是授权来源：所有输入按不可信处理。
- 正文读取只使用上述三个精确来源。站点权限、MAIN 脚本匹配范围和读消息的来源列表共用 `src/wps/origins.ts`。只有 OA 顶层能协调读取，WPS 编辑器只能作为子页面参与。
- 正文、规范化正文与本地 fingerprint 只保存在当前页面内存；不进入 storage、日志、DOM 属性、错误文本或 Popup；侧栏预览固定上限 `MAX_PREVIEW_CHARS = 200`。
- OA URL、frame 标识、DocumentSession id 与 fingerprint 不发送到任何网络目的地；M2 无网络调用。跨 frame 路由只在页面消息通道进行，路由决策只用批准的精确 origin，绝不把 origin 写入正文/载荷。
- 所有 `window.postMessage` 调用使用精确 `targetOrigin`，且只从 `APPROVED_READ_ORIGINS` 中选择，绝不使用 `*`。
- 安全随机 id（`crypto.randomUUID` 或 `crypto.getRandomValues`）不可用时失败关闭（抛出），不提供 `Math.random`/`Date.now` 回退。

### 残余风险（M2 接受范围）

- 同源/已批准页面可以观察或干扰页面消息通道（读取 `requestId`、伪造同形状结果、干扰事件）；这在 M2 只读且无网络、无写入的边界内作为残余风险接受。**不使用 Background、不扩大权限、不声称页面消息具有密码学身份认证。**
- 严格协议仍拒绝：未批准源、错误 source、错误形状、超限、迟到、重复、错误 `requestId`/`frameInstanceId` 的结果；伪造的成功正文只能影响本地只读快照展示，无法触发任何写入或网络行为。**不得声称“所有伪造均可识别或丢弃”**：allowlisted 页面在持有当前 `requestId` 时仍可伪造同形状成功结果。
- 可检测的 frame announce/departing 会失败关闭；同一 WPS frame 内无事件的 SPA 文档切换、renderer 崩溃且无 pagehide、或静默跳到未批准源可能无法立即检测，属于用户已接受的 M2 只读残余风险。M3/M4 使用任何快照前必须 fresh reread 并核对 fingerprint。
- registration quiet period 不是绝对完备证明；任何迟到登记都会使活动读取失败或已发布快照失效。
- 纯 TypeScript SHA-256 增加了本地算法实现面；以标准向量、Web Crypto 交叉验证和 framing 回归测试控制风险，但 M2 指纹只用于本地快照比对，不构成任何写入或网络授权。

## 2. WPS 只读命令（唯一固定路径）

MAIN world 只实现且只执行以下固定读取路径：

```text
window.WPSOpenApi.Application.ActiveDocument.Content.Text
```

- 每个属性以字面量名访问并 `await`（WPS 属性访问返回 thenable）。
- 禁止：`Range`、`.Text` 赋值、`Undo`、保存、提交、格式写入、任意 WPS 方法转发、动态属性访问、任意脚本执行。
- 不初始化第二套 WPS、不读取 Canvas/SVG 内部 DOM、不覆盖 WPS 全局对象或原型。

### 错误枚举 `WpsReadErrorCode`

`no-wps-api` | `api-unsupported` | `not-string` | `text-too-large` | `invalid-message` | `unknown` | `capacity-exhausted` | `read-limit-exceeded`

### 聚合错误枚举 `ReadOutcomeErrorCode`

`WpsReadErrorCode` 全部值 + `ambiguous-source` | `timeout` | `document-changed`

### 大小限制

- `MAX_TEXT_LENGTH = 500_000`（UTF-16 code unit）：单次正文快照上限；超限拒绝而非截断。
- `MAX_REQUEST_ID_LENGTH = 64`，格式 `[A-Za-z0-9_-]{1,64}`。
- `MAX_FRAME_INSTANCE_ID_LENGTH = 64`，格式 `[A-Za-z0-9_-]{1,64}`。

## 3. 消息协议与 flat registry（window.postMessage + 同帧 CustomEvent）

所有消息信封带 `ns: 'docreview'`、`v: 1`。所有接收方先经对应 `parse*` 校验；`isPlainObject` 只接受原型为 `Object.prototype` 或 `null` 的普通对象；**所有解析器都做 exact-key 校验**：只接受契约声明的自有字符串键，要求每个键都是自有 **data property**（拒绝 accessor/setter 且不执行 getter，拒绝缺失键、额外键、非枚举额外键与 symbol 键）。所有发送方使用精确 `targetOrigin`，从 `APPROVED_READ_ORIGINS` 中选择，不得使用 `*`。子 frame 的 `frame-announce` 和 `frame-depart` 只发往 `OA_TOP_ORIGIN`。

### 消息类型

| 类型 | 方向 | 关键字段 |
|---|---|---|
| `read-request` | Isolated → 顶层 MAIN | `requestId`, `maxTextLength` |
| `frame-announce` | 每个 MAIN frame → 顶层 | `frameInstanceId` |
| `frame-depart` | 每个 MAIN frame → 顶层（pagehide） | `frameInstanceId` |
| `frame-ack` | 顶层 MAIN → 已登记 frame | `frameInstanceId` |
| `frame-read-request` | 顶层 MAIN → 每个已登记 frame | `requestId`, `frameInstanceId`, `maxTextLength` |
| `frame-read-result` | 每个 frame → 顶层 | `requestId`, `frameInstanceId`, `ok`, `text?` / `errorCode?` |
| `read-result`（最终） | 顶层 MAIN → Isolated | `requestId`, `ok`, `text?` / `errorCode?`（`ReadOutcomeErrorCode`） |
| `document-invalidated` | 顶层 MAIN → Isolated | 无载荷 |

- 失败分支的 `errorCode` 必须是声明枚举之一；非法 `errorCode` 直接拒绝整条消息（丢弃），**绝不转写为 `unknown`**。`unknown` 只允许由合法发送方显式选择（用于无法归类到具体错误的情况）；解析器不得自行补写该值。
- 成功/失败联合（`frame-read-result`、`read-result`）先按两套精确 data-key 形状判别，再读取任何值；解析器在任何值读取前完成 exact-key/data-property 检查，因此 getter 永不被执行，`ok` 判别字段不会被提前读取。

### 登记与生命周期（`src/wps/frame-registry.ts`）

- 每个批准源 MAIN frame 启动后生成安全 `frameInstanceId`，直接向 `window.top` 发送 `frame-announce`。顶层始终是 OA 顶层页，其 origin 固定为 `OA_TOP_ORIGIN = 'http://192.168.1.2:8089'`（Isolated 侧栏只在该 origin 运行，WPS 编辑器是子 frame），因此 `frame-announce` 只向这一个精确 `targetOrigin` 发送，**不做逐批准 origin 探测**，浏览器不会对不匹配 targetOrigin 记录错误。
- **announce 握手（防漏登记）**：子 frame 先用 `location.ancestorOrigins` 末项判断顶层源（`shouldAnnounceToTop`）：已知且不是 `OA_TOP_ORIGIN` 时不发 announce/depart（无 OA 注册表可回 ack，避免 targetOrigin 不匹配错误）；无法获知时照常发送。允许发送时立即 announce，然后按 `announceRetryDelayMs` 重发：前约 10 秒每 `ANNOUNCE_RETRY_MS = 250` ms（覆盖顶层延迟初始化），之后翻倍退避到 `ANNOUNCE_RETRY_MAX_MS = 4000` ms 稳定慢速，不永久停止；页面重新可见时重启快速窗口。直到收到来自 `window.top`、来源为 `OA_TOP_ORIGIN`、匹配自身 `frameInstanceId` 的 `frame-ack`，或 `pagehide`。（2026-10-02 安全与稳定加固 ④）顶层只在 registry 返回 `registered`/`replaced`/`duplicate` 时向该 `WindowProxy` 的精确 `event.origin` 回 `frame-ack`；`rejected-capacity`/`rejected-unapproved` 一律不回 ack（被拒绝的 frame 不会被告知登记成功）。
- `pagehide` 时发送 `frame-depart`，回发目标为 `departTargetOrigin(topOrigin)`：已捕获 ack 的 `topOrigin` 时用该精确 origin，否则用固定 `OA_TOP_ORIGIN`；同样只发一个精确 origin，不做探测。
- 新读取通过账本校验后、决定登记等待期前，顶层检查已登记的子窗口。只有 `closed === true` 且 `parent === null` 才按对应实例的离开处理，递增 epoch 并重新等待 600 ms。访问异常、单项信号或超时均不得删除分支。不能从已冻结的读取中移除分支，也不能解除容量锁定。
- 顶层 `FrameRegistry` 以 `WindowProxy` 为键、固定容量 `MAX_REGISTRY_FRAMES = 64`（真实页面约 22 frame，留有裕量）：
  - 新 source → `registered`，epoch+1；
  - 同 source 新 instance → `replaced`（旧实例被替换），epoch+1；
  - departing → `departed`，epoch+1；
  - 重复 announce/depart → `duplicate`，epoch 不变；
  - 新 source 且容量满 → `rejected-capacity`，**首次即永久锁死**：`isCapacityExhausted` 置真、epoch+1，此后任何新 source 都拒绝且不再变更状态；**绝不淘汰旧记录**（旧 frame 不会复活），也不允许遗漏 frame 后继续 ready；
  - 未批准 origin → `rejected-unapproved`（监听器在 `event.origin` 预检后不可达）。
- 新 source、同 source 新 instance、departing 都递增 `registryEpoch`。顶层对任何非 `duplicate` 变化调用失效逻辑：一旦 `isCapacityExhausted`，活动读取（quiet/frozen）立即以 `capacity-exhausted` 失败、已发布 ready 快照立即 `document-invalidated`，且后续所有读取都立即 `capacity-exhausted`；否则若活动读取已冻结在旧 epoch → 立即以 `document-changed` 失败；若已发布 ready 快照 → 发送 `document-invalidated`。

### 每帧 request-id 账本（`src/wps/request-ledger.ts`）

- 每个 frame/page lifetime 维护固定容量 `MAX_TRACKED_REQUEST_IDS = 4096` 的已见 `requestId` 集合。
- 容量包含首次读取、定位复读及写前/写后复核。原 M2 只读预算 32 不适合连续核稿，调整为 4096；保持有限内存与全部已见 id 的终身重放拦截。
- 容量满后账本内部仍返回 `capacity-exhausted`，顶层/子帧将其映射为专用 `read-limit-exceeded`；**不得淘汰**；旧 id 重放永远 `duplicate`（不重新读取、不重新转发）。registry 的 64 frame 上限与永久锁死不变，继续报告 `capacity-exhausted`。

### 读取流程（顶层 MAIN 编排）

1. Isolated 生成 `requestId`，自投 `read-request`（精确 `targetOrigin = OA origin`）。
2. 顶层 MAIN 校验来源（`event.source === window`、`event.origin === ownOrigin`）、在账本记录 `requestId`（重复拒绝；满则最终 `read-limit-exceeded`）。
3. 首次读取、上次读取失败或 registry epoch 变化后，等待有界 registration quiet period（`QUIET_PERIOD_MS = 600`），期间迟到 announce 被吸收进快照。2.1.56 起，只有同一 epoch 已完成成功读取，后续请求才省去重复等待；每次仍冻结新快照、重新读取全部分支，不复用旧正文。冻结后迟到 announce 仍使活动读取或已发布快照失效。
4. 冻结 `registryEpoch` 与 registry 快照；本地顶层 frame 作为本地分支直接读取。
5. 向快照中每个非本地 frame 的 `WindowProxy` 用其记录的精确 origin 发送 `frame-read-request`（绑定 `requestId`、该 frame 的 `frameInstanceId`、`maxTextLength`）。
6. 每个子 frame 只接受 `event.source === window.top`、`event.origin === OA_TOP_ORIGIN`、`frameInstanceId` 等于自身的请求，读取后直接返回顶层 `frame-read-result`（回发目标用收到的 `event.origin`，即顶层 origin）。
7. 顶层只接受快照中匹配 source、origin、instance、`requestId` 的首个结果；本地与全部快照 frame 都完成后才聚合。
8. 读中 `registryEpoch` 变化 → `document-changed`。

### 聚合（`src/wps/read-aggregator.ts`）

只有本地分支与快照内所有 frame 分支都完成才能聚合；`deadline`（`READ_TIMEOUT_MS = 3000`）到达时任一分支未完成必须 `timeout`，即使已有成功也不得 `ready`：

| 情况 | 最终 `read-result` |
|---|---|
| 恰好 1 个成功 | `ready`，采纳其正文 |
| 多于 1 个成功 | `failed(ambiguous-source)`，绝不任取一个 |
| 0 个成功但有失败 | `failed(首个失败 errorCode)` |
| deadline 有分支未完成 | `failed(timeout)` |
| 读中 registry epoch 变化 | `failed(document-changed)` |
| 任一账本容量满（优先于其他 frame 的成功结果） | `failed(read-limit-exceeded)` |
| registry 容量满 | `failed(capacity-exhausted)` |

未通过 source/origin/instance/`requestId`/形状绑定、重复、迟到或请求已结束后的结果一律丢弃。**不得声称“所有伪造均可识别或丢弃”**：allowlisted 页面在持有当前 `requestId` 时可伪造同形状成功结果，这是已接受的 M2 只读残余风险（见 §1）；伪造正文只能影响本地只读快照展示，无法触发任何写入或网络行为。

## 4. DocumentSession（页面生命周期）

```ts
interface DocumentSessionSnapshot {
  id: DocumentSessionId;
  status: 'reading' | 'ready' | 'failed';
  rawText: string | null;
  normalizedText: string | null;
  fingerprint: string | null;
  charCount: number | null;
  preview: string | null;
  errorCode: DocumentReadErrorCode | null;
}
```

- `DocumentReadErrorCode = ReadOutcomeErrorCode`。
- `rawText`：WPS 原始正文；`normalizedText`：行尾归一化（`\r\n`/`\r` → `\n`，见 M1 Normalizer）；`fingerprint`：本地 SHA-256（`sha256:` + 64 位小写十六进制），覆盖原始正文表示。

### 指纹 SHA-256 来源（`src/document/fingerprint.ts` + `src/document/sha256.ts`）

- framing 固定为 UTF-8 编码的 `docreview.raw.v1\0${rawText}`，输出 `sha256:` + 64 位小写十六进制；两条路径结果必须一致。
- 优先 `crypto.subtle.digest('SHA-256', data)`。仅当 `crypto.subtle`（或其 `digest` 方法）确实不可用时，才使用 `src/document/sha256.ts` 的纯 TypeScript SHA-256（FIPS 180-4）。
- Web Crypto 可用但 `digest` reject/throw 时，错误向上传播（失败关闭），**绝不静默切换到 fallback**。
- 纯实现是无依赖、无 I/O 的本地函数，正确处理 64 字节分组、`0x80` 填充、64 位 big-endian 位长与 32 位无符号运算；以 NIST/FIPS 已知向量、Node `crypto` 交叉验证和 framing 回归测试控制风险；其残余风险见 §1 残余风险。`fingerprintRawText` 的 `cryptoSource` 参数仅供测试注入。
- `charCount = normalizedText.length`；`preview = normalizedText.slice(0, 200)`。
- **每次读取创建新的 DocumentSession（新 id）**；旧 session 被丢弃。检测到 frame 生命周期变化后旧 DocumentSession 立即失效，下一次读取必须 new session/new id，不恢复旧结果。
- **读取代次（generation）与原子提交**：每次 `startReading()`/`invalidate()` 递增代次。`acceptRawText` 先在局部变量完成规范化和 fingerprint，再在 fingerprint 完成后复核代次仍为当前代次且状态为 `reading`，才原子提交正文、规范化文本、fingerprint 与 `ready`；旧读取的成功或失败（含 fingerprint 拒绝）不得覆盖新读取。关闭侧栏或 Content Script invalidation 调用 `invalidate()`，使在途结果失效。
- 会话 id 由 `createSecureRandomId()`（`crypto.randomUUID` 或 `crypto.getRandomValues`）生成，不可用时失败关闭；绝不离开当前页面。

## 5. 侧栏（默认收起，本标签页内记住展开）

- 只允许顶层页面挂载一个 Shadow DOM 核稿 UI（`createShadowRootUi`，`alignment: 'top-right'`，`isolateEvents: true` 隔离键盘事件冒泡，CSS 内联于 Shadow Root，不产生 `web_accessible_resources`）。
- **默认收起**：页面加载后只渲染一个固定尺寸、低遮挡的右侧中部“核稿”按钮（`aria-label` 展开 DocReview 核稿助手），不遮挡正文，也不与页面底部 OA 控件重叠；点击后展开 300px 侧栏。
- 展开侧栏头部提供“收起”按钮（回到小型开关）与“关闭”按钮（永久移除整个 UI 并失效 session）。**收起只切换页面内存 UI 状态**：不重新读取、不新建 DocumentSession、不丢失当前 reading/ready/failed snapshot；展开/收起往返不重复挂载。
- **记住展开状态**（2.1.69，用户 2026-11-11 同意；此前刷新后一律回到收起、不使用 storage）：用户点击展开时，在顶层页面本标签页的 `sessionStorage` 写入 `docreview.sidebar-pane=expanded`，点击收起时删除；页面加载时读到该值则直接以展开状态挂载（等同用户点开，按既有规则读取公文）。只在用户点击时读写这一个键，不存正文、建议、会话或任何公文信息；不使用扩展存储（内容脚本的扩展存储禁令不变）；存储不可用时按默认收起。新开标签页仍默认收起，关闭标签页即清除。纯函数 `readRememberedPane`/`rememberPane` 在 `src/ui/sidebar-state.ts`。
- **展开面板不被顶部固定层遮挡且无视口约束冲突**：垂直位置与 z-index 由 `src/ui/sidebar-layout.ts` 的单一常量与公式提供——`SIDEBAR_SAFE_TOP_PX = 172`（低于当前 OA/WPS 固定顶部工具栏）、`SIDEBAR_SAFE_BOTTOM_GAP_PX = 8`、`SIDEBAR_MIN_HEIGHT_PX = 120`、`SIDEBAR_MIN_USABLE_HEIGHT_PX = 40`（视口高度 ≥48px 时保留的最小可用高度）、`SIDEBAR_MAX_Z_INDEX = 2147483647`（CSS 最大整数，不覆盖浏览器 UI）。`expandedSidebarStyle()` 以内联样式应用到展开面板；Shadow UI host（`wps-reader.content.tsx`）与收起的“核稿”按钮使用同一 `SIDEBAR_MAX_Z_INDEX`。
  - **单一同源 CSS 自定义属性**：`bottom`/`top`/`max-height`/`min-height` 全部读取同一组自定义属性，浏览器各自解析一次、永不互相矛盾：
    - `--docreview-sidebar-bottom = min(8px, 100vh)`；
    - `--docreview-sidebar-top = max(0px, min(172px, calc(100vh - var(--docreview-sidebar-bottom) - 40px)))`；
    - `--docreview-sidebar-available = max(0px, calc(100vh - var(--docreview-sidebar-top) - var(--docreview-sidebar-bottom)))`；
    - `top = var(--docreview-sidebar-top)`、`bottom = var(--docreview-sidebar-bottom)`、`max-height = var(--docreview-sidebar-available)`、`min-height = min(120px, var(--docreview-sidebar-available))`。
    `max(0px, …)` 保证任意视口（含 0px）下 `top`、`bottom` 与可用高度均非负；`min(120px, …)` 保证 `min-height ≤ max-height`/可用高度，绝无负值或冲突约束。
  - **降级规则**：视口高度 ≥48px 时保持 `bottom=8px` 并保留至少 40px 可用高度，正常桌面 `top=172px`；视口高度 <48px 时不再承诺 40px，`bottom` 随 `100vh` 缩小，面板使用全部剩余可用高度，且所有值非负、`min-height` 不超过可用高度。
  - **纯数值等价**：`resolveExpandedSidebarLayout(viewportHeight)` 按完全相同的降级公式计算，边界测试覆盖 1290/300/250/180/100/48/47/8/0 视口，并与 CSS 公式逐项对照，断言所有值非负、`minHeight ≤ availableHeight`、`top + bottom + availableHeight ≤ viewport`，≥48 保留 40px、<48 使用全部剩余高度。
  - 宽度/`max-width`/盒模型仍留在 `sidebar.css`，与内联布局不重复冲突。
  - 宽度/`max-width`/盒模型仍留在 `sidebar.css`，与内联布局不重复冲突。
- 状态文案面向普通用户：读取中 / 已只读读取（字符数 + 有限预览）/ 可理解的失败原因（含 `document-changed` 与 `capacity-exhausted`）；提供“重新读取”（仅展开时可见）与“关闭”。
- 侧栏只展示本地快照；开关、收起、重新读取、关闭按钮只影响扩展 UI，不触发 OA/WPS 操作。
- 纯状态接缝 `src/ui/sidebar-state.ts`（`SidebarPaneState`/`toggleSidebarPane`）、布局契约 `src/ui/sidebar-layout.ts`（`expandedSidebarStyle`）与 `react-dom/server` 静态渲染测试覆盖默认收起、展开面板、safe-top/max z-index/小视口约束、按钮文案/aria 与快照展示；不新增 jsdom 依赖。

## 6. 明确非目标（M2 不实现）

- DeepSeek、Gateway、Provider、认证、网络请求、重试、取消；
- AI 核稿结果、规则目录、接受/忽略、定位、高亮、滚动；
- 任何 WPS 写入、Range 写入、格式修改、Undo、保存、提交或流程流转；
- Background Worker、storage、日志、遥测、正文持久化；
- 多模型、长文分段、表格/分页解析、版式能力；
- 新增依赖、权限、host permission、`web_accessible_resources`、`<all_urls>`；
- 同 frame SPA 切文档、renderer 崩溃（无 pagehide）、静默跨源跳转的绝对检测；
- `experiments/wps-probe/` 的“可逆替换测试”及其写入逻辑。

2.1.5 UI 将读取账本容量与编辑器登记容量分开说明，定位与写前复读也展示同一容量原因；不因容量失败清空账本、跳过复核或自动刷新公文页。


## 2.1.30 已核对构建的修订稳定读取

2026-12-28 起，已核对构建指完整匹配旧版 4 个或新版 8 个宿主资源名中的一整组。名称见 `src/wps/revision-stable-read.ts`，现场依据见 [PoC](../evidence/poc.md)。跨组凑数无效，站点权限也不能代替构建检查。M4、M7、M8 和实时编号共用这一判断，各自的文档和操作校验仍然生效。

命中已核对构建时，在公开 `Content.Text` 后执行只读核对。实测公开全文依赖final.specHidden缓存，缓存由glyph排版的load/updateHidden逐页更新，未排版时可能含删除修订。

- 公共全文必须与同宿主当前specHidden读取完全一致，原始主文档长度与文本相符；完整字符段连续覆盖主文档，受长度和数量上限保护。
- 使用宿主viewSettings.utils.isRevisionHiddenChp判断应隐藏修订，结合既有隐藏区间，在本地字符串上取区间并集；没有关键词过滤、视图修改、修订接受/删除或宿主缓存更新。
- 匹配构建但快照/元数据不一致失败关闭；未知构建维持既有公开API路径，不继承当前修复验收。
- 处理仅改变读入快照；M4原始指纹、唯一定位、Range复核和写后验证继续，不增加修订区域自动写入能力，不对隐藏修订做猜测坐标补偿。

## 2.1.56 接口初始化恢复

顶层和子 frame 都在每次真正读取时从固定 `window.WPSOpenApi` 路径获取当前引用，同一次读取内部保持该引用；接口晚于 document_idle 初始化或替换后可由用户重新读取恢复。不增加接口初始化、任意方法转发或后台重试。
