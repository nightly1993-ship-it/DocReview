# 2026-12-27：网页版审计修复与桌面版 0.12.6 同步、基线清理推送

- 网页版（`2.1.69`）：已完成 `2026-12-26` / `2026-12-27` 全面审查修复与验证（见 `docs/archive/tasks/web-audit-fixes-20261227.md` 与 `docs/archive/tasks/web-2.1.67-2.1.69-20261226.md`），`.output/chrome-mv3` 已重新构建。
- 桌面版（`0.12.6`）：已将网页版 `2.1.63` → `2.1.69` 及 `2026-12-27` 审计修复同步移植到 `wps-desktop/`，基线标记为 `2.1.69 / 0.12.6`（`desktop:sync-report` 零漂移），见 `docs/archive/tasks/wps-desktop-sync-20261227.md`。
- 仓库卫生：3 份历史审查文档中的本机绝对路径已脱敏为相对路径；过时 Claude 开发客户端配置已移除，已完成任务卡统一归档至 `docs/archive/tasks/`；全部分支已收敛至 `main` 并推送 `origin/main`。

# 2.1.69 试用候选：套用与检查的标题、主送机关认定统一（2026-11-11）

问题（OA 月报实测，只读核对）：套用后复查仍报第 4 段「缩进」「对齐方式」需调整。第 2 段「……信息月报」因文种词表无“月报”未认作标题续行，按正文套用；套用把第 4 段「各股东单位：」按主送机关（0 缩进、左对齐）写入（主送窗口在标题后保持打开），检查却只认紧接标题的一行为主送，判为正文。
已实现：`one-shot-layout-apply.ts` 与 `one-shot-live-layout-read.ts` 的文种词表同时补“月报、周报、旬报、季报、年报、日报、快报、专报、汇报”；检查改用与套用相同的主送窗口（第一个标题后打开，到第一行冒号称谓行为止）。桌面版未同步（`wps-desktop/src/layout/live-rules.ts` 仍为旧词表）。
验证：`tests/layout/signature-title-roles.test.ts` 新增 3 项；lint、typecheck、145 文件 2285 项测试、构建与桌面版构建通过。真实页面：经 `chrome.runtime.reload()` 重载、刷新后，月报公文套用 37 段（标题 1、主送 1），复查 15 项全部符合。
AI 核稿耗时排查（同一公文，3721 字）：总用时 297 秒，本地准备 26 ms、本地处理 1 ms，其余全是模型往返；火山方舟 Coding Plan + deepseek-v4-1-flash、思考强度「最强」(max)、非流式；输出 32474 token，其中思考 30712（95%），约 109 token/秒。结论：插件无异常，耗时来自最强思考的推理量；非流式期间侧栏看不到思考进度。

# DocReview 当前续接快照

