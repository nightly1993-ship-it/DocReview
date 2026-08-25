# Contract：M4 单条安全文本修改

- **里程碑**：M4
- **状态**：与 M4 实现同步
- **依据**：`docs/adr/ADR-002-trusted-wps-write.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/evidence/poc.md`

## 1. 授权

- 仅 Shadow DOM「接受」按钮的 `event.isTrusted === true` 可启动。
- 授权一次性：绑定 `transactionId`、当前 `documentSessionId`、该条 `candidateIndex`；单次消费。
- 页面 `postMessage`、合成 click 不得启动写入。

## 2. 写前门禁（全部满足才 apply）

1. 重新只读活动文档（既有 M2 路径，禁止写）。
2. 复读成功且能建新快照；若与核稿时 session/fingerprint 不一致 → `document-changed`，不写。
3. 对该条 `originalText`/`suggestedText`/`ruleId` 在**新鲜**归一化文本上跑 `resolveIssues`：必须恰好一条 `resolved`，且 `originalText` 仍等于命中处。
4. `suggestedText !== originalText`；两者均为纯文本；长度不超过 Schema 上限。
5. raw Range 来自本地边界映射，不是模型 offset。
6. 目标 WPS frame 恰好一个：`http://192.168.1.7:8089`；0 或多个 → 失败。

## 3. Transaction

```text
prepared → applying → verified
                   ↘ restored
                   ↘ failed
                   ↘ uncertain
```

| 状态 | 含义 |
|---|---|
| prepared | 门禁通过，尚未注入 |
| applying | one-shot 已发出 |
| verified | 复读证明目标处已是 suggestedText |
| restored | 写入未验证成功，且已安全写回 originalText |
| failed | 未写入或明确失败，文档应仍为原文 |
| uncertain | 不能证明成功也不能安全恢复；**锁死后续写入** |

Background 内存 ledger 只用于去重/失败关闭，不恢复执行。Worker 重启视为 uncertain（若当时 applying）或丢弃（页面 session 已死）。

## 4. One-shot MAIN

- 由 Background `scripting.executeScript({ world:'MAIN', frameIds:[id] })` 注入，执行完即结束。
- 常驻 `wps-reader-main` **不得**增加写命令。
- 注入函数只允许：读 `ActiveDocument.Content.Text`；`Range(start,end)` 读/写 `.Text`。禁止 Undo、Save、任意方法名转发。
- 写前：`Range(rawStart, rawEnd).Text` 必须等于 `originalText`（允许文档级 `\r` 与快照一致后的精确切片）。
- 赋值 `range.Text = suggestedText`。
- 立即再读全文返回给 Isolated，不得只信赋值成功。

禁止：`allFrames: true` 的写入；空文档补写 `test`；把探针 `reversibleWpsReplaceFrame` 拷进正式树。

## 5. 复读与恢复

- 期望：新鲜 raw 文本在映射后的区间（或对 suggestedText 的唯一精确匹配）等于建议。
- 若不符：仅当当前该 Range 文本仍等于 `suggestedText` 时写回 `originalText` 并再复读；成功 → `restored`，否则 → `uncertain`。
- `uncertain` 后本页生命周期内拒绝一切新写入。

## 6. 批次规则

一次 `verified` 后更新本地快照与 fingerprint，**不**作废整批、**不**再调用模型。下一条 Accept 仍走写前门禁（新鲜复读 + Resolver 唯一定位）。对不上的那一条拒绝即可，其余仍可接受。

## 7. 错误码

`not-trusted`、`document-changed`、`source-not-found`、`source-ambiguous`、`no-change`、`target-ambiguous`、`range-mismatch`、`write-failed`、`verify-failed`、`restore-failed`、`uncertain`、`write-locked`。

## 8. 权限

`permissions`: `storage`、`scripting`、`webNavigation`。  
`host_permissions`: 仅 `https://api.deepseek.com/*`。  
内容脚本 matches 不变。无 `<all_urls>`。
