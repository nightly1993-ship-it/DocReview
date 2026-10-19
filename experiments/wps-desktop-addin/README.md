# WPS 桌面版加载项 PoC

验证网页版扩展能否移植到本机安装的 WPS（JS 加载项 / wpsjs 在线模式）。与正式扩展隔离：不导入 `src/`，不参与构建，正式代码不得依赖。

## 文件

| 路径 | 用途 |
|---|---|
| `addin/ribbon.xml` | 功能区「DocReview PoC」选项卡与「打开侧栏」按钮 |
| `addin/index.html`、`addin/main.js` | WPS 隐藏加载的入口；按钮回调创建右侧任务窗格 |
| `addin/taskpane.html`、`addin/taskpane.js` | 侧栏：读取正文、唯一定位改一处文字并复读、调用 DeepSeek |
| `server.mjs` | 只监听 `127.0.0.1:3889` 的静态服务；`POST /report` 把白名单数值打印到终端，不写磁盘 |
| `register.mjs` | 在 `~/Library/Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/wps/jsaddons/publish.xml` 登记/移除加载项 |

## 运行

```bash
node experiments/wps-desktop-addin/server.mjs
node experiments/wps-desktop-addin/register.mjs install
```

然后**完全退出** WPS（菜单「WPS Office → 退出 WPS Office」；Mac 上关窗口不会退出进程）再打开文档，点功能区「DocReview PoC → 打开侧栏」。撤销：`node experiments/wps-desktop-addin/register.mjs uninstall`，再退出重开 WPS。

只用合成测试文档；不要在真实公文上点「改一处文字」。DeepSeek Key 由用户自己粘贴到侧栏，只在内存里，请求只发合成句，不发正文。

## 结果（2026-10-19，WPS Mac 12.1.28496，合成 docx）

| 项目 | 结果 |
|---|---|
| 加载 | 登记 `jspluginonline`（`enable="enable_dev"`）后重启 WPS，依次请求 `ribbon.xml`、`manifest.xml`（404，可选）、`index.html`、`main.js`；功能区出现选项卡，开发模式另带「打开JS调试器」 |
| 侧栏 | `wps.CreateTaskPane` 停靠右侧正常显示；侧栏页面内有 `wps` 对象 |
| API 形态 | 同步调用（不是网页版 WebOffice 的 Promise）；`Application.Build` = `12.1.28496.28496` |
| 读取 | `ActiveDocument.Content.Text` 61 字、4 段，耗时 0–2 ms；下列 11 项全部可读：`Characters.Count`、`Revisions.Count`、`TrackRevisions`、`Tables.Count`、`Saved`、`Sections(1).PageSetup.TopMargin`、段落 `Font.NameFarEast`/`Font.Size`、`Format.WidowControl`、`Format.RightIndent`、`ListFormat.ListString` |
| 写入 | `Content.Text` 唯一定位 → `Range(start,end).Text` 写前复核 → `Range.Text = ...` → 目标区间与全文复读均与预期一致；`Saved` 随之变为 false |
| 画面 | 侧栏持有焦点时文档画布不立即重绘，点回文档后显示新文字（数据已写入，只是重绘时机） |
| 网络 | 侧栏 `fetch` 跨域调用 `https://api.deepseek.com/chat/completions`（无 Key）返回可读的 HTTP 401，耗时 273 ms；DeepSeek 按来源回显 `Access-Control-Allow-Origin` |

未覆盖：带 Key 的真实回复、修订模式与最终状态视图、自动编号/表格的真实公文、Windows 版 WPS、OA 下发文档到本机 WPS 的链路、其他厂商接口的跨域策略。