- 2026-11-03：候选 2.1.67 全角/半角：按 GB/T 15834-2011、GB/T 15835-2011 检查并在套用时逐字改正（中文标点全角，数字、小数点、千分位、“1.”序号点半角，数值范围“～”），只改能确定的位置，不符即锁定。2152 项测试、场景 571 项、构建与桌面版闸门通过；真实 OA 待用户在副本验收。见 `docs/tasks/current.md`。
- 2026-11-03：候选 2.1.66 一、二、三级标题与正文同段时标题字体只到第一个句号（含），其后按正文仿宋；无句号或句号后无文字时整段按标题；三级标题加粗。套用与实时检查同规则，分段写不通过时提示手动、不锁定。2144 项测试、场景 566 项、构建与桌面版闸门通过；真实 OA 待用户在副本验收。见 `docs/tasks/current.md`。
- 2026-11-02：候选 2.1.65 按全面审计报告（`docs/reviews/project-audit-20261102.md`）统一修复 16 项与文档漂移：诊断准确性与侧栏用语、权限清理与存储限制的失败开放分支、表格判定回落、后台结果校验、模型完成判定与 POST 不带 Cookie、死模块与页面全局缓存、React 许可、常驻 MAIN 与桌面版边界闸门、补测试。139 文件 2137 项测试、场景 566 项、构建与桌面版构建通过；A-14/A-15 未处理。实现卡 `docs/archive/tasks/audit-fixes-20261102.md`。
- 2026-11-02：候选 2.1.64 修复诊断丢失套用失败原因（`apply-failed` 未在白名单），新增 `layout.applyFailure`；实机重试套用成功，锁定为偶发未复现。见 `docs/tasks/current.md`。
- 2026-10-21：桌面版界面与文字美化（0.11.1，已发布并在测试文档实测）：侧栏按 WPS 风格重做（蓝主色、白面板、折叠模型设置、建议卡与格式检查分组、原生确认框），文字改为简短通俗，调试工具移入隐藏的开发者选项（连点版本号 5 次）；功能区改为「公文助手 / 打开助手」带图标，发布版登记改正式模式（待重新登记实测）。另记录：多厂商接入经调研因跨域与“不部署服务”冲突，用户决定暂不接入，仅保留 DeepSeek（结论见 `wps-desktop/PLAN.md` 待决事项 4）。任务卡 `docs/archive/tasks/wps-desktop-ui-polish-20261021.md`。
- 2026-10-21：桌面版 0.10.2 D3 编号识别与修改：核稿请求带上自动编号（逐段 `ListFormat` 映射到正文行，核对一致才用），补文字序号前确认无自动编号；改自动编号的卡片单独接受，同组后续条目从后往前 `RemoveNumbers` 并写入原序号、恢复缩进，再写新序号，每步核对其余编号不变，失败锁定。WPS 实测编号链文档“二→三”后显示序号不变、仅目标改动；修复转换后画面不刷新（光标移到改动段首）。D3 全部完成。任务卡 `docs/archive/tasks/wps-desktop-d3-numbering-edit-20261021.md`。
- 2026-10-20：桌面版 0.8.3 套用改编号序号字体（桌面版先行）：WPS 的 `ListFormat.ListTemplate` 是副本，改副本后 `ApplyListTemplate(副本, false, 0)` 才生效（接续前一列表会把从“三”起的列表并成“二”）；在段落格式之前执行，写后重读核对，所有编号文字须不变否则停止锁定。WPS 实测变体文档套用后复查全部符合，7 份自测异常 0。任务卡 `docs/archive/tasks/wps-desktop-d3-number-font-apply-20261020.md`。下次从 D3 剩余的“编号修改”继续：先 `desktop:serve`（3890）保持运行，用 `wps-desktop/scripts/make-test-corpus.py` 生成测试文档，只在 `docreview-test-` 文档上操作。
- 2026-10-20：桌面版 0.7.0 编号字体检查：读编号级别字体（`ListLevels.Item(n).Font`），一级黑体、二级楷体、其余仿宋且 16 磅；级别未设字体时 WPS 返回默认值，故级别与段落标记都不符才判不符，否则无法确认。WPS 实测变体文档报 2 处不符并可定位，标准编号文档符合。任务卡 `docs/archive/tasks/wps-desktop-d3-number-font-20261020.md`。
- 2026-10-20：桌面版 0.6.0 D3 定位：核稿建议卡与版式逐段行可在 WPS 中选中原文或问题段落（只读 `Range.Select`，核稿卡重读后唯一定位，版式按段号且要求文档与检查时一致）。WPS 实测表格单元格与第 2 页段落定位正确，3 份一键自测异常 0。任务卡 `docs/archive/tasks/wps-desktop-d3-reveal-20261020.md`。
- 2026-10-20：桌面版 0.5.5 D3 改文字的套用步骤：按网页版规则删除标题上方空行、结束语前空行，落款上方调整为 3 行、落款内不空行，删除落款行首尾与非编号段段首空格；按用户追加要求标题与正文之间留 1 行（网页版尚无，桌面版先行，检查项“标题下方空行”）。写前全部预检、自下而上逐处写后核对、最后逐段与预期一致，否则锁定。WPS 合成文档实测三份全部复查符合；24 份一键自测异常 0（6 份按设计拦下）。任务卡 `docs/archive/tasks/wps-desktop-d3-text-steps-20261020.md`。
- 2026-10-20：桌面版 0.4.1 D3（部分）：一键接受（逐条复核、出错即停、可停止，共享 `refreshAfterVerifiedWrite` 同步其余建议）与只改格式的版式套用（网页版套用路径角色识别、白名单写入、写前后全文一致、修订拒绝、撤销合并、自动复查）。WPS 实测：一键接受 3 条改对 4 处，默认格式文档套用后复查全部符合；分组写入与暂停刷新使约 1200 段长文档套用从约 230 秒降到约 1.5 秒。下一步：改文字的套用步骤、定位、编号字体。任务卡 `docs/archive/tasks/wps-desktop-d3-apply-batch-20261020.md`。
- 2026-10-20：WPS 实机模拟测试（新旧两轮 14 份 `docreview-test-` 文档）。修复：表格/域之后文字偏移与文档位置错位导致写入被拒（`positionForTextOffset` 校准位置，0.3.3）；版式整段读格式含段落标记导致字体“无法确认”（排除段落标记、混合时逐字分段，0.3.3/0.3.4）。复测全部符合预期；域所在段字号读不出的问题经逐字探针确认（域首/末字的范围含隐藏域代码或结束标记）后在 0.3.6 修复。桌面版 0.3.6。详见 `docs/archive/tasks/wps-desktop-d2-layout-20261020.md`。
- 2026-10-19 收尾：桌面版 0.3.2 已发布（模拟核稿、一键模拟测试，仅限 `docreview-test-` 文档）。WPS 实机模拟测试因锁屏未跑，下次从这里继续：`pnpm desktop:serve` 保持运行 → 用 `wps-desktop/scripts/make-test-corpus.py` 生成并在 WPS 打开测试文档 → 侧栏「查看诊断信息」→「运行模拟测试」→ 重点核对修订/域文字与约 1200 段长文的版式检查耗时，有问题再修复。之后决定 D3（版式套用、一键接受、定位）。
- 2026-10-19：桌面版 0.3.0 D2 版式只读检查：对象模型读取换算到网页版原生单位，规则逐行移植自 `one-shot-live-layout-read.ts`（`wps-desktop/src/layout/live-rules.ts`，`sync-map` 已登记），纸张卡与展示复用 `report.ts`、`layout-view.ts`。WPS Mac 实测：默认格式文档报 7 项不符且无无法确认项，按 GB/T 9704 生成的标准文档 13 项全部符合。任务卡 `docs/archive/tasks/wps-desktop-d2-layout-20261020.md`。
- 2026-10-19：桌面版 0.2.2 D1 验收通过（真实 DeepSeek Key、合成文档：核稿 3 条建议，接受两处错别字正文改对）。0.2.1 起 Key 输入框提示右键粘贴（WPS Mac 的 ⌘V 会粘进文档）；0.2.2 建议卡改用共享 `ReviewComparison`，核实提醒不可接受。下一阶段 D2 版式只读检查。
- 2026-10-19：桌面版 D1（0.2.0）：侧栏 DeepSeek 核稿与单条接受，复用网页版请求构建、模型调用器、建议整理与本地定位；写入在 WPS 对象模型上逐项复核（文档身份、修订、域/表格/内容控件、格式一致、编号），写后全文复读，不可确认即锁定；Key 仅内存。共享层仅移动两个思考文本上限常量。WPS 实测更新、写入条件自检与未填 Key 提示正常；真实核稿与接受待用户填 Key 在合成文档验收。任务卡 `docs/archive/tasks/wps-desktop-d1-review-20261019.md`。
- 2026-10-19：桌面版更新与调试接口：网页版为主线，积累后按 `wps-desktop/SYNC.md` 同步——`desktop:sync-report` 按内容指纹分出需移植/自动生效/未实现/未使用，`desktop:sync-mark` 登记基线，`desktop:release` 同步未完成即拒绝、发布前备份，`desktop:rollback` 回退；`pnpm check` 只编译到 `.output/wps-desktop-check`，不动 WPS 在用版本。调试：`desktop:doctor` 自检、`desktop:dev` 调试版（3891，「DocReview 调试」）、侧栏一键复制白名单诊断与 `window.DocReviewDesktopDebug`。任务卡 `docs/archive/tasks/wps-desktop-sync-debug-20261019.md`。
- 2026-10-19：新建 `wps-desktop/` 桌面版工程骨架（D0）：Vite 构建到 `.output/wps-desktop`（Chromium 104）、本机 3890 在线加载项、侧栏读取当前文档段落数/字数（复用 `src/document`），ESLint + 引用链测试锁住与扩展的边界；扩展构建产物与改动前逐字节一致。任务卡 `docs/archive/tasks/wps-desktop-skeleton-20261019.md`，计划 `wps-desktop/PLAN.md`。
- 2026-10-19：WPS 桌面版移植评估与最小 PoC（`experiments/wps-desktop-addin/`，与正式扩展隔离）。Mac WPS 12.1.28496 在线模式 JS 加载项：功能区按钮、右侧任务窗格、同步 API 读正文与 11 项格式/修订/编号属性、唯一定位写入并复读、侧栏跨域 fetch DeepSeek（无 Key 401）均跑通，仅用合成文档。带 Key 回复、修订/编号/表格真实公文、Windows 版、OA 到本机 WPS 的链路未验证。详见该目录 README。
- 2026-10-16：候选 2.1.63 套用时删除文首标题上方的空行（含仅空白段），实时检查新增“标题上方空行”项；接力 ChatGPT 未完成的改动补齐检查/提示/诊断测试与 M7/M8 记录。lint、typecheck、1924 项测试、构建门禁通过；待用户重新加载扩展并在副本验收。详见 `docs/archive/tasks/title-leading-blanks-20261016.md`。
- 2026-10-16：候选 2.1.62 修复 ChatGPT 全部当前七个型号思考强度；界面与核稿/对话发送共用档位映射，保留原选择和凭据。provider 356 项、lint、typecheck、隔离浏览器 UI 和构建门禁通过；GPT-5.6 Sol high 合成真实调用成功。待用户重新加载扩展、刷新公文页；此前版式/编号待验收事项保留。详见 `docs/reviews/chatgpt-thinking-20261016.md`。

