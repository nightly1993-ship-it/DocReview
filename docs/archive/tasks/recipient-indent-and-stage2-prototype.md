# 主送顶格回归修复与第二阶段离线验证

目标：修复用户真实 OA 反馈“主送首行仍空两字”；开始相邻同样式正文合并的第二阶段离线验证。

背景：第一轮每3段同步已获用户速度改善反馈，但主送首行缩进回归。代码仍保留 recipient firstLineIndent=0，真实原因尚需验证，不能称为规则删除。用户明确要求修复并开始下一阶段优化，最新澄清为首行两字（不是整段右移）。

范围：
1. 修复正式套用引擎：主送独立同步，缩进归零应在可能重置缩进的行距/段距命令之后、最终对齐之前完成；保留字体/字号/主送识别与插段规则；正文仍每3段同步。
2. 第二阶段先做离线可运行的同样式连续正文分组原型和对照测试，不接入正式MAIN写入。仅考虑完全相同目标字段、已确认非表格、无需Text修改、完整且连续段落边界、严格文字一致的正文；主送/标题/日期/空段/表格/未知或变化边界必须断组。产出可复跑的模拟验证与下一步接入条件。

非目标：不自动保存/提交OA，不改主送分类规则、不增加全段左缩进字段，不恢复Selection，不删写入通道，不扩大批次至5，不在正式包启用多段Range写入，不新增依赖/权限/网络目的地/storage或日志。

允许修改：
- src/wps/one-shot-layout-apply.ts
- tests/layout/one-shot-layout-apply.test.ts
- docs/contracts/M8-format-apply.md
- experiments/layout-batching/（离线原型与说明，不能依赖或操作真实WPS/OA）
- tests/layout/style-run-plan.test.ts（原型行为测试）
- docs/evidence/poc.md、docs/tasks/current.md（由主Agent记录用户反馈和验收结果）

安全不变量：用户信任/唯一frame/共享写锁不变；Text写前批次flush之后严格复读；文字变动后Range及fallback重新定位；主送段不与正文的2字缩进共用未完成批次；对齐仍是最终格式写入。主送缩进在实际可写的live/snapshot两层归零但不来回写2/0，不把不抛错称为实际落盘验证。发生同步超时/写入异常不增加重试或重放。

验收标准：
- 已有空段和插入新空段两种主送都以firstLineIndent=0，后续正文仍2字。
- 模拟宿主延迟队列及格式setter重置首行缩进，主送最终保持0；正文读取/写入前主送格式完成同步。
- 隐藏空格、严格复读、主送窗口、重定位、表格保护与原有结果协议测试不退化。
- 第二阶段原型的组写模拟与逐段写模拟目标样式完全一致，只有可合并正文减少调用；不跨保护边界；失败的校验不产生组写。
- 主Agent审查diff，独立运行下列Host Gate并记录残余风险。

必须运行的测试：
- pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts tests/layout/style-run-plan.test.ts
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm build
- 原型README中的离线对照命令

实施流程：主Agent规划 → 单一 worker（zai-coding-cn/glm-5.3-flash，max）编码 → 主Agent审查和Host Gate → 仅有阻塞发现时串行修复。

真实验收：用户在测试副本中确认主送已恢复顶格，并保存后检查；此前真实回归已收到，不能将Fake通过当作OA修复已验收。正式多段Range写入接入留在该修复复核及第二阶段边界/API验证之后。

状态：2026-09-06 实现、主 Agent 审查与 Host Gate 完成；待用户在真实 OA 测试副本复核主送顶格，因此活动卡暂不归档。

交付与独立验收：
- 正式引擎仅对主送后置双层缩进归零，主送计数后立即同步并清零，后续正文仍第3段同步；标题/日期保留原顺序及字符缩进不可写时的磅值归零兜底。
- 主 Agent 对任务开始前文件和最终文件逐项审查；两次串行修复收口了范围外顺序变化、主送重复计数、非正文表格跳过及可选字段形状问题。未派独立 Reviewer。
- 主 Agent 独立运行：目标测试82/82（套用63、原型19）；全量916/916（65文件）；typecheck、lint、build 均通过。
- 独立模拟对照：任务基线主送首行2字；最终主送0、后续正文均2字；事件顺序为主送写→同步→正文1/2/3→同步。另验证字符缩进setter抛错时标题磅值缩进仍归0。模拟不能证明真实 OA 成因或修复验收。
- 第二阶段离线原型已完成：全目标字段比较、完整段落与严格 start/end/rawText 复读、相邻位置连续、表格/文字编辑保护边界；原型与正式代码无 import 接线。
- 离线命令 `node experiments/layout-batching/demo.ts` 独立通过：18个目标计划→9次样式写，字段赋值291→147，最终样式一致。这是合成数据的调用模型，不是实际 WPS 调用次数或 OA 耗时承诺；待独立处理的Text写未模拟。
- 产物：`.output/chrome-mv3`；构建验证现有权限/host清单通过，无新增依赖、权限、网络目的地、存储或产品日志。本轮未访问、保存或提交 OA。

最终文件清单：
- `src/wps/one-shot-layout-apply.ts`
- `tests/layout/one-shot-layout-apply.test.ts`
- `docs/contracts/M8-format-apply.md`
- `experiments/layout-batching/src/style-run-plan.ts`
- `experiments/layout-batching/demo.ts`
- `experiments/layout-batching/README.md`
- `tests/layout/style-run-plan.test.ts`
- `docs/evidence/poc.md`、本卡；前阶段卡已移入 `docs/archive/tasks/layout-speed-phase1.md` 并记录用户回归反馈。

残余风险与下一步：重新加载扩展及OA测试副本后，分别验证主送前已有空行、需插入空行两种情况，确认主送顶格、正文2字，再由用户手动保存后检查。真实 WPS 命令行为尚不能从Fake推断；正式多段Range合并尚未启用，后续需先验证主送修复及真实多段Range落盘行为。

续接：用户于2026-09-06明确要求“直接优化到最终版本，bug边做边修”，同意在真实OA复核尚未完成时继续正式接入；未把上一轮待复核状态标记为已验收。
