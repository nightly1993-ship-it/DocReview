# DocReview 全面审计（只读）｜基线 2.1.64｜2026-11-02

- 审计对象：当前工作区（含未提交改动：128 个已修改/删除文件 +4487/−4530 行，另有未跟踪文件），`package.json` 版本 2.1.64，manifest `version_name` 为“2.1.64 试用候选”。
- 方式：主 Agent 通读 PROJECT §4/§5、ADR-002/003/004、M4、M8，亲自核对写入、恢复、编号转换、版式套用、表格适配、消息来源、存储与权限撤销的代码；三个只读子代理分别扫描“安全/消息/网络”“诊断白名单与删除文件引用”“测试/版本/构建闸门”，其结论只作线索，下表每条 P2 及以上发现都由主 Agent 读代码确认，能复现的已在 `.tmp-check/` 写最小测试复现（结束前已删除）。
- 边界：未连真实 OA，未重载扩展，未调用任何模型或供应商接口，未读写真实公文。未修改源码、测试、配置与既有文档。基线 `build` 按要求运行，会用同一工作区重新生成 `.output/chrome-mv3`（版本仍为 2.1.64）和 `.output/wps-desktop-check`。

## 1. 结论

**总体评价**：三条会改动公文的路径（文本写入与恢复、编号转换、版式套用含表格适配）在“请求已派发后结果不明”时都会锁定本页写入，本轮没有找到放行分支；`allFrames` 不出现在任何写路径，常驻 MAIN 只读，模型载荷不含 URL 或各类标识，Key 只在扩展可信上下文读写，失败不换供应商或型号。**没有发现 P0/P1**。问题集中在诊断信息准确性、侧栏文字违背“只说普通用户语言”的产品规则、权限撤销的一个失败开放分支、若干测试与构建闸门缺口，以及较多文档漂移。

**可否继续试用**：可以继续在测试副本上试用 2.1.64。但 2.1.64 的重点是收集“套用无法确认”的诊断，而 A-01 会让表格适配阶段失败时的段序号指向遍历结束位置、不是出错的表格。读这一项诊断时要知道这个偏差，或者先修 A-01。

**最需要先处理的 5 个问题**：

1. **A-01**：表格适配失败时，诊断 `layout.applyFailure` 的段序号是段落遍历结束时的位置，不是出错表格的序号。这会直接误导当前 2.1.64 的现场排查。
2. **A-02**：侧栏显示原始错误码和实现细节（`[range-mismatch]`、`阶段：content`、`Range N 字`、“首个差异位置”“行单位原始值”），违反 PROJECT §1。
3. **A-03**：存储里的档案列表一旦不是数组，权限清理会撤销全部精确授权，违反 `origin-pruning.ts` 自述的“存储不可靠即跳过”。
4. **A-04（疑似）**：已核对构建上，原生表格判定读不出结论时，会回落到公开接口探测。合同写的是“已核对构建由原生段落模型判定”。
5. **A-05**：关键安全路径测试有缺口：消息来源测试漏掉 `docreview-numbering-convert`（写路径）和 `docreview-numbering-read`；常驻 MAIN 不含写命令既没有测试也没有构建闸门；10000 段上限无测试；套用锁定分支只测了纯函数。

数量：P0 0 条，P1 0 条，P2 6 条，P3 12 条。

## 2. 基线检查结果

| 检查 | 结果 | 用时 | 摘要 |
|---|---|---|---|
| `lint` | 通过 | 3 秒 | `eslint . --max-warnings 0` 无输出 |
| `typecheck` | 通过 | 2 秒 | `tsc --noEmit` 无错误 |
| `test` | 通过 | 43 秒 | 141 个文件、2077 项全部通过；无 `.skip/.only/.todo` |
| `test:scenarios` | 通过 | 9 秒 | 15 个文件、421 项；脚本列出的 14 个路径与 `tests/scenarios` 目录均存在 |
| `build` | 通过 | 约 1 秒 | 26 个文件、971.66 kB；`verify-build` 通过：固定 ID、权限 `storage/scripting/webNavigation/identity`、固定 hosts 为 DeepSeek 与两个 OA/WPS 地址、无 `<all_urls>`、无可网页访问资源、内容脚本不访问扩展存储 |
| `desktop:build` | 通过 | 不到 1 秒 | 83 个模块，输出到 `.output/wps-desktop-check` |

工作区状态：

- 已删除：`src/layout/automatic-heading.ts`、`src/layout/classify.ts`、`src/layout/docx-paragraph-metrics.ts`、`src/layout/table-prefixes.ts` 及其测试，`tests/layout/audit-evidence.test.ts`，`docs/tasks/wps-desktop-skeleton.md`，`wps-desktop/public/ribbon.xml`（已移到未跟踪的 `wps-desktop/ribbon.xml`，`vite.config.mjs` 读取新位置）。
- 引用核查：已没有代码或测试导入被删除的模块，相对导入全部能解析，`vitest.config.ts` 用通配符，`package.json` 场景清单无失效路径。剩余的只是注释和文档里的旧名字，见第 5 节。
- 未跟踪的生产代码包括 `src/wps/one-shot-numbering-convert.ts`、`src/wps/one-shot-numbering-read.ts`、`src/review/numbering-messages.ts`、`src/layout/docx-archive.ts`、三个 provider 模块、`scripts/desktop-sync.mjs` 及大部分 `wps-desktop/src/`（见 A-14）。

