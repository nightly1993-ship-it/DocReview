# 二次代码审查修复（2026-10-08）

目标：修复对 2.1.54（`cd6f2d7`）全面审查确认的 7 项问题，并去掉格式检查后的重复实时读取。
依据：主 Agent 审查并用仓库源码对合成样本复现第 1、2 项，代码核对第 3～7 项；用户对照 2.1.54 另行核查与复现（现有相关测试 296 项、临时协调器复现测试 2 项、解析与空格合成复现 3 项），确认问题存在，并补充修法要求：复读排队须随会话失效取消、保留超时、不共享旧结果；部分删除空格须分开记录“是否清理完成”与“是否改动文字”；身份前后核对并通过会话有效性检查后再提交快照；性能收益按条件表述，600 毫秒等待单独处理。
范围：
1. 编号对应：`parseNumberingParts` 只取版式时投影段落文字忽略 `w:del`/`w:moveFrom`，与 `withoutRevisionHistory` 后的段落前缀一致。
2. 页面设置：`parseSectionPage` 改用剔除修订历史后的正文，再取最后一节。
3. 复读排队：内容脚本的新鲜复读改为单通道排队；每个等待者在轮到时发自己的请求并开始自己的 10 秒计时；会话失效、重新读取、页面失效时排队者一并以 `document-changed` 结束；排队上限 4，超出即失败。
4. 隐藏段首空格：`deleteHiddenLeadingSpaces` 全部删完才返回 `success`，中途写前复核失败而停止返回 `partial`；调用方 `partial` 计入未清理（`failed`），但与 `success` 一样重新定位后再写格式、读取编号复核用当前文字；未核对的写入仍抛 `GROUP_STRICT_ERROR` 锁定。
5. 文档身份：`startRead` 先查身份再发读取；读取结果到达后再查一次，会话与读取代数仍有效且两次一致才记录身份并提交快照，不一致则该次读取失败，任一无法识别则提交快照但不记录身份。
6. 后台：`injectionTarget` 区分 `target-changed` 与 `target-ambiguous`；写入、定位、套用的结果类型与消息白名单加入 `target-changed`；版式套用的发出前失败列表加入 `target-changed`；页面在写入、核稿定位、格式定位、套用收到它时使会话失效，写入时同时撤销“已派发”标记以免误锁。
7. 消息：`docreview-write`/`docreview-reveal`/`docreview-layout-apply` 必须带合法身份；处理器与注入器的身份参数改为必填，去掉旧调用形状分支。
8. 性能：`startLayoutRead` 结束时，报告已含侧栏可用的实时读数且自请求起不超过 3 秒，则记入退避观测并按计划复查，否则立即复查。
非目标：600 毫秒登记等待策略；换行规范化轻量路径；命名空间表按需复制；身份算法；权限、存储、模型请求与数据流向；真实 OA 写入或保存。
允许修改：`src/layout/docx-numbering-parts.ts`、`src/layout/docx-paragraph-metrics.ts`、`src/layout/apply-lock.ts`、`src/wps/one-shot-layout-apply.ts`、`src/wps/one-shot-write.ts`、`src/wps/one-shot-reveal.ts`、`src/review/messages.ts`、`src/review/background-handler.ts`、`entrypoints/background.ts`、`entrypoints/wps-reader.content.tsx`、对应测试、M4/M7/M8、ADR-002/003/004、`PROJECT.md`、版本文件、`CHANGELOG.md`、`docs/tasks/current.md`、`docs/project-log.md`、本卡。
安全不变量：写入发出后无法确认一律锁定，不重试、不重放；`target-changed` 只在注入前产生，不锁；身份只在扩展内部流转，不进入模型、诊断、日志或存储；排队的复读不共享结果、不跨会话。
验收标准：新增回归在旧代码上失败、修复后通过；第 4 项“只改返回值不重新定位”的改法同样不能通过；现有测试全部通过；构建门禁通过且权限不变。
必须运行的测试：lint、typecheck、全量测试与构建。
状态：已完成（2026-10-08，2.1.55）。lint、typecheck、118 文件 1876 项测试通过（基线 1861）；`pnpm build` 写出 26 文件 965.92 kB，构建门禁通过，权限不变。在云端会话完成，经用户同意在云端容器按锁文件安装依赖；未在真实 OA 运行，未执行真实写入；验收见 `docs/tasks/current.md` 第 13 项。
