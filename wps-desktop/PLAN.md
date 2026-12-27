# WPS 桌面版移植计划

把网页扩展（泛微 OA 内嵌 WebOffice + Chrome MV3）的能力移植到本机安装的 WPS（JS 加载项）。本文件记录模块映射、阶段和待决事项；产品范围仍以根目录 `PROJECT.md` 为准，桌面版进入正式范围前需在那里单独立项。

## 宿主差异（依据：`experiments/wps-desktop-addin/` PoC，WPS Mac 12.1.28496）

| 项目 | 网页扩展 | 桌面加载项 |
|---|---|---|
| 运行环境 | Chrome MV3：后台 Service Worker + OA 页内容脚本 + 一次性 MAIN 注入 | WPS 内置 CEF（Chromium 104，渲染进程 `--jitless`）：隐藏入口页 + 任务窗格页 |
| 文档 API | WebOffice JSAPI，异步 Promise，部分能力走编辑器内部命令且绑定构建指纹 | 公开对象模型，同步调用；`ListFormat.ListString`、`WidowControl`、`RightIndent`、`PageSetup`、`Revisions` 等 PoC 均可直接读 |
| 文档身份 | OA frame / session / WebOffice 实例 | `Document` 对象（及本地路径，路径不得发给模型） |
| 网络 | 扩展 host 权限绕过 CORS，exact-origin 运行时授权 | 普通网页 `fetch`，受目标服务 CORS 约束（DeepSeek 已确认放行） |
| 凭据存储 | `storage.local`（仅扩展可信上下文） | 侧栏 `localStorage`（明文，按厂商分条；离线加载时与其他本地文件加载的加载项同源）；`wps.PluginStorage` 为会话级 |
| 登录 | `chrome.identity` / Device Auth | 无 `chrome.identity`；需另找方案 |
| 安装 | Chrome 扩展页加载 `.output/chrome-mv3` | `jsaddons/publish.xml` 在线模式（本机 HTTP）或离线包 |

## 模块映射

| 现有模块 | 桌面版处理 |
|---|---|
| `src/document/` | 直接共用（纯文本处理、指纹） |
| `src/review/core/`、`src/review/gateway/` | 直接共用（D1 已用：请求构建、建议整理、编号保护、本地定位、最小差异）；流程编排在网页版内容脚本中，桌面版在 `src/review/review-controller.ts` 另写 |
| `src/review/provider/` | 目录、Adapter、模型调用器 `deepseek-adapter` 已共用（D1）；`provider-store`、`key-store`、`provider-lock` 用到扩展存储，桌面版另写存储实现 |
| `src/review/auth/` | Device Auth/OAuth 依赖扩展能力，桌面版按厂商逐个评估 |
| `src/layout/` | 纸张/页边距报告（`report.ts`）共用；段落规则在网页版 MAIN 读取器内（无法引用模块），桌面版移植为 `wps-desktop/src/layout/live-rules.ts`；`apply-lock` 用到扩展 API，另写 |
| `src/ui/` | 已复用 `ReviewComparison`、`layout-view`（纯展示逻辑）；侧栏外壳桌面版自写 |
| `src/wps/`、`entrypoints/` | 不共用。桌面版在 `wps-desktop/src/host/` 用公开对象模型重写读写 |

网页版改动带到桌面版的流程见 `SYNC.md`；宿主层对应关系登记在 `sync-map.json`。共享模块的判断以 `tests/wps-desktop/boundary.test.ts` 为准：桌面版直接或间接引用到的文件都不得使用扩展 API。需要共用但当前含扩展 API 的模块，先在原处拆出纯逻辑，再由两边各自注入存储/网络实现，不复制代码。

