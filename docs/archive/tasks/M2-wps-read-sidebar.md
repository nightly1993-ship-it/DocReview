# Task Card：M2 WPS 只读与页面侧栏

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：已完成（父级命令验收 + Fresh Reviewer + 用户真实 OA 只读验收通过）
- **日期**：2026-08-24
- **完成日期**：2026-08-25
- **用户批准范围**：OA 顶层页 `http://192.168.1.2:8089/*`；WPS 编辑器 `http://192.168.1.7:8089/*`
- **真实测试页**：用户已打开专用测试文档，标签名为 `test`
- **真实验收结果**：正式扩展成功只读显示 5 个字符与有限预览；清除旧记录并重载后无新扩展错误；默认收起开关、展开/收起、结果保留与侧栏头部可见性均由用户确认；未编辑正文，未保存、提交或流转
- **用户批准的 UI 要求**：侧栏不得长期遮挡 OA；默认收起为小型“核稿”开关，用户可展开/收起，页面生命周期内保留当前只读结果，不持久化开关状态
- **用户批准的生命周期边界**：检测到的 frame 刷新/离开立即使旧结果失效；无法检测的同 frame SPA 切文档、renderer 崩溃或静默跨源跳转作为 M2 只读残余风险；M3/M4 使用前必须 fresh reread + fingerprint
- **用户批准的 HTTP 兼容边界**：优先 Web Crypto SHA-256；普通 HTTP 下 `crypto.subtle` 不可用时，允许无依赖、无网络的纯 TypeScript SHA-256 fallback，必须保持同一 framing 与 `sha256:` 格式
- **依据**：`PROJECT.md` 2.1、`docs/architecture/overview.md`、`docs/adr/ADR-002-trusted-wps-write.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/evidence/poc.md`

## 目标

完成 V0.1/M2：正式扩展在用户批准的 OA 地址中，以只读方式读取当前 WPS 文档正文，并在页面右侧显示隔离样式的 DocReview 侧栏。建立页面生命周期内的 DocumentSession，为后续只读 AI 核稿提供可信的本地快照。

## 范围

- 新建 M2 代码级 Contract，定义 WPS 只读命令、响应校验、错误码、大小边界和 DocumentSession 生命周期；
- 新增正式 WXT Content Script：Isolated 侧栏只匹配 `http://192.168.1.2:8089/*`，MAIN 只读入口只匹配 `http://192.168.1.2:8089/*` 与 `http://192.168.1.7:8089/*`；
- 在两个已批准地址的匹配 frame 中使用 Chromium MAIN world 读取现有 `window.WPSOpenApi`；
- 只调用 PoC 已验证的只读路径：`Application.ActiveDocument.Content.Text`；
- MAIN world 只暴露一个固定的“读取活动文档正文”能力，通过严格、限长的消息协议与 Isolated world 通信；
- 每个匹配的 MAIN frame 直接向顶层 MAIN 登记自身实例；顶层冻结登记表快照并定向读取所有已登记 frame；页面侧栏只能在顶层页面挂载一次；
- 创建页面内 DocumentSession：保存本地 session id、原始快照、规范化快照和本地 fingerprint；检测到 frame 实例变化/离开时旧 session 立即失效，下一次读取必须创建新 session id，不恢复旧结果；
- fingerprint 优先使用 Web Crypto SHA-256；`crypto.subtle` 不可用时仅使用本地纯 TypeScript SHA-256 fallback；两条路径必须覆盖完全相同的 `docreview.raw.v1\0${rawText}` UTF-8 framing 并产生相同结果；
- 使用 WXT `createShadowRootUi` + React 创建右侧核稿 UI：默认只显示不遮挡正文的小型“核稿”开关；用户展开后显示读取中、读取成功、读取失败和重新读取状态，并可再次收起；展开/收起不丢失当前页面内存中的只读结果；成功时只显示字符数与有限预览；
- 更新 Popup，使普通用户能看懂当前版本只读、不会修改文档；
- 更新 Manifest 源测试和构建验证，允许且只允许本任务批准的 Content Script；
- 使用纯函数、Fake WPS API 和 Vitest 覆盖协议、Adapter、Session、竞态和失败关闭行为；
- 在真实 OA 的 `test` 文档中完成只读验收。