## 3. 发现总表

| 编号 | 级别 | 维度 | 位置 | 问题 | 可信度 |
|---|---|---|---|---|---|
| A-01 | P2 | 4.7 诊断 / 4.3 版式 | `src/wps/one-shot-layout-apply.ts:169-173, 3580, 4099` | 表格适配阶段失败时，诊断段序号沿用最后遍历的段落位置 | 已确认（复现） |
| A-02 | P2 | 4.7 诊断与用户语言 | `entrypoints/wps-reader.content.tsx:1351, 1419-1428, 1655`；`src/wps/one-shot-live-layout-read.ts:96` | 侧栏显示错误码与实现细节 | 已确认 |
| A-03 | P2 | 4.6 网络 / 权限 | `entrypoints/background.ts:632-637`；`src/review/provider/provider-store.ts:129` | 档案存储不是数组时，权限清理撤销全部精确授权 | 已确认（复现） |
| A-04 | P2 | 4.3 版式 | `src/wps/one-shot-layout-apply.ts:2896-2986` | 已核对构建上，原生表格判定不明时回落到公开接口探测 | 疑似 |
| A-05 | P2 | 4.10 测试 | `tests/review/sender-policy.test.ts:23-27` 等 | 关键安全路径测试有缺口，部分断言过弱 | 已确认 |
| A-06 | P2 | 4.1 不变量 7 | `entrypoints/background.ts:700-704`；`src/review/provider/storage-access.ts:18-29` | `storage.local` 访问级别限制的结果被忽略，失败时无任何处理 | 疑似（需现场验证） |
| A-07 | P3 | 4.7 诊断 | `entrypoints/wps-reader.content.tsx:2000-2002, 2088-2090, 1800-1805`；`src/ui/diagnostics.ts:101-102` | 编号转换注入前被拒时原因变成 null；另有几处错误码在进入诊断前被替换或缺失 | 已确认（复现） |
| A-08 | P3 | 4.5 消息边界 | `entrypoints/background.ts:408, 446, 479`；`src/review/background-handler.ts:339-372`；`src/review/messages.ts:259-279` | 版式读取/套用、编号标签的 MAIN 结果未经校验直接透传；错误信封的 `error` 只限长度 | 已确认 |
| A-09 | P3 | 4.6 模型接入 | `src/review/provider/api-adapters.ts:525-559, 838-859, 654` | 旧流式解析把 `length` 等也当作完成；Codex 夹具解析接受只有 `[DONE]` 的结束；对话因长度截断被报成 `empty-content` | 已确认 |
| A-10 | P3 | 4.11 代码健康 / 4.8 同步 | `src/wps/one-shot-document-bytes-read.ts`；`entrypoints/background.ts:386-410`；`wps-desktop/sync-map.json` | 死代码，同步映射登记了不用的文件、漏了实际使用的文件 | 已确认 |
| A-11 | P3 | 4.8 桌面版边界 | `scripts/desktop-boundary-gate.mjs:19-20, 59` | 边界闸门的正则有漏洞，且只在测试中运行 | 已确认 |
| A-12 | P3 | 4.1 / 4.4 | `src/wps/one-shot-live-layout-read.ts:16, 69-71, 381-386` | MAIN 实时版式缓存挂在页面全局对象上，页面脚本可读可改 | 已确认 |
| A-13 | P3 | 4.9 许可证 | `docs/third-party-notices.md`；构建产物 | 缺少 React/React-DOM（MIT）的许可声明 | 已确认 |
| A-14 | P3 | 4.11 维护 | 工作区 | 2.1.56 之后的大量改动和多份生产代码未纳入版本库 | 已确认 |
| A-15 | P3 | 4.11 代码健康 | `src/wps/one-shot-layout-apply.ts:136-4111`；`entrypoints/wps-reader.content.tsx:178-2277` | 两个超长函数（约 3976 行、2100 行） | 已确认 |
| A-16 | P3 | 4.6 网络 | `src/review/auth/redirect-locked-fetch.ts:257-258` | 敏感 POST 没有显式 `credentials: 'omit'` | 疑似（加固项） |
| A-17 | P3 | 4.6 权限 | `entrypoints/background.ts:619-626` | 新授权记录在 `storage.session` 中读改写，没有加锁 | 已确认（低概率） |
| A-18 | P3 | 4.7 隐私 | `src/ui/diagnostics.ts:28-29` | 型号 ID 白名单允许 URL 或类似 Key 的字符串进入诊断 | 已确认（依赖误填） |

## 4. 分维度详情

### 4.1 安全不变量（PROJECT §4 逐条）

