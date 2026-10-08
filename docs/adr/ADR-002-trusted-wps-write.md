# ADR-002：可信 WPS 写入边界

- **状态**：Accepted；文本写入见 `docs/contracts/M4-text-write.md`
- **何时读取**：MAIN world、WPS 写入、用户确认、Range 校验、恢复、`uncertain`

## 信任边界

- 页面消息和 MAIN world 不是写入授权来源；
- Accept 必须来自扩展 Shadow UI 的可信用户事件；合成 click 拒绝；
- 常驻 MAIN reader 不包含写命令或任意 WPS 方法转发；
- 写入使用 one-shot MAIN，只定向一个重新验证的 WPS frame，禁止 `allFrames`；
- frameId 跨导航不变，因此写入、恢复、只读定位与版式套用还绑定会话读取时的编辑器文档身份（`documentId` 与地址摘要，2.1.54），身份不一致在派发前拒绝，并按 `documentIds` 注入；2.1.55 起读取前后各核对一次身份，修改类请求必须带身份，Background 区分 `target-changed`（换了文档）与 `target-ambiguous`（无法确认）。

## 文本 Transaction

```text
prepared → applying → verified
                   ↘ restored
                   ↘ failed
                   ↘ uncertain
```

门禁分层：

1. Content Script：新鲜复读、session/fingerprint 校验、LocalResolver 唯一定位；
2. Background：确认唯一批准 WPS frame 且文档身份与请求一致，只注入该文档；注入设等待上限（写入 60 秒、套用 270 秒），超时按结果不明处理，不重试；
3. one-shot MAIN：Range 当前原文匹配才写；
4. Isolated：写后全文复读；不能证明成功则受保护恢复或进入 `uncertain`。

恢复只在当前 Range 仍等于建议文本时写回原文。通用 Undo/Redo 不作为一致性保证。

V1.0 的同段纯文本短片段和唯一定位规则继续适用。2026-09-12用户明确授权受控跨段自动写入：按M4 §4.1仅开放短范围、普通结构、可确认一致格式的上下文，新增只读结构/格式检查，仍只有一次Text赋值。未知能力和复杂结构拒写。连续接受时，每条都重新复读和定位，不沿用旧 offset。2026-10-02（2.1.48）：当前部署公开接口缺少这些检查所需成员，四个已核对构建改用原生只读段落/字符模型执行同等门禁和写后复核；修订模式仅在最终状态视图允许，修改区间不得覆盖已删除修订。仍不调用格式、编号、修订或视图接口，细则见 M4 §4.1。

2026-09-11 用户授权的一键接受沿用上述单卡事务：一次真实点击仅授权当前固定可写集合，整批串行占用操作槽，各卡重新定位及写前后复核。失败、恢复、结果不明、正文或会话变化停止后续卡；取消不打断当前已派发事务的复核。不持久化/重放集合，不保存或整批回滚。详见 M4 第 6 节。

## 实现边界与残余风险

- 当前不持久化 transaction ledger；页面内 `writing/writeLocked` 串行和失败关闭是权威状态；
- Background 重启/返回丢失不重放，页面按 `uncertain` 处理；
- 文档身份只证明 frame 仍是读取时的那份文档，不替代新鲜复读、唯一定位和 MAIN 内 Range 复核；身份只在扩展内部流转；
- WPS `Range.Text` 在复杂段落可能影响局部格式，仍只承诺测试文档中的最小差异替换；
- 探针空正文写 `test` 和 `allFrames` 可逆测试不得再运行或复制。

## 版式写入

GB/T 版式属于 M7/M8。不得复用文本 Range transaction 修改 PageSetup/ParagraphFormat；须另立 Contract，常驻 MAIN 仍不得增加 `APPLY_FORMAT`。
