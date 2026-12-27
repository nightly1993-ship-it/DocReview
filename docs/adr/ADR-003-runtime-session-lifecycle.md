# ADR-003：页面 Session 与 MV3 生命周期

- **状态**：Accepted；M6 Device Code/storage 生命周期已实现
- **何时读取**：DocumentSession、ReviewSession、异步竞态、取消、iframe reload、MV3 Worker、storage

## 状态所有权

| 状态 | 权威位置 | 生命周期 |
|---|---|---|
| DocumentSession | 顶层 Content Script | frame/文档变化后失效并新建 |
| ReviewSession / 当前建议 | Content Script / 侧栏 | 页面结束即丢弃 |
| 对话历史 | Content Script 内存 | 重新读取、关闭或页面结束即丢弃 |
| Provider Profile / active selection | `storage.local` | 用户修改/删除 |
| API Key / access / refresh / expiry / account binding | `storage.local` | 用户清除、绑定变化或 generation 失效 |
| Device Code pending | 仅 `storage.session` | 完成、过期、取消、失败或绑定变化即删除 |
| PKCE verifier/state | Background 单次调用内存 | callback/token exchange 结束即丢弃 |
| 写入状态 / `uncertain` 锁 | Content Script 内存 | 本页生命周期内锁死；不跨页恢复 |
| AbortController | Background 内存 | 仅优化取消，不是安全依据 |

Background 不保存 currentReview，不恢复或重放正文/对话/版式写事务。当前 Provider 以 `storage.local` 的显式选择为准，失败不得自动改 active Provider。

## Provider 凭据竞态

- Profile 与 credential 分键，credential 绑定 Profile id/auth fingerprint；
- Popup 与 Background 通过 extension-origin Web Locks 对 registry/credential 变更串行；
- 每个 Provider 有单调 generation；start/login/refresh 捕获的 generation 不匹配即拒绝；
- Device login 开始时预留 generation，成功完成时消耗为新 generation，所以并发 poll 只有一个可写入；
- clear、新 login、Profile binding 变化均使旧 pending/refresh 迟到结果失败，不能复活凭据；
- Device pending 的严格 parser 遇到额外/非法字段即删除并失败关闭；
- MV3 Worker 重启后 `storage.session` pending 可继续由用户显式 poll，但不会自动发网络请求、自动重试或自动完成；过期时清除。

## Review 结果接纳

仅当以下条件同时成立才 ready：

```text
response.requestId === currentReview.requestId
AND currentReview.documentSessionId === currentDocument.documentSessionId
AND freshReadFingerprint === currentReview.sourceFingerprint
AND status in ['requesting', 'validating']
```

- 发起 B 后 A 迟到结果丢弃；
- 文档/session/fingerprint 变化使旧结果 stale；
- 一条写入 verified 后更新本地快照和 fingerprint；其余建议下次接受时重新本地定位，不重新调用模型。

## 写入与重启

- Content Script 以 `writing` / `writeLocked` 串行写入；
- 写请求不自动重试；
- Background/消息返回丢失导致结果不明时，页面进入 `uncertain` 并拒绝后续写入；
- Worker 重启不恢复 applying，也不重放 transaction；
- 页面结束后 Document/Review Session 与写锁一起丢弃，旧请求无法继续。

Device Auth 生命周期与 WPS 写事务完全分离；Device pending 从不包含正文、OA/session/frame/fingerprint 或 WPS transaction。

## 扩展重载后的页面清理

Content Script 用 ctx.isInvalid 与本地 disposed 守卫阻止旧页面入口和迟到回调；进度 Port 的 connect/监听注册包含在请求异常边界内。失效时清理进度 Port、runtime 消息监听、看门狗及未完成的复读等待，移除旧 UI；不重放请求。用户刷新公文页后创建新上下文。旧请求 finally 只清理同一 generation 的看门狗。

## 2.1.13 审查补强

- 写后快照提交同样捕获 generation，指纹等待期间失效/重读时不提交旧正文。
- 版式套用派发之前再次核对 document generation/session；过期任务无写入即取消（2.1.60 起已无已保存文件预读，此条只保留派发前核对）。
- 新鲜复读在 Isolated 端等待回执最多10秒；回执丢失、postMessage抛错、页面失效都释放等待者，迟到回执不匹配新请求。MAIN的3秒读取窗口不变，没有自动重放写入。2.1.55 起同时到来的复读排队依次发出、各自请求，会话失效时一并取消。已派发写入后任何文档失效（包括复读或快照提交阶段）均保持本页写锁。
- 侧栏凭据状态只接纳最近一次刷新。设置弹窗的显式异步操作串行，忙时禁用控件、不排队重放；调用保持同步起始，不丢失权限申请的用户手势。异常显示固定提示，不展示底层凭据/请求内容。


## 2.1.16 核稿读取时点

侧栏缓存只用于展示，不再直接作为新核稿的正文来源。每次发起先走既有M2实时复读并提交同会话快照；编号/设置准备完成、发送之前再校验归一化正文一致。模型返回后复读正文，不一致则标记stale且不呈现旧建议。任一复读失败返回本地source-read-failed，不发送或回退缓存；异步边界继续检查reviewGeneration、DocumentSession及readGeneration。诊断初始来源始终指本次实际请求正文，新增初始行号、距末尾及字符数，不含原文。


## 2.1.42 模型请求取消与有限生命周期

- 核稿和对话分别以发送方 tab/document 与 requestId 管理在途任务。只允许相同所有者取消或续期；同类新请求替代旧请求，不跨文档取消，也不影响 WPS 写事务。
- Content Script 每 20 秒为当前在途请求发送一次心跳；结束、重读、失效、看门狗超时和卸载时清理定时器及进度端口，尽力发送取消。无请求时不保活。
- Background 将 AbortSignal 传入模型 POST；取消时中止 fetch。页面失联 90 秒即结束任务，注册表最多 64 项；总期限核稿 20 分钟、对话最多 30 分钟，transport 仍执行所选思考档位更严格的首次等待、空闲和总时限。任务结束清除注册表、监听器和计时器。
- OAuth 共享刷新不由单个模型请求取消；取消后重新检查 signal，不再派发模型 POST。旧结果仍必须通过既有 generation/session/fingerprint 门禁，取消不是正确性的唯一依据。
- 不把打开 Port 当作 Worker 永久存活保证；不持久化或重放在途任务，不新增 offscreen、alarm 或后台常驻循环。
- Chrome 154 的隔离测试中，核稿/对话各自的 35 秒响应头等待和 310 秒 SSE 均通过，未附着 Worker 调试器。旧版单独对话 35 秒测试也通过，因此未证实旧版必然在 30 秒中断；其他浏览器版本及真实服务仍需验收。

## 2.1.56 布局回执与稳定登记

布局读取另设单调请求代际，文档代际不变也拒绝较早请求覆盖较新结果；失效回执不能清除新结果。自动复查失败撤下过期实时数据，已有 after-apply 排队复查保留。MAIN 仅记录最近成功读取对应的 registry epoch 以省去重复登记等待；registry 变化或读取失败即清除该证据。每个 requestId 的全部分支仍执行新鲜读取，迟到 frame、超时、唯一来源、session/fingerprint 及写前后复核保持。