| # | 不变量 | 执行点 | 测试 | 结论 |
|---|---|---|---|---|
| 1 | AI 只建议，写入须用户明确操作 | `entrypoints/wps-reader.content.tsx:1537-1540`（接受）、`:1463`（一键接受）、`:836-842`（套用）只接受 `trusted`；`src/ui/Sidebar.tsx:185-191` 传原生 `isTrusted` | `tests/entrypoints/reveal-accept.test.ts` | 一致 |
| 2 | 模型结果先过 Schema，位置只由本地计算 | `src/review/gateway/gateway-schema.ts`；接受时 `resolveIssues` 在新鲜正文重算（`wps-reader.content.tsx:1674-1690`） | `tests/review/gateway/gateway-schema.test.ts`、`tests/review/core/*` | 一致 |
| 3 | 写前校验、写后复读，不明即 uncertain 锁死 | MAIN：`src/wps/one-shot-write.ts:900-982`（赋值后任何异常一律 `verify-failed`）；页面：`wps-reader.content.tsx:1770-1936`；`setWrite` 在 `:1267` 置锁 | `reveal-accept.test.ts:283, 832-909`；`tests/entrypoints/background-write.test.ts:48` | 一致 |
| 4 | 只定向一个文档，写路径无 `allFrames`，MAIN 不常驻写命令 | `entrypoints/background.ts:231`（唯一 WPS frame）、`:245-255`（`documentIds` 注入）；常驻 MAIN `entrypoints/wps-reader-main.content.ts:66-70` 用 `allFrames: true`，但只读 `Content.Text`（`src/wps/wps-read.ts`） | 写目标见 `background-write.test.ts:80-86`；**常驻 MAIN 无写命令既无测试也无闸门**（A-05） | 代码一致，覆盖有缺口 |
| 5 | Background 重启不重放、不持久化正文/对话/版式快照 | 后台无事务账本；注入失败或丢失时页面锁定（`wps-reader.content.tsx:896-902, 1770-1773`）；存储只有档案、凭据、Device pending 和授权时间 | `background-write.test.ts:113`（不重试）；无 Worker 重启模拟 | 一致；M4 §3 所说“Background 内存 ledger 去重”在代码中不存在（文档漂移） |
| 6 | URL/各类 id/fingerprint 不发给模型 | `src/review/provider/api-adapters.ts:24-58` 只含正文与编号标签；`src/review/core/chat.ts:30-52`；`src/review/gateway/gateway-contract.ts:103-110` | `tests/testing/fake-review-gateway.test.ts:95-106`、`tests/review/core/chat.test.ts` | 一致；各 Adapter 请求体没有专门的“不含标识”断言 |
| 7 | Key 只存 `storage.local`，内容脚本不读存储，消息按类型限定来源 | `storage.local` 只在 background 与 popup；`restrictStorageToTrustedContexts`（`background.ts:702`）；`src/review/sender-policy.ts:32-50, 95-104` | `tests/review/provider/storage-access.test.ts`、`tests/review/sender-policy.test.ts`；构建闸门检查内容脚本包不出现存储调用 | 基本一致；A-05（两种消息未测）、A-06（限制失败无处理） |
| 8 | 失败不换家；敏感 POST 禁止重定向；运行时权限按 exact origin | `background.ts:135-147`（`permissionCheckedPost`）；`redirect-locked-fetch.ts:257`（`redirect: 'error'`）；`provider-store.ts:399-407`（无回退） | `tests/review/auth/redirect-locked-fetch.test.ts:71, 241` | 一致；`permissions.contains` 在用户授予通配权限时也返回真（设计上可接受）；A-16 加固 |
| 9 | 对话不能写 WPS；版式不调模型；文本与版式事务分开 | 对话只发 `docreview-chat`，无写消息；套用注入函数无网络调用；`mutationOwner` 互斥（`wps-reader.content.tsx:858-866`） | `reveal-accept.test.ts` 竞争用例 | 一致 |
| 10 | 不依赖 Undo/Redo | 写入、恢复、编号转换均不调用 Undo；恢复只用本事务返回坐标 | `one-shot-write.test.ts` | 一致 |

### 4.2 WPS 文本写入（M4 / ADR-002）

- 文档身份：接受、恢复、编号转换、定位都在派发前 `confirmWpsTarget`，后台 `injectionTarget` 再核对并用 `documentIds` 注入；`target-changed` 在注入前返回，页面使会话失效且不锁，符合合同。
- 写前复核与写后复读：MAIN 依次核对完整上下文、两侧、最终 Range，赋值前置 `assigned = true`，之后任何异常、复读失败、跨段结构或格式不符一律 `verify-failed`（`one-shot-write.ts:942-982`）。页面在桥内复读两次（间隔 300ms）；不符时只按本次 `restoreRange` 恢复，否则 uncertain。
- 一键接受：只有 `accepted` 增加才继续下一张，失败、恢复、uncertain、批次快照不一致或停止都会退出（`wps-reader.content.tsx:1497-1512`）；已派发后文档失效也会置 uncertain。
- 跨段上限：MAIN 以归一化文本 `≤2048` 且 `split('\n').length ≤ 4` 拒写（`one-shot-write.ts:814-816`），原生门禁另限 8 个原生段（含隐藏段落标记，`:292`）。
- 修订模式：原生门禁要求 `TrackRevisions` 为 false，或宿主处于隐藏修订的最终状态视图；最小改动跨过隐藏字符时返回 `range-mismatch / revision-overlap`。
- 本维度没有发现缺陷。错误码 `no-wps-api`/`write-failed` 只出现在赋值之前（`:98-108, 606`），页面把它们按“未写入”处理是对的。

### 4.3 版式套用（M8 / M7）

