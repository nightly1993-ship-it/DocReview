# P2：WPS 命令式 API 调用探测

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

## 目标

P1 证实该 OA 的 WPSOpenApi 桥是**命令式**的：`Find`/`Font`/`ParagraphFormat`/`Information`/`Text`/`Start`/`End` 在 Range/Content 上是函数（`fn`），且报错格式 `The 'X' is marked as required in 'Y()'` 会自报必填参数名。P2 用「无参调用 + 差分测试」回答：

1. `Range.Font()` 无参调用是否返回字体对象（字段名、值形状）；
2. `Range.ParagraphFormat()` 无参调用是否返回段落格式对象；
3. `Range.Find({Text})` 文本查找是否可用；Find 是否接受字体过滤参数（差分：同一 Text 配不同 FontName 的命中差异）；
4. `Range.Information()` 的必填参数名与可查询性；
5. `Document.Words()`、`Application.CommandBars()` 无参调用的返回形状；
6. 函数对象上的 `__name` 注册名；
7. WPS frame 自身的 performance 文档 URL 线索（P1 只查了顶层）。

## 范围

只修改 `probe-extension/popup.js`（在 `fontChannelCensusFrame` 内或新增独立函数 + 按钮「命令式 API 探测」）、`popup.html`、`README.md`。

## 非目标

- 不修改正式扩展；
- 不调用 `ExportAsFixedFormat`（有副作用）；
- 不向 `Font`/`ParagraphFormat` 传入任何属性值（写入风险）；只允许无参调用；
- 不输出文档正文（Text 类结果只记 typeof/长度）。

## 安全不变量

1. `Font()`/`ParagraphFormat()` 只允许**无参**调用（验证前置的桥不会写入；调用对象限定在 `doc.Range(0,12)` 瞬态 Range）；
2. `Find` 只传 `Text`（取自 frame 内读到的前缀，不回传 popup）与字体过滤试验参数，绝不传 Replace 类参数；
3. 所有调用错误全文捕获（≤200 字符）——错误信息就是参数签名证据；
4. 输出有界；解析对象只记键名与标量值（字体名/数字允许，Text 内容禁止）；
5. 不 fetch、不打补丁、不 Undo/Save。

## 验收标准

- 新按钮可跑，报告含每个探测项的 `status/result/keys/error`；
- 摘要短码形如 `font=obj|err:<param> pf=... find=hit|miss fontDiff=diff|same|err info=... words=... cb=... doc=<n>`；
- 普通页面运行不报错；`pnpm lint` 通过。

## 必须运行的测试

`pnpm lint`（typecheck/test/build 不回归）。
