# WPS 桌面版 D1：AI 核稿闭环（2026-10-19）

与 `current.md`（网页扩展 2.1.63 待验收）并行的独立任务卡。前序：`docs/archive/tasks/wps-desktop-skeleton-20261019.md`、`docs/archive/tasks/wps-desktop-sync-debug-20261019.md`。

- **目标**：在本机 WPS 侧栏完成“填 DeepSeek Key → AI 核稿 → 按正文位置显示建议卡 → 单条接受（写前复核、写后复读）/忽略”的闭环，核稿提示、Schema、定位、建议整理与网页版共用同一份代码。
- **范围**：
  - 共享层（行为不变的拆分）：核稿思考文本上限常量移到 `src/review/provider/thinking.ts`，使模型调用器 `deepseek-adapter.ts` 不再经 `messages.ts` 间接引用 `src/wps/`；边界检查只跟随运行时引用（`import type` 不计入）。
  - 桌面版：DeepSeek 设置（Key 仅内存、型号、思考强度）、fetch 传输（复用 `redirect-locked-fetch`）、核稿流程控制器、建议卡 UI、单条接受与写入适配、诊断事件、`sync-map` 登记。
- **非目标**：一键接受、跨段写入、自动编号识别与编号修改卡、定位跳转、对话、其他厂商与订阅登录、Key 持久化、版式；以上在桌面版一律转手动或不提供。
- **安全不变量**：
  - 发给模型的只有正文与核稿参数，不含文件名、路径、文档身份或指纹；Key 只在侧栏内存，不写入 PluginStorage/localStorage/诊断。
  - 核稿前后各实时读取一次，正文变化即作废结果；建议位置只由本地快照计算。
  - 接受：只由按钮触发；绑定核稿时的文档（`FullName` 只在本机比较）；新鲜全文上 `resolveIssues` 恰好一处；最小差异不得跨段/单元格；写前核对 Range 原文、无修订与修订模式、无域/表格/内容控件，编号守卫段落无自动编号；写后全文复读须与预期一致，否则 `uncertain` 并锁定本侧栏写入；不重放、不依赖撤销。
- **验收标准**：合成文档上核稿得到建议卡；接受一条后正文按建议修改且复读一致；正文在核稿期间被改动时结果作废；不满足写入条件的卡显示具体原因且不写入；诊断信息只含数值与枚举。
- **必须运行的测试**：lint、typecheck、全量 vitest（含新增桌面控制器/写入/传输测试）、`build`（扩展行为不变）、`desktop:build`；`desktop:sync-report`→`sync-mark`→`release`；本机 WPS 合成文档实测（真实 DeepSeek 调用需用户在侧栏填 Key）。

## 结果

- 共享层：`MAX_REVIEW_THINKING_CHARS`、`REVIEW_THINKING_PREVIEW_CHARS` 移到 `src/review/provider/thinking.ts`（`messages.ts`、`deepseek-adapter.ts`、`Sidebar.tsx` 改为从此引用）；扩展构建产物仅压缩变量名/顺序变化。边界检查改为只跟随运行时引用。
- 桌面版：`src/model/desktop-reviewer.ts`（复用 `createDeepSeekReviewer` 与 `createRedirectLockedPostJson`，Key 仅内存）、`src/review/review-controller.ts`（三次实时读取、`organizeParagraphReview`/`protectNumberingSuggestions`/`resolveIssues`/`minimalReplaceSpan` 复用、跨段/编号修改卡转手动、不可确认即锁定）、`src/host/text-write.ts`（文档身份、全文、修订模式/修订、Range 原文、域/表格/内容控件、格式一致、编号守卫，写后全文复读）、侧栏设置/建议卡/诊断展开区、`probeWriteSupport` 写入条件自检。`sync-map` 登记“核稿流程编排”“文本写入”为已移植；桌面版 0.2.0，已 `sync-mark`（网页版 2.1.63）并发布。
- 检查：lint、typecheck、129 文件 1986 项测试（桌面版 63 项）通过；`build`、`desktop:build` 通过。
- WPS 实测（合成文档）：「点击更新」载入 0.2.0；写入条件自检全部可读（修订模式 false、修订 0、Range/域/表格/内容控件/字体/编号标签均可读，Chromium 104）；未填 Key 时核稿提示填写。发现 WPS 任务窗格内点击不触发 focus，已改为收起再打开或显示期间每分钟检查更新。
- 0.2.1（用户反馈“无法粘贴 Key”）：复现确认 WPS Mac 把 ⌘V 交给文档（测试文字被粘进文档，已撤销），侧栏收不到按键；`navigator.clipboard.readText()` 在侧栏中既不返回也不报错；输入框右键菜单「粘贴」可用。改为在输入框下方明确提示“右键点输入框选择「粘贴」，按 ⌘V 会把 Key 粘贴进文档”。WPS 实测：右键粘贴测试文字 → 使用 → AI 核稿，DeepSeek 返回 401，侧栏提示 Key 无效（读取、请求、跨域与失败提示链路正常），测试 Key 已清除。
- 用户实测（真实 Key，合成文档）：核稿 2 秒返回 3 条建议（“贯切”“文挡”两处错别字与一条“特此通知”核实提醒）。据截图修正 0.2.2：建议卡改用网页版共享的 `src/ui/ReviewComparison`（逐字增删高亮；无修改文字的提醒只列原文并说明需核实），可否接受改用共享 `manualReviewReason`，提醒卡不再显示「接受」。
- 2026-10-19 用户验收通过：在合成文档上接受两处错别字，正文改对。D1 完成。