- 失败关闭：`shouldLockAfterLayoutApply`（`src/layout/apply-lock.ts:54-68`）与页面分支（`wps-reader.content.tsx:891-968`）一致：发送抛错、迟到结果、非协议信封、成功信封解析失败、非“写前错误”的 `ok:false`、外层异常，全部置锁。`PRE_WRITE_LAYOUT_APPLY_ERRORS` 中的 `no-wps-api` 只在页边写入之前返回（`one-shot-layout-apply.ts:144, 2244`）；`api-unsupported` 可能在页边之后，未列为写前错误，正确。
- 已派发但结果不明：后台在 `results[0]?.result` 缺失或注入抛错时都返回 `inject-failed`（锁）；270 秒期限超时同样走 `inject-failed`。没有发现漏锁的路径。
- 有界结果的边界情况：页边与文首/落款空行处理都完成后，如果 `Paragraphs.Item` 不是函数，会返回 `ok:true, applied:0`（`:2793-2801`）。按 M8 §6 这属于有界结果，计数里带着页边结果，套用后会自动复查。不列为缺陷。
- 表格适配：逐表派发后，5 秒期限内必须收到成功回执并读到范围、文字、格式与行宽稳定，否则抛严格失败标记（`:1665-1699`），外层转 `apply-failed` 锁定。只清理自己注册的回调。符合合同。
- 上限：组写 16 段、8192 字（`:1396, 1757, 2319, 3954`），引擎 10000 段（`:2806-2812`）。
- 段首空格、落款空行、首尾空格、标题上方空行：已派发后不符一律抛严格标记锁定；修订模式只在最终状态视图写，读不到修订状态时不写。
- 套用后复核：页面在成功后调用 `refreshLiveLayout(true)`，重新注入只读 MAIN 读取实时格式，不信接口回执。
- **A-01 诊断段序号偏差（P2，已确认）**：`failParagraph` 只在段落循环里赋值（`:3580`），表格适配阶段（`:4099`）沿用循环结束时的值。复现：拿 `tests/layout/table-fit-apply.test.ts` 的 12 种失败场景，两张表、第一张失败时，诊断都是 `table-fit@6:s`。“6”是遍历停在的 Item 序号，不是表格序号 1。2.1.64 的用户待办正要靠这个序号定位，读数会被误读。
  - **建议**：表格阶段把序号改为表格序号（或增加 `table-fit#<表序号>` 格式，并同步 `diagnostics.ts` 的正则与测试）；文首空行、落款阶段同理（目前固定为 0）。补一条“第 1 张表失败 → 序号 1”的测试。
- **A-04 表格判定回落（P2，疑似）**：`readTableSignal` 在已核对构建上，如果原生读取抛错、宿主变化或原生段落没有连续覆盖该范围，会继续用公开 `Information(12)`/`Tables.Count`，公开接口说“否”时返回 `'no'`（`:2896-2986`）。这个 `'no'` 会被当作非表格证据，用于合并写入与逐段写入。M8 §5 写的是“已核对构建由原生段落模型判定……其他构建只用桥内探测”。
  - **触发场景**：已核对构建上，某个表格段的原生读取因为宿主短暂切换或范围不完整而不明，同时公开接口对该段误报不在表内。这时表格段可能被写入正文格式。
  - 真实接口的行为没有证据，所以记为疑似。
  - **建议**：已核对构建上，原生不明时一律返回 `'unknown'`（逐段时跳过或按合同处理），不回落公开“否”；补“原生不完整 + 公开说否 → 不合并、不写”的测试。

### 4.4 会话与 MV3 生命周期（ADR-003）

- 复读排队：`requestFreshRead` 单个在途，其余排队，各自 10 秒期限，结算后才发下一条（`wps-reader.content.tsx:1245-1253`）。
- 写入在途时暂停复查：`refreshLiveLayout` 在 `layoutApplyBusy`、`mutationOwner !== null` 或页面隐藏时不发请求；回执回来后再次检查，有写入在途就丢弃（`:723-733`）。套用开始时递增 `layoutReadGeneration`，使在途的只读回执作废，套用后的强制复查不丢（`verifyAfterLiveRead`）。
- Service Worker 被回收：页面消息被拒，按 `dispatch-threw` / uncertain 锁定，不重放。
- 存储用途：`storage.local` 存档案、凭据、generation、思考档位与迁移标记；`storage.session` 存 `deviceAuthPending:*` 和 `recentOriginGrants`。没有 `storage.sync`、`localStorage` 或 IndexedDB。
- 时限：核稿总时限 20 分钟、页面失联 90 秒、写 60 秒、套用 270 秒、定位 30 秒，与 ADR-003 一致。
- **A-12（P3）**：实时版式缓存写在页面 `globalThis.__docreviewLiveLayoutV2`（`one-shot-live-layout-read.ts:16, 381`），30 秒过期，不持久化。但 OA/WPS 页面脚本可以读取或篡改它，篡改可让被复用的段落显示为“符合”。只影响只读检查的展示，不影响写入（套用前在 MAIN 内重新读取）。
  - **建议**：改用注入函数内的闭包或 `WeakMap`（以 `doc` 为键），或每次复用前重新计算签名，不信缓存中的结果行。

### 4.5 消息边界

