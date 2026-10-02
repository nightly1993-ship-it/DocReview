# 探针：段前段后命令签名（只读/缺参）

- **状态**：2026-09-02 按用户新任务暂停；尚未完成，不得视为验收记录

## 目标

在隔离探针里增加一步：枚举 live `ParagraphFormat` 键名与类型，并对疑似段距 **Set\*** 方法做无参调用以抓桥签名。不写 0 磅、不 CloseUp、不保存。用真实 OA 报告决定下一步套用通道。

## 非目标

- 不改正式扩展套用逻辑
- 不运行可逆替换测试、不对齐写入、不 Save
- 不调用 CloseUp/OpenUp/Space1/Reset

## 允许修改

- `probe-extension/popup.html`
- `probe-extension/popup.js`
- `probe-extension/README.md`（一段说明）
- `docs/tasks/current.md`

## 安全不变量

1. 只 `getOwnPropertyNames`/`typeof` + 白名单方法无参调用（缺参预期报错，不写入）。
2. 禁止 CloseUp、OpenUp、OpenOrCloseUp、Reset、Space1/15/2、SetFixedLineSpacing 以外的已知会写入的无参方法。
3. 报告无正文、无 URL 参数值；error ≤ 200。
4. 不 allFrames 写入正文；沿用现有探针 MAIN 注入方式。
