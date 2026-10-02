> 归档于 2026-10-02：2026-09-11 的开发工具接入记录（含 2.1.12 合成性能 Trace），已由 `docs/references/chrome-development-tools.md` 取代；其中的 Codex MCP 启动路径已过时。

# 本项目的 Chrome 开发工具

2026-09-11 用户授权实施来源诊断、调试接入、官方技能、耗时测量。本文件不扩大 OA 写入/保存权限。

## 已安装与验证

- Codex 全局 MCP：`chrome-devtools`，通过 `/opt/homebrew/bin/npx --yes chrome-devtools-mcp@1.9.0 --categoryExtensions --autoConnect --no-usage-statistics --no-performance-crux` 启动。
- 本机 Chrome：152.0.7977.83。MCP 初始化返回1.9.0，共34个工具，含安装/列出/重载/触发/卸载扩展；实际允许远程调试后 list_pages 成功。本轮没有重载用户正在使用的扩展或保存公文。
- 当前会话工具表不一定热更新；新任务/重新连接 MCP 后可直接使用配置。连接已有 Chrome 时浏览器可能再次要求允许；不要通过修改 Cookie、调试协议状态文件或浏览器安全参数绕过许可。
- 官方项目技能已安装到 `.agents/skills/chrome-extensions` 和 `.agents/skills/modern-web-guidance`，完整性记录在 `skills-lock.json`。安装来源 GoogleChrome/modern-web-guidance，安装 CLI modern-web-guidance 0.0.187。
- 安装器提示 MWG 默认收集匿名使用信息；后续搜索/读取命令均显式设置 `DISABLE_TELEMETRY=1`。检索仅用通用技术问题，不传正文、OA URL、文件标识或用户信息。

## 使用方式

Chrome API/MV3问题按需读 chrome-extensions；前端API/性能问题读 modern-web-guidance，再检索具体指南。本轮读取了 break-up-long-tasks：应先测量长任务，再按需让出主线程，保留不支持新API时的兼容路径。没有把同步WPS写入改成并发、没有为加载技能新增生产依赖。

```sh
DISABLE_TELEMETRY=1 npx --yes modern-web-guidance@0.0.187 search "identify slow JavaScript tasks"
DISABLE_TELEMETRY=1 npx --yes modern-web-guidance@0.0.187 retrieve break-up-long-tasks
```

通用技能中的“持久化Service Worker状态”建议不适用于本项目正文、模型原始输出和写事务；现行ADR/Contract要求页面内存、失效关闭、不重放。尚未授权商店发布，不自动创建或填写开发者账号资料。

## 调试路径

1. 核对侧栏显示的运行版本，避免旧页面脚本被当成新构建。
2. 展开问题卡的“来源核对”，比较初次/最新次数、位置、阶段；读取位置不等于可见页面位置。
3. 展开“核稿耗时”，区分准备、网络等待、首数据、答案开始、后台解析与本地分组。未取得数据不会显示为0。
4. DevTools性能Trace只在测试页/合成页面采集，默认不保存真实OA网络正文、凭据或页面截图。首批测量采用40张合成卡的静态SSR布局，不代表React交互、模型性能或WPS保存效果。

工具配置可由 `codex mcp get chrome-devtools` 查看。仅卸载这一集成时使用 `codex mcp remove chrome-devtools`，不修改其他服务器或模型设置。

## 本轮合成性能记录

2026-09-11，MCP连接已有Chrome已成功；随后使用同版本MCP的隔离无头Chrome采集静态SSR测试页，不访问真实OA。40张建议卡、41个诊断details，使用当前Sidebar与CSS，版本标记2.1.12。原始Trace位于临时文件 `/tmp/docreview-synthetic-ui-trace.json.gz`（临时文件可能被系统清理，不是持久回归夹具）。

Trace包含5427个事件。按CrRendererMain线程汇总完整时长事件：Layout 3.299ms，UpdateLayoutTree 0.232ms，Paint 0.514ms；RunTask最大6.069ms，没有超过50ms的主线程RunTask。Trace另有两次GPU线程任务超过50ms，不将其当作JavaScript长任务。以上仅单次静态页面测量，不含React水合/交互、完整结果处理、WPS桥或模型请求，不据此承诺真实页面不卡或模型已提速。