- 来源限定：17 种消息全部登记在 `sender-policy.ts:32-50`，未知类型拒绝（`:100`）。设置类只接受本扩展 `popup.html`/`options.html`；页面类要求顶层 frame 0、来源为 OA 地址且带 `documentId`。没有 `onMessageExternal`，manifest 没有 `externally_connectable`。
- 请求解析：写入、编号、套用请求按精确键解析（`background-handler.ts:262-270`、`messages.ts:1461-1599`）。
- 响应解析：页面端 `isBackgroundResponse` 对写入结果、套用、版式报告、编号各走精确解析器；错误信封有键白名单（`DEVICE_ERROR_KEYS`）。
- **A-08（P3）**：后台对写入与定位结果做严格解析（`background.ts:302, 375`），但版式读取、编号标签读取、套用结果直接透传（`:408, 446, 479`），`background-handler.ts:370-372` 把 MAIN 的 `errorCode`/`stage` 直接放进错误信封。错误信封的 `error` 只限 1–64 字符、`detail` 只限 512 字符，不限枚举。页面端套用遇到未知错误码会锁定，诊断会过滤 `stage`，所以影响有限，但与“响应解析严格”的约定不一致。
  - **建议**：在后台按 `OneShotLayoutApplyErrorCode` 和阶段格式校验后再转发，畸形结果统一转为 `inject-failed`；错误信封按调用类型限定 `error` 枚举。

### 4.6 模型接入与网络（M6 / ADR-001）

- Key 与 token 只由 background/popup 读写；内容脚本包不含存储调用（构建闸门）。
- 敏感 POST 全部经过 `permissionCheckedPost`，使用 `redirect: 'error'`；运行时权限按精确来源申请。
- 当前型号等于请求型号：请求 URL 与请求体用 `profile.model`，没有别名改写或默认替换；失败不重试、不换供应商。
- 目录缓存：手动更新失败时保留同一缓存键的上次成功目录，没有成功记录才用静态参考。缓存键包含凭据 generation，所以同账号刷新 token 后旧目录会清空（M6 2.1.42 有意如此，但与 M6 §8“同账号上次成功目录”的措辞不完全一致，列入文档清单）。
- **A-03 权限清理失败开放（P2，已确认，复现）**：`readProfiles` 只在 `Array.isArray(raw) && raw.length !== profiles.length` 时视为不可靠（`background.ts:634-637`）。`parseStoredProfiles` 对非数组返回 `[]`（`provider-store.ts:129`），`ensureInitialized` 只在键不存在时写默认值，不纠正已有的非数组值。
  - **复现**：存储 `providerProfiles` 为 `null`、对象或字符串时，`pruneUnusedOrigins` 返回 `removed`，撤销了非固定的精确授权。
  - **后果**：用户已授权的供应商 origin 被撤销，之后的模型请求因权限缺失而失败，需要重新授权。可以恢复，不涉及数据泄露。
  - **建议**：只要 `raw` 存在且不是数组，就返回 `null`；最好在 `providerStore` 内提供一个“严格读取，失败即 null”的接口，替代两次独立读取。补测试。
- **A-17（P3）**：`recordOriginGrants` 对 `storage.session` 先读后写，没有加锁（`:619-626`）。两个 `permissions.onAdded` 事件挨得很近时，可能丢掉一个 origin 的 10 分钟保护。前提是清理恰好发生在“授权到保存”的间隙，概率低。
  - **建议**：串行化（用现有 Web Locks 或 Promise 链）。
- **A-09（P3）**：
  - `completionsSseChoiceContent` 把任意 `finish_reason`（含 `length`、`content_filter`）都视为结束，也不检查 `error`（`api-adapters.ts:525-559`）。只在档案没有配置流式、服务端却返回 SSE 时才会走到这里（`deepseek-adapter.ts:256-259`）；截断的输出通常解析不成 JSON，实际风险低。
  - Codex 夹具解析接受只有 `[DONE]` 的结束（`:838-859`）。生产路径是严格的，但 `extractReview`/`extractChat` 仍能经这里接受原始 SSE。
  - 对话在 `finish_reason !== 'stop'` 时报 `empty-content`，而 M6 要求长度截断报 `length-cap`（`:654`、`deepseek-adapter.ts:341-343`）。
  - **建议**：只把 `stop` 视为完成，其余映射为 `length-cap` 或 `completion-incomplete`；补对应测试。
- **A-16（P3，加固）**：GET 显式设置了 `credentials: 'omit'`，POST 没有（`redirect-locked-fetch.ts:257-258`）。在扩展 Service Worker 里，跨源 `same-origin` 模式通常不带 Cookie，但对 `chatgpt.com` 等有会话 Cookie 的站点，显式 `omit` 更符合 ADR-001“不读取 Cookie”的约定。是否真带 Cookie 需现场验证。

### 4.7 诊断信息与隐私

- 白名单覆盖：写入阶段 7 种、跨段原因 11 种、定位、读取、核稿、对话、版式错误码，套用阶段 10 种与 3 种传输失败，编号状态与实时原因，均与产生方一致。`apply-failed` 已在 `CODES` 中。
- 隐私：没有对象展开、快照序列化或 `error.message` 进入诊断；`reviewDetail` 只保留类别；不含 documentId、sessionId、frameId 或 fingerprint。
- **A-01**：见 4.3。
- **A-02 侧栏显示实现细节（P2，已确认）**：PROJECT §1 规定“侧栏只用普通用户语言……不显示错误码与实现细节”，但：
  - 定位时读取失败：`无法读取当前公文，定位已取消。[${errorCode}]`（`wps-reader.content.tsx:1351`）；
  - 定位范围不匹配：`阶段：content`、`正文 N 字 / Range N 字`、`首个差异位置 N`、`[range-mismatch]`（`:1419-1428`）；
  - 一键接受停止：`上次 N 字 / 本次 N 字，首个差异位置 N`（`:1655`）；
  - 格式检查段前/段后显示 `行单位原始值 N`（`one-shot-live-layout-read.ts:96`，`layout-view.ts:183-186` 只清理了行距）；
  - `review-ui.ts:186, 261` 用英文“Key”（轻微）。
  - **建议**：侧栏改为固定的中文说明和下一步（例如“这段原文在编辑器里的位置无法确认，已取消定位，请在公文中查找”），数值与阶段只进入诊断（`revealDiagnostic` 已有）；补“侧栏文字不含 `[`、`Range`、英文阶段名”的测试。
