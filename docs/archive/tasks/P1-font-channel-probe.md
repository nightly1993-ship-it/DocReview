# P1：字体通道只读普查探针

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

## 目标

在 `probe-extension/` 增加一个一键**只读**探针「字体通道普查」，在真实 OA 页面一次回答五个问题：

1. WPS 工具栏 DOM 是否暴露当前字体/字号（选中段前后 diff）；
2. `Find` / `Styles` / `Information` / `ExportAsFixedFormat` / `OAAssist` / `CommandBars` 等 API 家族在该部署上是否存在；
3. 若 `Range.Find` 存在，按格式（`Font.Name`/`Font.Size`）的存在性查询是否可执行；
4. WPS frame 的 `postMessage` 协议里是否出现字体相关字段名；
5. 顶层页与 WPS 帧内 performance 条目中疑似文档资源 URL 线索（仅 pathname + 参数名，不 fetch）。

## 范围

- 只修改 `probe-extension/popup.js`、`probe-extension/popup.html`、`probe-extension/README.md`；
- 新增一个探针函数与一个按钮；不改动现有按钮行为。

## 非目标

- 不修改 `src/`、`entrypoints/`、`config/` 等正式扩展任何文件；
- 不执行任何文档写入、Replace、Undo/Redo、保存、提交；
- 不 fetch 任何文档 URL；
- 不读取或输出文档正文文本；
- 不使用剪贴板（既有 copy 按钮除外）。

## 允许修改

`probe-extension/popup.js`、`probe-extension/popup.html`、`probe-extension/README.md`。

## 安全不变量

1. 探针对文档的唯一操作是改变选区（`Range.Select()` / `Selection.SetRange()`，M7 生产读路径已有先例）；对 `Find` 对象的赋值只作用于新建的**瞬态** Range 的 `.Find`，绝不触碰 `Selection.Find` 或文档对象；
2. 禁止调用：`Undo`/`Redo`、`Save`、任何带替换参数的 `Find.Execute`、对文档对象任何 `Font`/`ParagraphFormat` 赋值；
3. `postMessage` 监听只记录 origin 与顶层键名，不记录任何值；结束后必须移除监听器；
4. URL 只记录 origin + pathname + 查询参数名（不含参数值），总数 ≤20；
5. 所有输出有界：DOM 元素 ≤30、API 家族 ≤20、消息 ≤20、消息采样 ≤1.5s、字符串截断；
6. 不给 WPS 全局对象/原型打补丁，不加载第二套 WPS，不刮 Canvas 像素，不挖 WASM。

## 验收标准

- popup 有新按钮「字体通道普查」，点击后输出完整 JSON 报告，状态行显示一行摘要短码；
- 摘要短码形如 `wps=1 find=obj tb=1Δ styles=0 info=fn exp=0 oa=0 cb=0 msg=3 doc=2`；
- 在无 WPSOpenApi 的普通网页上运行不报错、返回 `wps=0` 空结果；
- `pnpm lint` 通过；不新增依赖；`git status` 确认正式扩展目录无 diff。

## 必须运行的测试

`pnpm lint`（并确认 `pnpm typecheck`、`pnpm test`、`pnpm build` 不回归）。

## 背景

M7 诊断 `font:empty;sel=1;g=none;x=0;sdk=0;inst=0;zip=0` 只排除了 inline Font getter、标记回退、顶层 JSSDK、帧内同源 docx。未探测过：WPS 自身工具栏 DOM（HTML，非 canvas）、`Range.Find` 格式查询、`Styles` 集合、消息协议。本探针用于一次性普查这些通道。
