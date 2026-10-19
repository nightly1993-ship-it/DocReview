# WPS 桌面版移植计划

把网页扩展（泛微 OA 内嵌 WebOffice + Chrome MV3）的能力移植到本机安装的 WPS（JS 加载项）。本文件记录模块映射、阶段和待决事项；产品范围仍以根目录 `PROJECT.md` 为准，桌面版进入正式范围前需在那里单独立项。

## 宿主差异（依据：`experiments/wps-desktop-addin/` PoC，WPS Mac 12.1.28496）

| 项目 | 网页扩展 | 桌面加载项 |
|---|---|---|
| 运行环境 | Chrome MV3：后台 Service Worker + OA 页内容脚本 + 一次性 MAIN 注入 | WPS 内置 CEF（Chromium 104，渲染进程 `--jitless`）：隐藏入口页 + 任务窗格页 |
| 文档 API | WebOffice JSAPI，异步 Promise，部分能力走编辑器内部命令且绑定构建指纹 | 公开对象模型，同步调用；`ListFormat.ListString`、`WidowControl`、`RightIndent`、`PageSetup`、`Revisions` 等 PoC 均可直接读 |
| 文档身份 | OA frame / session / WebOffice 实例 | `Document` 对象（及本地路径，路径不得发给模型） |
| 网络 | 扩展 host 权限绕过 CORS，exact-origin 运行时授权 | 普通网页 `fetch`，受目标服务 CORS 约束（DeepSeek 已确认放行） |
| 凭据存储 | `storage.local`（仅扩展可信上下文） | 待定：CEF `localStorage` 为明文；`wps.PluginStorage` 为会话级 |
| 登录 | `chrome.identity` / Device Auth | 无 `chrome.identity`；需另找方案 |
| 安装 | Chrome 扩展页加载 `.output/chrome-mv3` | `jsaddons/publish.xml` 在线模式（本机 HTTP）或离线包 |

## 模块映射

| 现有模块 | 桌面版处理 |
|---|---|
| `src/document/` | 直接共用（纯文本处理、指纹） |
| `src/review/core/`、`src/review/gateway/` | 直接共用（不含浏览器 API）；核稿流程的宿主相关部分经接口注入 |
| `src/review/provider/` | 目录、Adapter 共用；`provider-store`、`key-store`、`provider-lock` 用到扩展存储，桌面版另写存储实现 |
| `src/review/auth/` | Device Auth/OAuth 依赖扩展能力，桌面版按厂商逐个评估 |
| `src/layout/` | 规则、比对、报告共用；`apply-lock` 用到扩展 API，另写 |
| `src/ui/` | 视情况复用展示组件；侧栏外壳桌面版自写 |
| `src/wps/`、`entrypoints/` | 不共用。桌面版在 `wps-desktop/src/host/` 用公开对象模型重写读写 |

共享模块的判断以 `tests/wps-desktop/boundary.test.ts` 为准：桌面版直接或间接引用到的文件都不得使用扩展 API。需要共用但当前含扩展 API 的模块，先在原处拆出纯逻辑，再由两边各自注入存储/网络实现，不复制代码。

## 阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| D0 骨架 | 目录、构建（Chromium 104）、加载项登记、侧栏空壳读取当前文档、边界检查 | 进行中（`docs/tasks/wps-desktop-skeleton.md`） |
| D1 核稿闭环 | 单厂商（DeepSeek）配置与调用；复用核稿 Schema、定位与写事务；单条接受写前复核、写后复读；文档身份绑定 | 未开始 |
| D2 版式只读检查 | 用公开对象模型重写实时版式读取，复用 GB/T 9704 规则与报告 | 未开始 |
| D3 写入扩展 | 一键接受、版式套用、编号修改；更多厂商与订阅接入 | 未开始 |
| D4 分发 | 离线包/企业部署、Windows 版验证、升级与回退 | 未开始 |

## 待决事项（进入对应阶段前由用户确认）

1. 目标平台：同事使用 Windows 还是 Mac 版 WPS、版本范围（决定 D4 及 API 差异验证）。
2. OA 公文如何到本机 WPS：OA 是否有“用本地 WPS 打开”的集成，保存回 OA 由谁负责（插件仍不代替保存/提交）。
3. Key 存储：明文 `localStorage`、每次输入只放内存，或借助本机辅助程序进系统钥匙串（D1 前定）。
4. 订阅类登录（ChatGPT、SuperGrok 等）与无 CORS 厂商：是否接受本机代理（类似现有 Claude 本地代理）。
5. 加载项来源：长期用本机 HTTP 在线模式，还是离线包。

## 安全不变量映射

`PROJECT.md` §4 全部沿用。宿主相关条款的桌面版表述：

- 第 3、4 条：写入只针对读取时绑定的那个 `Document` 对象，写前核对文档身份、原文与区间，写后复读，不明即锁定；
- 第 5 条：任务窗格关闭或 WPS 重启后不重放写事务，正文与快照只在窗格内存；
- 第 6 条：本地文件路径、文档名同 OA URL 一样不发给模型；
- 第 7 条：凭据存储方案未定前，桌面版不持久化任何 Key（见待决事项 3）。