- **A-07（P3，已确认，复现）**：
  - 编号转换在注入前被拒时（`target-ambiguous`，来自 `background.ts:334-336`），页面把错误码当原因记录（`wps-reader.content.tsx:2000-2002`），`CONVERT_REASONS` 没有这个值，序列化为 null。与 2.1.63 的 `apply-failed` 是同一类问题。`CONVERT_REASONS` 里的 `not-found` 没有任何产生方。
  - 对话响应 `ok` 但没有 `text` 时，`chatErrorCode` 未设置，诊断为 null（`:2088-2090`）。
  - 写入 `no-wps-api` 被记成 `target-ambiguous`，`verify-failed`/`inject-failed` 都记成 `uncertain`，写前读取的任何失败都记成 `document-changed`（`:1610-1618, 1792-1805`），诊断看不出真实原因。
  - **建议**：补 `target-ambiguous` 到 `CONVERT_REASONS`（或单独记录错误码）；对话补 `invalid-response`；写入另存原始错误码字段供诊断使用；删除无产生方的条目。补一条测试：枚举所有产生方的错误码，断言不会序列化为 null。
- **A-18（P3）**：`MODEL_ID` 正则（`diagnostics.ts:28`）允许 `/`、`:`、`@`、`.`，所以用户把 URL 或 Key 误填进型号字段时，会被原样复制进诊断。
  - **建议**：诊断里的型号只保留目录中已知的 ID；不在目录中的，记为“自定义”加长度。

### 4.8 共享层与桌面版边界

- `src/review/core`、`src/layout`、`src/document` 没有 `chrome.`/`browser.`/wxt 导入（`apply-lock.ts:37` 只是注释）。
- **A-11（P3）**：`desktop-boundary-gate.mjs` 的 `EXTENSION_API` 正则（`:19`）漏掉 `globalThis.chrome`、`window.browser`、`chrome?.runtime`、`chrome['runtime']`；`WXT_IMPORT` 漏掉 `@wxt-dev/*`；只跟随相对导入（`:59`），路径别名会绕过；只在 `tests/wps-desktop/boundary.test.ts` 中运行，不在 `build` 或 `desktop:build` 中运行。当前没有违规。
  - **建议**：扩展正则并为每种写法补反例测试；在 `desktop:build` 前运行闸门。
- 同步映射与 SYNC.md 的差异（只报告，不同步）：
  - `sync-map.json` 中 `numbering.extension` 列了生产代码不用的 `src/wps/one-shot-document-bytes-read.ts` 和页面不再调用的 `src/wps/one-shot-list-labels-read.ts`，漏了实际使用的 `src/layout/docx-format-source.ts` 与 `src/layout/docx-numbering.ts`；
  - `wps-desktop/SYNC.md:51` 说测试样本脚本生成“7 份”，`make-test-corpus.py` 实际生成 13 份；
  - 24 个映射路径都存在。

### 4.9 权限、构建与依赖

- `permissions`、`host_permissions`、`optional_host_permissions` 与 PROJECT §5 一致，无 `<all_urls>`；扩展公钥固定（`config/extension-key.json`，构建闸门校验）。
- `verify-build` 覆盖：密钥、MV3、精确权限、Service Worker、最低 Chrome 111、无可网页访问资源、无 `<all_urls>`、内容脚本矩阵、生产 JSX、内容脚本包无存储调用、打包文件、图标。
- 未覆盖：MAIN 包内容（写 API）、`optional_permissions`、`externally_connectable`、`content_security_policy`、后台 `executeScript` 的目标形态（并入 A-05）。
- 生产依赖只有 `react` 与 `react-dom` 19.2.8，在已批准基线内。
- **A-13（P3）**：`docs/third-party-notices.md` 只说明了 LobeHub 图标（随包有 `provider-icons/LICENSE.txt`），没有 React/React-DOM 的 MIT 声明；构建产物里没有 `@license` 注释；桌面版包同样缺。
  - **建议**：随包附第三方许可文本，或在 Vite/WXT 构建中保留许可注释。

### 4.10 测试质量