- 日期：2026-12-27。扩展候选 `2.1.69`；桌面版 `0.12.6`（`wps-desktop/version.json`，已同步至网页版 `2.1.69`，`desktop:sync-report` 零漂移）。
- 本地全量 `lint`、`typecheck`、`vitest run`（网页版 128 文件、桌面版 20 文件 185 项）、`test:scenarios`（20 文件 752 项）、双端构建与门禁脚本均通过。
- 代码与文档由 Git 管理，仓库仅保留 `main` 分支并已推送 `origin/main`；工作区状态以 `git status` 为准。
- 任务归档：`docs/archive/tasks/`（当前无未完成 `docs/tasks/current.md`）；验收与问题记录入口：`docs/pilot/README.md`。
- 版本变化见 `CHANGELOG.md`。2026-09-09 至 2026-10-01 的逐版续接记录已归档到 `docs/archive/project-log-20261002.md`，更早的见 `docs/archive/project-log-20260904.md`。

## 下一步

- 网页扩展（`2.1.69`）：在真实测试公文副本中继续完成 `docs/reviews/project-audit-20261226.md` 对应的副本验收项（V-01 至 V-07）。
- WPS 桌面版（`0.12.6`）：确认需要本机更新时执行 `pnpm desktop:release`，并在 WPS Mac 12.1 测试文档中实测本次新增的 `Font.Color` 读写（`wdColorAutomatic` / BGR）与 `TrailingCharacter` 编号后空格行为。

## 仍然有效的工程约定

- 证据分级：区分桥内读数、保存后的文件证据和推断；给可扩展 JS 对象赋值后读回不能证明引擎生效；检查数据的新鲜度未确认前，不作为定界依据。
- 格式检查与套用只依据当前编辑器（2.1.60，ADR-004 对格式功能已失效）；已保存 docx 只用于 AI 核稿编号回退，OA 保存后需刷新公文页才能取到新版本。版式写入约定以 `docs/contracts/M8-format-apply.md` 和 `docs/evidence/poc.md` 为准。
- 覆盖构建前，把当前 `.output/chrome-mv3` 备份到 `.output/backups/chrome-mv3-<旧版本>-before-<任务>-<日期>`；回退步骤见 `docs/pilot/installation.md` 与 `docs/pilot/fixed-id-migration.md`。
