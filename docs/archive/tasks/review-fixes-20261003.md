# 代码审查修复与优化（2026-10-03）

目标：修复 Codex 审查（基于 2.1.53 / `2edfb77`）确认的 6 项问题，并落实三条优化：拆出可独立测试的纯逻辑、补跨路径与异常路径回归、为注入操作设统一等待上限。
依据：主 Agent 逐条核对代码，第 1、3、4 项用合成样本复现（结论见对话记录）；Chrome 文档确认 frameId 跨导航不变、documentId 随新文档变化（Chrome 106+，本项目最低 111）。
范围：
1. 段首空白清理：一旦发出 Text 写入而核对未通过，立即 apply-failed 锁定，不再整段重写、不再写后续格式；隐藏空格循环每次删除后核对首字确已变化，否则同样锁定；未发出写入前的失败仍只跳过该段空格。
2. 文档绑定：后台新增 WPS 目标查询（documentId 与框架地址摘要组成的不透明身份）；每次读取成功后记录会话身份，接受/恢复/定位/套用前再次查询并比对，不一致则不派发并使会话失效；后台按身份再核对一次并以 `documentIds` 注入。
3. 已保存 DOCX 链接：已知编辑器 fileid 且无匹配候选时不再采用唯一候选。
4. DOCX 修订历史：解析段落/字符属性前剔除 `pPrChange`、`rPrChange` 及删除/移出内容，旧格式不再当作当前格式。
5. 标题规则统一：套用、实时检查、已保存检查及落款判断共用同一组序号规则（全角/半角括号、全角/半角数字、百千零〇），并排除“1.5亿元”这类小数开头；用同一组样本做跨路径一致性测试。
6. 诊断模型：分别记录核稿与对话各自请求时的模型和返回模型，不再用当前选择冒充请求模型；诊断格式升级。
7. 优化：把套用结果提示、目标身份比对等纯逻辑移出内容脚本并单测；后台对注入操作设等待上限（只读超时按失败，写入/套用超时按结果不明锁定，不重试）。
非目标：不改模型请求、权限、存储、数据流向；不重写 MAIN 套用函数结构（序列化注入要求函数自包含，只能内部整理）；不做真实 OA 写入。
允许修改：`src/wps/one-shot-layout-apply.ts`、`src/wps/one-shot-live-layout-read.ts`、`src/wps/one-shot-reveal.ts`、`src/layout/classify.ts`、`src/layout/docx-format-source.ts`、`src/layout/docx-paragraph-metrics.ts`、`src/review/background-handler.ts`、`src/review/messages.ts`、`entrypoints/background.ts`、`entrypoints/wps-reader.content.tsx`、`src/review/sender-policy.ts`（新消息的发送方许可）、`src/ui/diagnostics.ts`、`src/ui/Sidebar.tsx`（诊断入参）、新增纯逻辑模块、对应测试、M4/M7/M8/ADR-002/ADR-004、`PROJECT.md`、版本文件、`CHANGELOG.md`、`docs/tasks/current.md`、`docs/project-log.md`、本卡。
安全不变量：写入发出后无法确认一律锁定，不重试、不重放；任何身份不一致都在派发前拒绝；身份只在扩展内部流转，不进入模型、诊断、日志或存储；诊断仍为白名单数值/枚举。
验收标准：第 1、3、4 项的复现样本改为失败关闭/拒绝/无法确认；导航后旧身份无法注入；“(一)”在三条路径一致；诊断请求/返回模型按请求记录；注入超时行为符合上述规则；现有测试全部通过。
必须运行的测试：`tests/layout`、`tests/wps`、`tests/review`、`tests/ui`、`tests/entrypoints`；lint、typecheck、全量测试与构建。
状态：已完成（2026-10-03，2.1.54）。lint、typecheck、118 文件 1861 项测试通过；`pnpm build` 写出 26 文件 965.33 kB，构建门禁通过，权限不变。实现补充：身份摘要不含地址片段（`#` 之后），页内锚点变化不算换文档；实时检查的自动编号标签同样要求括号成对。未在真实 OA 运行，未执行真实写入；验收见 `docs/tasks/current.md` 第 12 项。