## 非目标

- 不接入 DeepSeek、Gateway、Provider、认证、网络请求、重试或取消；
- 不实现 AI 核稿结果、规则目录、接受、忽略、定位、高亮或滚动；
- 不实现任何 WPS 写入、Range 写入、格式修改、Undo、保存、提交或 OA 流程流转；
- 不实现 Background Worker、storage、日志、遥测或正文持久化；
- 不实现多模型、长文分段、表格/分页解析或版式能力；
- 不新增或升级依赖；
- 不修改或运行 `probe-extension/` 的“可逆替换测试”。

## 允许修改

- `docs/tasks/M2-wps-read-sidebar.md`；
- 新建 `docs/contracts/M2-wps-read.md`；
- `PROJECT.md` 当前阶段状态；
- `config/manifest.ts`；
- `entrypoints/` 下正式 Popup、M2 Content Script、MAIN-world 只读入口和侧栏文件；
- `src/document/` 下 DocumentSession；
- `src/wps/` 下只读协议、Adapter 和协调器；
- `src/ui/` 下 M2 侧栏组件；
- `src/testing/` 下 M2 Fake；
- `tests/` 下 M2 测试与 Manifest 测试；
- `scripts/verify-build.mjs`。

未经再次批准不得修改：`package.json`、`pnpm-lock.yaml`、WXT/TypeScript/ESLint/Vitest 配置、`probe-extension/`、其他 ADR/Contract、Gateway/Resolver/ReviewSession 产品代码。

## 安全不变量

