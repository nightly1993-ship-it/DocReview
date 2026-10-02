# Task Card：M7 GB/T 9704-2012 版式只读检查（首切片）

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：用户同意本地只读探测正文/四级标题/公文标题（不调模型、不写）
- **日期**：2026-08-27
- **依据**：`PROJECT.md` 2.4 模块 C / V1.3；ADR-002；`docs/evidence/poc.md`（PageSetup 未验证）
- **用户前提**：ChatGPT、SuperGrok、火山 Agent Plan、DeepSeek 已能连接；M6 目录与协议暂时冻结

## 目标

```text
用户点击「检查版式」
→ Background 对唯一 WPS frame 注入 one-shot MAIN 只读 PageSetup
→ 本地按 GB/T 9704-2012 版本化模板比对
→ 侧栏只读报告：符合 / 不符合 / 未检查
```

- 与 AI 核稿独立，不调用模型，不写 WPS，不保存/提交/流转。
- 未探测到、单位不明、混合值或 API 缺失的属性必须显示「未检查」，不得编造数值。
- 常驻 MAIN 文本读取路径保持只读 `Content.Text`；版式读取走另立 one-shot，对标现有文本 one-shot 的单 frame 定向。

## 范围

- 版本化模板：A4 幅面与页边（天头/订口及由版心导出的下边/右边），容差 ±1 mm。
- 只读探测：`PageSetup.PageWidth/PageHeight/TopMargin/BottomMargin/LeftMargin/RightMargin`。
- 侧栏「版式」区块：用户显式点击才探测；展示当前值 → 标准值。
- Fake WPS + 纯函数比对 + 消息/注入定向的自动化测试。

## 非目标

- 任何 PageSetup/Font/ParagraphFormat 写入、`APPLY_FORMAT`、复用文本 Range transaction。
- 用模型识别标题/正文/层级或生成版式数值；不检测公文红头、页码、版记；Font/ParagraphFormat 写入仍属 M8。
- 自动在每次正文读取时探测；持久化正文或版式快照；声称 PageSetup 已在真实 OA 验证。
- 修改 M6 模型目录/协议；新增 host permission、依赖或 `storage.sync`。

## 允许修改

- 新建 `src/layout/`、`src/wps/one-shot-layout-read.ts` 及对应测试。
- 扩展 Fake WPS、Background 消息、`wps-reader` Isolated 协调器、侧栏 UI/CSS。
- 不得改常驻 MAIN 文本 reader 的固定路径；不得给 MAIN 增加写命令。

## 安全不变量

- 页面/MAIN 不是授权来源；注入只定向重新确认的唯一 WPS frame，禁止 `allFrames`。
- one-shot 函数自包含，只字面量读属性并 `await`，永不赋值。
- 不把 OA URL、frame/session/fingerprint 或正文发给模型（本切片无模型调用）。
- Background 不持久化、不重放版式读取；失败关闭为「未检查」或可见错误，不重试写。

## 验收标准

- 模板数值可追溯到 GB/T 9704-2012 幅面/版心，不整篇摘录标准正文。
- 单位可判定（mm / pt / twips）时给出符合或不符合；否则整组页边为未检查。
- 侧栏不出现应用/写入按钮；核稿 Accept 仍只改正文。
- 指定测试通过；真实 OA 由用户在测试文档上点「检查版式」验收，代理不操作 OA 保存/提交。

## 必须运行的测试

`pnpm exec vitest run` 覆盖新建 layout/one-shot-layout 测试，以及 messages、background-handler、sidebar 相关回归。主 Agent 重跑 Host Gate。