## 阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| D0 骨架 | 目录、构建（Chromium 104）、加载项登记、侧栏空壳读取当前文档、边界检查；同步/发布/回退/调试/自检接口（见 `SYNC.md`） | 完成骨架（`docs/archive/tasks/wps-desktop-skeleton-20261019.md`）；更新与调试接口见 `docs/archive/tasks/wps-desktop-sync-debug-20261019.md` |
| D1 核稿闭环 | 单厂商（DeepSeek）配置与调用；复用核稿 Schema、定位与写事务；单条接受写前复核、写后复读；文档身份绑定 | 完成，2026-10-19 合成文档验收（`docs/archive/tasks/wps-desktop-d1-review-20261019.md`）：Key 仅内存；一键接受、跨段写入、编号修改卡、定位跳转、对话留待 D3 |
| D2 版式只读检查 | 用公开对象模型重写实时版式读取，复用 GB/T 9704 规则与报告 | 已实现（`docs/archive/tasks/wps-desktop-d2-layout-20261020.md`）：规则移植到 `src/layout/live-rules.ts`，纸张卡与展示复用 `report.ts`、`layout-view.ts`；编号序列、字体资源与自动复查暂为“无法确认”或不提供（序号字体、定位已在 D3 补上） |
| D3 写入扩展 | 一键接受、版式套用、编号修改；更多厂商与订阅接入 | 基本完成（`0.12.6` 已同步网页版 `2.1.69` 与 `2026-12-27` 审查修复，`docs/archive/tasks/wps-desktop-sync-20261227.md`）：编号识别与修改已实现（`docs/archive/tasks/wps-desktop-d3-numbering-edit-20261021.md`）；一键接受、版式套用（格式 + 字体颜色 + 空行/空格/全半角，标题下空 1 行为桌面版先行规则）已实现（`docs/archive/tasks/wps-desktop-d3-apply-batch-20261020.md`、`docs/archive/tasks/wps-desktop-d3-text-steps-20261020.md`）；定位（核稿卡与版式逐段）已实现（`docs/archive/tasks/wps-desktop-d3-reveal-20261020.md`）；编号字体检查与套用已实现（`docs/archive/tasks/wps-desktop-d3-number-font-20261020.md`、`docs/archive/tasks/wps-desktop-d3-number-font-apply-20261020.md`）；`Font.Color` 与 `TrailingCharacter` 待真机验收；更多厂商与订阅接入暂不做 |
| D4 分发 | 本机离线安装已完成（不需要后台服务，见 `docs/archive/tasks/wps-desktop-offline-install-20261023.md`）；待做：给同事的安装包、Windows 版验证、企业部署（WPS 的 `forceEnabledJsAddinName` 策略可免确认，未试） | 进行中 |

## 待决事项（进入对应阶段前由用户确认）

1. 目标平台：同事使用 Windows 还是 Mac 版 WPS、版本范围（决定 D4 及 API 差异验证）。
2. OA 公文如何到本机 WPS：OA 是否有“用本地 WPS 打开”的集成，保存回 OA 由谁负责（插件仍不代替保存/提交）。
3. Key 存储：已定（2026-10-22 用户要求“Key 保存在本地，不要每次输入，以后接入的模型也是”）——存侧栏 `localStorage`，按厂商分条（`src/model/local-store.ts`），模型与思考强度一并保存；不用钥匙串辅助程序（用户不接受后台服务）。
4. 订阅类登录（ChatGPT、SuperGrok 等）与无 CORS 厂商：是否接受本机代理（类似现有 Claude 本地代理）。2026-10-21 调研（用户随后决定暂不接入，只保留 DeepSeek API）：侧栏是普通网页，受跨域限制（WPS 内置 Chromium 无 `--disable-web-security`，`oem.ini` 加密不可配）；无凭据预检显示 OpenAI API、Anthropic API（需 `anthropic-dangerous-direct-browser-access`）、方舟 `/api/v3`、`auth.openai.com` 放行，`chatgpt.com/backend-api/codex` 与方舟 `/api/plan/v3`（不允许 Authorization 头）不放行；侧栏内实测 chatgpt.com、Agent Plan 被拦，方舟 v3 用假 Key 的 401 响应也被拦（需真实 Key 再确认）。WPS 提供 `wps.FileSystem`、`wps.OAAssist`（ShellExecute/DownloadFile/UploadFile，社区反馈 Mac 上 ShellExecute 不可用）、`PluginStorage`，没有可自定义请求头的网络接口；侧栏 localStorage 跨重载保留。结论：不部署本机服务时，ChatGPT 订阅与 Agent Plan 无法接入；共享 `createDeepSeekReviewer`、适配器、模型发现、设备码登录均可复用。
5. 加载项来源：已定为离线包（2026-10-21 用户要求即插即用、不部署服务）；2026-10-23 起拆成外壳（WPS 校验的加载项文件夹）+ 侧栏（旁边文件夹），平时更新不再弹“已被修改”确认（`docs/archive/tasks/wps-desktop-offline-install-20261023.md`）。

## 安全不变量映射

`PROJECT.md` §4 全部沿用。宿主相关条款的桌面版表述：

- 第 3、4 条：写入只针对读取时绑定的那个 `Document` 对象，写前核对文档身份、原文与区间，写后复读，不明即锁定；
- 第 5 条：任务窗格关闭或 WPS 重启后不重放写事务，正文与快照只在窗格内存；
- 第 6 条：本地文件路径、文档名同 OA URL 一样不发给模型；
- 第 7 条：Key 按用户选择保存在本机侧栏 `localStorage`（见待决事项 3），只用于调用对应厂商；不进诊断信息、`PluginStorage`、文档或其他去处；侧栏「更换」即删除本机保存的 Key。
- 写入保守：区间含域/表格/内容控件、替换区间格式不一致、区间内夹着已删除的修订内容时不写，卡片说明原因。修订模式（0.12.0 起）：核稿接受与一键规范照常写入，由 WPS 自动记为修订（留痕）；已删除的修订内容不参与核稿、检查与段落编号；自动编号修改在修订模式或有修订时仍不自动做（`docs/archive/tasks/wps-desktop-track-changes-20261023.md`）。