- 正式扩展访问范围必须精确限制为 OA 顶层页 `http://192.168.1.2:8089/*` 与 WPS 编辑器 `http://192.168.1.7:8089/*`；不得出现 `<all_urls>`、其他域名、通配主机或额外 `host_permissions`；
- 跨 frame 消息只允许在上述两个明确源之间路由；采用顶层 MAIN flat registry，每个批准 frame 直接向 `window.top` announce/depart，顶层只向已登记 WindowProxy 定向发送读取请求并直接接收绑定 frame instance 的结果；所有发送均使用精确 allowlist `targetOrigin`，禁止 `*`；
- **顶层 origin 固定、announce 不做探测**：顶层始终是 OA 顶层页，`frame-announce`/`frame-depart` 固定只向 `OA_TOP_ORIGIN = 'http://192.168.1.2:8089'` 这一个精确 origin 发送，不得再逐批准 origin 循环探测，避免对不匹配 targetOrigin 的浏览器控制台错误；`APPROVED_READ_ORIGINS` 仍含 1.2 与 1.7 用于注册、读取结果与 Manifest；
- 如果真实 WPS frame 使用这两个地址之外的源，立即失败关闭并询问用户，不得自行扩大权限；
- MAIN world 常驻代码只能识别、校验并执行固定的只读命令；不得包含写命令、任意 WPS 方法转发、任意脚本执行或动态属性调用；
- 只允许读取 `Application.ActiveDocument.Content.Text`；不得调用 `Range`、设置 `.Text`、Undo、保存或提交相关 API；
- 消息必须校验来源、命令、请求 id、frame instance id、数据形状和正文大小；解析器只接受契约声明的自有 data 属性（拒绝 accessor 且不执行 getter）；每次读取必须冻结 registry epoch 与全部已登记 frame，只有顶层本地分支和快照内所有 frame 都完成后才能聚合；缺少任一分支即 timeout，即使已有一个成功也不得 ready；多个成功 WPS frame 必须按“目标不明确”失败，不得任取一个；
- **announce-ack 握手**：子 frame 有界重发 `frame-announce`（固定 target `OA_TOP_ORIGIN`）直到收到匹配自身的 `frame-ack` 或 `pagehide`，避免顶层监听器启动较晚导致 frame 永久漏登记；顶层只在 registered/replaced/duplicate 时回 ack，容量/未批准拒绝一律不回 ack；`pagehide` 的 `frame-depart` 只发一个精确 origin（已捕获 ack origin 则用之，否则 `OA_TOP_ORIGIN`）；
- frame registry（`MAX_REGISTRY_FRAMES = 64`）与每 frame 已见 requestId 集合必须有固定容量；容量首次满后**永久锁死**（registry `isCapacityExhausted` 置真并推进 epoch），活动读取立即失败、ready 立即失效、后续所有读取立即失败，禁止淘汰旧记录使旧 frame/request 复活，也禁止遗漏 frame 后继续 ready；
- 原始正文、规范化正文和 fingerprint 只保存在当前页面内存；不得进入 storage、日志、DOM 属性、错误文本或 Popup；侧栏预览必须有固定上限；
- SHA-256 fallback 必须是无依赖、无 I/O 的本地纯函数；不得降级为非密码学 hash、不得改变 framing/编码/输出格式、不得把正文复制到其他上下文；Web Crypto 可用但执行失败时必须失败关闭，不能静默切换掩盖运行时异常；
- OA URL、frame 标识、DocumentSession id 和 fingerprint 不发送到任何网络目的地；本任务不允许网络调用；
- 检测到页面刷新、批准 frame announce 新实例、frame departing、Content Script 失效或读取期间 registry epoch 变化时，活动读取立即失败、ready 快照立即失效且旧 DocumentSession 不恢复；无法检测的同 frame SPA 切文档、renderer 崩溃或静默跨源跳转按用户批准记为 M2 只读残余风险；
- Shadow DOM 仅用于样式隔离；开关与侧栏按钮只能改变扩展 UI 状态，不得触发 OA/WPS 操作；收起后只保留固定尺寸的小按钮，不得覆盖正文主要区域；展开面板必须从 OA/WPS 固定顶部工具栏下方开始，头部、收起和关闭按钮不得被页面固定层遮挡；侧栏外的 OA 快捷键和编辑行为不应被拦截；
- 不读取 Canvas/SVG 内部 DOM，不初始化第二套 WPS，不覆盖 WPS 全局对象或原型；
- 真实 OA 验收只读；代理不得保存、提交、流转或修改正文。

## 验收标准

- 构建后的 Manifest 只有两个已批准地址的 Content Script 声明：MAIN 精确匹配两个地址，Isolated 只精确匹配 OA 顶层地址；无 `permissions`、`host_permissions`、`background`、`web_accessible_resources` 和 `<all_urls>`；
- MAIN-world 只读入口只在两个批准地址运行；每个批准 frame 直接向顶层 MAIN 登记，顶层只对 registry 快照做定向读取；顶层页面只出现一个侧栏；
- Fake WPS API 返回 `test\r` 时，DocumentSession 保存原始 `test\r`、规范化 `test\n` 和对应本地 fingerprint；
- SHA-256 fallback 通过标准已知向量、空文本/ASCII/中文/代理对/长输入测试；在 Web Crypto 可用环境中与其结果逐项一致；framing 版本、UTF-8 编码和 `sha256:` + 64 位小写十六进制格式保持不变；
- 合法读取后侧栏显示“只读”、字符数和有限预览 `test`，不把完整正文写入页面 DOM；
- 缺少 WPS API、ready/ActiveDocument/Content/Text 失败、返回非字符串、正文超限、registry 快照任一分支未完成、未批准源/错误 source/形状/instance/requestId、重复响应或多个成功 frame 时均显示普通人可理解的只读失败状态，且不产生部分 session；allowlisted 页面可观察或伪造同形状消息是已批准的 M2 只读残余风险，不得声称可全部识别；
- 同时发起两次读取时，旧请求的迟到结果不能覆盖新请求；读取期间 registry epoch 变化立即失败；ready 后检测到 frame 新实例或 departing 时快照立即失效，下一次读取生成新 DocumentSession id；
- registry 与 requestId 容量满后失败关闭且提示刷新页面；registry 首次满即永久锁死，旧记录不得淘汰或被重放复活；
- 页面初始只显示小型“核稿”开关；点击后展开侧栏，展开面板位于 OA/WPS 顶部工具栏下方且头部完整可见、收起按钮可点击；点击“收起”后恢复为开关；展开/收起至少往返两次均不重复挂载、不丢失当前结果、不重新读取、不影响文档；刷新页面后回到默认收起状态；
- 现有 M1 的 109 项测试继续通过，新增 M2 聚焦测试通过；
- 正式源码无 `fetch`、XHR、WebSocket、storage、正文日志或 WPS 写入代码；fallback 无依赖、无 I/O、无正文日志；
- 在真实 OA `test` 文档中观察到侧栏成功读取 `test`；刷新后建立新 session，仍不修改正文；
- 验收后再次确认文档正文仍为 `test`，不执行 OA 保存、提交或流转。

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

