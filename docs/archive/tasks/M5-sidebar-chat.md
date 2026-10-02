# Task Card：M5 侧栏 AI 对话

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：已完成（用户认可侧栏对话可用）
- **日期**：2026-08-25
- **依据**：`PROJECT.md` 2.3 §2.2、`docs/adr/ADR-001-model-gateway.md`
- **用户已确认**：V1.0 文本核稿可用，进入下一 part（对话）

## 目标

在核稿侧栏底部增加多轮对话：把当前正文（及用户问题）发给当时配置的 DeepSeek，展示回复。对话不得写 WPS、不得保存/提交。历史只留当前页面。

> M5 已完成。M6 完成后，对话改走 Registry 当前模型；本卡片不定义当前 Provider。

## 范围

- 侧栏底部聊天区：输入、发送、消息列表；
- Background 新消息 `docreview-chat`；仍用同一 Key/思考档位/host；
- 系统提示：讨论公文修改，不得声称已写入；
- 历史仅 Content Script 内存；重新读取/关闭侧栏清空；
- 字数与超时沿用核稿上限；回复截断到固定上限；
- Vitest 覆盖组包、解析、适配器抽文本、侧栏展示。

## 非目标

- 对话结果自动写入公文；
- 长期持久化对话；
- 多模型/OAuth；
- 版式模块。

## 安全

- 不发送 OA URL、session、fingerprint；
- 页面碰不到 Key；
- 无新 host、无 storage.sync。