- 没有被跳过、为空或吞掉异常的测试。
- **A-05（P2）**：
  - `tests/review/sender-policy.test.ts:23-27` 的 `PAGE` 列表缺 `docreview-numbering-read` 与 `docreview-numbering-convert`，也没有断言映射表恰好等于测试列表。
  - 常驻 MAIN 不含写命令：没有源码或产物扫描。
  - 10000 段引擎上限没有测试。
  - 页面套用的 7 个锁定分支（`wps-reader.content.tsx:891-968`）没有集成测试，只测了 `shouldLockAfterLayoutApply` 纯函数。
  - 后台读取、定位、套用、编号的注入目标形态（`documentIds` / `frameIds`、无 `allFrames`）只测了写入。
  - 断言偏弱：多处 `apply-failed` 用 `toMatchObject` 而不检查 `stage`；诊断输出没有断言顶层键集合；写入结果和后台 OAuth 成功信封用 `toMatchObject`，多余字段不会被发现。
  - 跨段上限只测了拒写一侧，没有测恰好 4 段 / 2048 字可写。
  - 2.1.61–2.1.64 的回归（结束语空行、首尾空格、标题上方空行、诊断 `apply-failed`）中，后三者的测试文件不在 `test:scenarios` 清单里（`signature-spacing.test.ts`、`signature-title-roles.test.ts` 未列入；`diagnostics.test.ts` 已列入）。
  - **建议**：补消息映射精确键测试；为常驻 MAIN 加一个产物扫描闸门（禁止 `.Text =`、`formatOp`、`Execute`、`Save`、`Undo`）；把锁定分支抽成可测函数或用最小 DOM 夹具覆盖；关键 `apply-failed` 断言改用 `toEqual` 并带 `stage`；把近期回归文件加入 `test:scenarios`。

### 4.11 代码健康

- `as any`、`: any` 为 0；`as unknown as` 11 处，集中在跨世界边界，可以接受。214 个 catch 中没有空块；写入与套用路径上的 catch 都转为锁定或“未知即拒写”。
- **A-10（P3）**：
  - `src/wps/one-shot-document-bytes-read.ts`（595 行）只被测试导入；
  - 后台 `docreview-list-labels-read` 通道（`background.ts:386-410`）页面已不再发送；
  - `src/layout/docx-format-source.ts:327`、`one-shot-layout-apply.ts:3069` 的注释仍提“表格前缀”；
  - `one-shot-live-layout-read.ts:248` 注释仍引用已删除的 `automatic-heading.ts`；
  - `diagnostics.ts:60/62/68` 中 `target-ambiguous`、`internal-error` 重复。
  - **建议**：删除死模块和死通道（同时从 `sender-policy` 和 `sync-map` 移除），清理注释。
- **A-14（P3）**：HEAD 停在 2.1.55 前后，之后 2.1.56–2.1.64 的改动（128 个文件）以及编号转换/编号读取、`numbering-messages.ts`、`docx-archive.ts`、三个 provider 模块、`desktop-sync.mjs`、大部分 `wps-desktop/src/` 都只在工作区。回退目前只靠 `.output/backups/` 中的构建产物，源码层面没有历史可回溯，误删或磁盘问题会造成不可恢复的损失。如何处置由你决定。
- **A-15（P3）**：`executeOneShotLayoutApply` 是一个约 3976 行的注入函数（为了能被注入，必须自包含）；`wps-reader.content.tsx` 的 `main` 约 2100 行，`runAcceptIssue` 341 行。失败关闭逻辑分散在多处闭包，`failStage`/`failParagraph` 这类共享可变状态容易出现 A-01 这样的偏差。
  - **建议**：不为重构单独冒险。下次改动相关区域时，把各阶段拆成接收显式上下文的内部函数，并给每个阶段的失败位置加测试。

## 5. 文档与代码不一致清单

| 文档位置 | 声称 | 实际 |
|---|---|---|
| `PROJECT.md:7` | 扩展候选版本 2.1.63 | `package.json`、manifest、`current.md`、`CHANGELOG.md` 均为 2.1.64 |
| `docs/project-log.md` | 最新扩展条目为 2.1.63，“下一步”与快照段落仍写 2.1.61 | 没有 2.1.64 条目 |
| `PROJECT.md:84`、`docs/project-log.md:3`、`wps-desktop/PLAN.md:57` | 桌面版 0.10.2 / 0.11.1 / 0.12.0 | `wps-desktop/version.json` 为 0.12.4 |
| `PROJECT.md` §6 风险表 | “检测改走 OA 已保存 docx”“检测看不到未保存改动，套用后保存再检查” | 2.1.60 起格式检查只读当前编辑器 |
| `docs/architecture/overview.md:40, 100-102` | `src/layout/` 负责 docx 指标解析与分类；版式报告为“已保存 docx 两种来源”，保存后再读已保存 docx 复核 | 相关模块已删除，流程已改为实时 |
| `docs/contracts/M8-format-apply.md:3, 78, 86, 106, 114, 119, 136, 180` | 状态行提 `tableScanComplete`；2.1.25/2.1.34/2.1.35/2.1.36 写“仅在完整 DOCX 表格扫描成功时”；§6 表格前缀；§2.1.13 预读后复核；§2.1.56 表格预检 | §5 已声明 2.1.60 取消扫描要求，但前面这些段落未标为历史，彼此矛盾 |
| `docs/adr/ADR-003-runtime-session-lifecycle.md:64` | 版式套用的已保存文件预读后复核 | 预读已删除 |
| `docs/contracts/M4-text-write.md:75` | Background 内存 ledger 用于去重/失败关闭 | 后台没有按 `transactionId` 的账本，串行与失败关闭全在页面 |
| `docs/contracts/M6-model-registry.md` §8 | 失败保留“同账号”上次成功目录 | 缓存键含凭据 generation，同账号刷新 token 后旧目录被清空 |
| `PROJECT.md:29`、M4 §9（2.1.53） | 已核对构建上隐藏修订文档的定位 | `docs/evidence/poc.md` 没有 2.1.53 条目（最近的是 2.1.29/2.1.30 隐藏缓存读取） |
| `PROJECT.md:21`（2.1.59 编号修改） | 未说明证据范围 | `poc.md:158` 写明只在合成宿主验证、真实写入待验收 |
| `PROJECT.md:28`、M4 §4.1（2.1.48 原生跨段门禁） | “已核对构建用原生只读模型确认” | `poc.md` 只有 2.1.47 的只读探查，没有写入证据（PROJECT 已注明真实 OA 待验收，措辞可接受） |
| `wps-desktop/PLAN.md:35, 37`、`docs/project-log.md:16` | 链接 `docs/tasks/wps-desktop-*.md` | 这些卡片已移到 `docs/archive/tasks/`，文件名带日期后缀 |
| `wps-desktop/SYNC.md:51` | 测试样本 7 份 | 脚本生成 13 份 |
| `docs/research/layout-performance-plan.md:67` | 列出 `src/layout/docx-paragraph-metrics.ts` | 已删除 |

