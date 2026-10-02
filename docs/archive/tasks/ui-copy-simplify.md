# 界面与文案精简（2026-10-02）

目标：让普通用户一眼看清检查结果和下一步。合并格式检查中“实时”与“已保存”重复展示的结果，精简侧栏、弹窗和设置页的标题、按钮、提示与错误信息；技术细节移入「一键复制诊断信息」。
范围：侧栏（核稿、格式检查、对话、页脚）、弹窗/设置页状态提示、读取/写入/定位/套用/对话的用户提示；新增格式结果的纯展示整理函数；诊断白名单补充移出的技术信息；版本 2.1.47 及文档记录。
非目标：不改检查规则、判定阈值、读取与写入流程、定位/套用逻辑、权限、存储、模型请求和 MAIN 侧读取实现；不新增功能或依赖。唯一的时序调整：手动检查完成后立即做首次实时复查（原为 3 秒后），后续 3/6/12/20 秒退避不变。
允许修改：`src/ui/`、`src/review/core/review-ui.ts`、`src/wps/read-capacity-message.ts`、`entrypoints/wps-reader.content.tsx`（文案与诊断接线）、`entrypoints/popup/`、对应测试、`package.json`/`config/manifest.ts` 版本、`CHANGELOG.md`、`docs/tasks/current.md`、本卡。
安全不变量：诊断仍为显式白名单，不含正文、定位锚点文字、Key、URL、文档/会话标识或模型原文；新增字段只收枚举、数字和按固定格式严格校验的统计串。可信点击、写入锁、失败关闭、写前后复核不变。
验收标准：格式检查同一项目不再以实时/已保存两份重复列出；问题项排在最前并说明问题与处理方式；两种来源结论不同时有一句简短说明；界面不再出现内部错误码和实现术语；被移出的技术信息可在诊断中找到；`pnpm check` 通过并写出 `.output/chrome-mv3`。
必须运行的测试：`tests/ui`、`tests/review/core/review-ui.test.ts`、`tests/layout`、`tests/entrypoints` 定向测试；`pnpm check`。
状态：本地完成（2.1.47 候选），真实 OA 界面待用户重载扩展后按 `docs/tasks/current.md` 第 5 项验收。
本地证据：lint、typecheck、112 文件 1746 项测试通过；新增 `tests/ui/layout-view.test.ts` 及实时读取到展示/诊断的解析联调用例；`pnpm build` 26 文件 930.06 kB 且构建门禁通过；合成数据渲染 7 种侧栏状态在隔离浏览器目视检查。构建经 corepack 并关闭 pnpm 依赖重装检查（现有 node_modules 记录的存储目录不在本机），锁文件未变。