另需人工检查：

- `.output/chrome-mv3/manifest.json` 的访问范围和 Content Script 字段；
- 构建产物不含 `probe-extension/`；
- `package.json`、`pnpm-lock.yaml` 未变化；
- M2 正式源码不存在网络、storage、日志和 WPS 写入能力；
- 真实 OA 页面只出现一个侧栏，正文读取前后均为 `test`。

## 真实环境验收

1. 验收前由用户确认当前选中的浏览器标签名为 `test`，且这是专用测试文档；
2. 只加载正式构建，不运行隔离探针的写入按钮；
3. 刷新 `test` 页面，确认默认只显示小型“核稿”开关且不遮挡正文；点击开关展开侧栏，确认侧栏头部位于 OA/WPS 顶部工具栏下方、标题与“收起”按钮完整可见，再观察读取状态、字符数和预览；
4. 收起并再次展开，确认当前结果保留且未触发 OA/WPS 操作；使用“重新读取”验证第二次只读快照；
5. 刷新页面验证旧 session 不恢复，UI 回到默认收起状态；
6. 用户最终确认正文仍为 `test`；
7. 代理不点击 OA/WPS 的保存、提交、流转或任何正文编辑控件。

## 停止条件

- WPS 所在 frame 不匹配 `http://192.168.1.2:8089/*` 或 `http://192.168.1.7:8089/*`，需要新增地址或权限；
- 真实 OA 行为与 ADR、Contract 或 PoC 证据不一致；
- 必须新增生产依赖、Background、storage、网络目的地或更宽权限才能继续；
- 只能通过写入、Range、Undo、保存或编辑正文才能验证；
- 无法确认当前真实 OA 标签是专用 `test` 文档；
- 发现任何可能修改正文或触发 OA 流程的行为。

## 残余风险

- PoC 只验证过 `test\r` 单段短文本；中文多段、表格、分页和长文档仍未验证；
- MAIN world 与页面共享环境，页面可以观察或干扰只读消息，因此所有输入仍按不可信处理；
- 纯 TypeScript SHA-256 增加了本地算法实现面；以标准向量、Web Crypto 交叉验证和 framing 回归测试控制风险，但不把 M2 指纹提升为写入授权；
- 本任务只支持当前 Chrome 环境；Chromium MAIN-world Content Script 的跨浏览器兼容不在 M2 范围；
- 可检测的 frame announce/departing 会失败关闭；同一 WPS frame 内无事件的 SPA 文档切换、renderer 崩溃且无 pagehide、或静默跳到未批准源可能无法立即检测，属于用户已接受的 M2 只读残余风险；M3/M4 使用任何快照前必须 fresh reread 并核对 fingerprint；
- registration quiet period 不是绝对完备证明；任何迟到登记都必须使活动读取失败或已发布快照失效；
- Shadow DOM 隔离样式但不构成写入授权；M4 仍需独立的可信用户确认与 one-shot 写事务。