## 6. 需现场验证

以下事项只能在真实 OA 或测试副本中确认。都不涉及保存，保存由你决定。

1. **2.1.64 套用锁定的位置**：在测试副本（修订模式、最终状态视图、含表格）重复套用，遇到锁定时点「一键复制诊断信息」。注意：A-01 修复前，`table-fit@N` 中的 N 不是表格序号；看到 `table-fit` 即说明失败发生在表格适配阶段。
2. **A-04 公开接口的表格信号**：在含表格的测试副本中，用 DevTools（WPS frame 的 MAIN 上下文）对一个表内段落的 `Range` 只读调用 `Information(12)` 和 `Tables.Count`，确认返回值；若表内也返回 false/0，A-04 升级为 P1。
3. **A-06 存储限制是否生效**：重新加载扩展后，在 OA 页面 DevTools 中切到内容脚本的隔离上下文，执行 `chrome.storage.local.get(null)`，应报错或无权访问。再重启浏览器，在 Service Worker 被唤醒之前（不打开设置和侧栏）重复一次，确认限制在重启后仍然有效。
4. **A-16 Cookie**：用一个测试供应商档案发起一次核稿，在扩展 Service Worker 的 DevTools 网络面板查看 POST 请求头是否带 `Cookie`。
5. **Service Worker 回收**：在测试副本套用期间，到 `chrome://serviceworker-internals` 停止本扩展的 Worker，确认侧栏提示“无法确认套用结果”并锁定，刷新后不会自动重放。
6. **证据补齐**：2.1.53 隐藏修订定位、2.1.48 原生跨段写入、2.1.59 编号修改写入，按 `docs/tasks/current.md` 的步骤在测试副本验收，并把结果补到 `docs/evidence/poc.md`。

## 7. 未覆盖范围和原因

- 真实 OA、真实模型与供应商：按边界要求不连接；第 6 节列出了待验证项。
- `test:ui`（隔离浏览器回归）和 `eval:review`：需要启动浏览器或调用模型，本轮没有运行。
- `executeOneShotLayoutApply` 约 4000 行：只核对了失败关闭点、上限、表格判定与适配、文字写入四条路径和诊断阶段，没有逐行审查所有格式字段的写入顺序与省略逻辑。
- 各供应商 Adapter：核对了完成判定、型号一致和重定向，没有逐家核对端点常量、认证头与思考参数。
- 桌面版：只核对了共享层边界和同步映射，没有审计 `wps-desktop/src` 自身的写入逻辑（不属于扩展版本范围）。
- M3a 本地 Gateway（隔离 Spike）和 `experiments/`：不在产品路径，未审计。
- 性能：没有测量。

## 8. 建议的修复顺序

| 批次 | 内容 | 可合并为一张 Task Card | 说明 |
|---|---|---|---|
| 1 | A-01、A-07、A-02、A-18 | 是：“诊断准确性与侧栏用户语言” | 先修 A-01，直接服务当前 2.1.64 的现场排查；只改诊断与侧栏文字，不改写入行为 |
| 2 | A-03、A-17、A-04、A-06 | 是：“失败开放分支收紧” | A-04 是否升级取决于第 6 节第 2 项；A-06 先做现场验证，再决定是否在限制失败时提示或拒绝保存凭据 |
| 3 | A-05、A-11、A-08 | 是：“安全路径测试与构建闸门补强” | 补消息映射、MAIN 产物扫描、注入目标、锁定分支和场景清单；后台透传结果改为校验后转发 |
| 4 | A-09、A-16 | 是：“模型响应完成判定与请求加固” | A-16 视现场验证结果决定 |
| 5 | A-10、A-12、A-13 与第 5 节文档清单 | 可拆为两张：“死代码与同步映射清理”“文档与版本同步” | 文档清理不改代码行为；版本号以 2.1.64 为准 |
| 6 | A-15 | 单独，不急 | 随下次修改相关阶段逐步拆分 |
| — | A-14 | 不属于修复卡 | 处置方式由你决定 |

## 9. 修复状态（2026-11-02，2.1.65）

用户要求统一修复、统一测试。A-01–A-13、A-16–A-18 与第 5 节文档清单已在 2.1.65 处理，明细见 `docs/archive/tasks/audit-fixes-20261102.md` 与 `CHANGELOG.md`。A-14 由用户决定，A-15 按建议不单独重构。第 6 节的现场验证项仍需用户在测试副本完成；A-04 的现场结果不再影响写入安全（原生不明时已不凭公开“否”合并）。

