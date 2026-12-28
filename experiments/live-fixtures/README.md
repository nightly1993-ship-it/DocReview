# DocReview 真机实测样本（live-fixtures）

本目录是开发用的实测样本工具（2026-11-11 从构建输出目录 `.output/live-fixtures/` 移入仓库，避免清理构建目录时丢失），不属于产品，正式代码不得导入，正式构建不包含。样本内容全部虚构；脚本只用于构建样本和只读核对，插件的读取、写入与判定一律走插件本身。`build/` 为 `make.mjs` 生成的数据，已被 Git 忽略；只在用户授权清空重建的测试公文上运行，不保存、不提交、不流转其他公文。

状态（2026-11-05）：构建器 `lib/builder.js`、生成器 `make.mjs` 与样本 S1–S8（`samples/*.mjs`，含 S2L 极长版、S8a–S8d）均已可用；样本说明与预期见 `SAMPLES.md`。

## 新版编辑器复测（2026-12-28）

新增 S9 系列的两份文内附件、内嵌 PNG、纯图片及行内图文样稿，S10 系列覆盖单次核稿字符上限。运行 `node experiments/live-fixtures/make.mjs s3 s9 s9a s9b s10 s10a` 可在本地生成这些样本并更新说明。S3 的单元格顺序按父格文字、内表、父格结束空段计算，逐格比较时保留文档顺序。

本次在已授权的 test 中通过 DevTools 逐篇建样，核对新版资源、文档身份和空闲状态后使用 WPS 原始 HTML 粘贴模式（第三个参数为 0）。省略模式时曾出现智能粘贴等待。建样后以实际段落、节、表格和图像对象为准。样本定义中的纸型、样式和修订须另外核实，直接粘贴不保证带入。旧版构建器的运行说明仅供历史参考。详见[实测记录](../../docs/archive/tasks/oa-structural-20261228.md)。

## 一键接受与版式补测（2026-12-28）

运行 `node experiments/live-fixtures/make.mjs s11 s11a s11b s11c s11d s12 s12a s12b` 生成新样稿。S11c 和 S11d 文字相同，后者在粘贴时显式写入固定 28 磅行距。S12 系列复用 S3 的嵌套表和 S6 的附件说明。浮动图用 S9b 在 WPS 内转换后验证，以宿主的实际图形计数和原始锚点为准。测试操作和各篇结果见[补测记录](../../docs/archive/tasks/oa-batch-and-layout-20261228.md)。

## 百处校对和复杂结构压力测试（2026-12-28）

运行 `node experiments/live-fixtures/make.mjs s13 s13a s13b s14 s14a s14b s14c`。S13、S13a 各有 60、40 个预埋问题。S13b 合并同一批样例，用来比较一次核稿与分篇核稿的差异。生成文件中 `expect.body` 为输入，`expectAfterEdits.body` 只作本地逐段比对，编辑器仅粘贴 `html`。一键接受后分别统计完全匹配、原样未改、其他改写和对照区变化。

S14 系列包含三级表和表内图、跨页合并、混合字符、硬分页记录册。页数、合并行数和实际图形以 WPS 排版后的读数为准。页眉页脚、页码、水印、批注、书签、超链接、脚注、尾注在 S14b 建好后另用宿主创建。见[压力测试记录](../../docs/archive/tasks/oa-stress-20261228.md)。

## 进度记录（第二次暂停时）

- 运行：`node experiments/live-fixtures/serve.mjs` → `node experiments/live-fixtures/make.mjs` → 在 DocReview 的 service worker 中运行 `lib/runner.sw.js`（`op: 'start'` 后台构建、`'job'` 取结果；`'verify'` 只读核对）。S1 构建 2.3 秒、45 条命令，20 段逐字一致、格式抽查全部符合。
- 构建中发现的宿主限制（已写进 builder.js 注释）：去编号命令缺少编辑器自带字段会卡死命令队列；编辑器不接受单独删除段落标记，“上一字＋标记”替换也无效，把“倒数第二个标记＋全文末段标记”置空可行；OA 每次打开公文都会强制开启修订（isCompellentMark=1）。
- S1 实测（2.1.69）：读取“共 471 字”（含 20 个段落标记，可见 451 字，WPS 状态栏 421，口径待议）；格式检查 14 项全部符合、无误报；修订关闭时套用两次结果一致（16 段）、正文与格式不变。
- 发现并已在本地修复（未构建、未真机复测）：
  1. 编号修改卡的“去编号”命令缺少编辑器“无编号”命令的 `bBullet/bOpByKeyboard/bSendGlyphTailBack/glyphTail` 字段，服务端不确认，编辑器此后全部修改排队卡死（`src/wps/one-shot-numbering-convert.ts`，测试 `tests/wps/one-shot-numbering.test.ts`）。
  2. 修订开启时点「套用标准格式」：指针移过侧栏触发的正文刷新（2.1.67 字数随编辑更新）尚未结束，其公开接口读取与套用中的 `WhenStacksEmpty()` 在编辑器串行接口队列里互等，公开接口全部卡死，270 秒后页面锁定（透明监听记录证实）。修复：派发套用前等正在进行的读取结束（`entrypoints/wps-reader.content.tsx` 的 `freshReadsIdle`，测试 `tests/entrypoints/reveal-accept.test.ts` 新增 2 项）。编号转换本来就先排队读一次正文，已串行。
- 待决定：其他页面脚本（如 OA 自身）若在 `WhenStacksEmpty` 等待期间调用公开接口，仍可能互等；可选方案是已核对构建上不再调用 `WhenStacksEmpty`，改用“排在写入之后的一次只读调用”作屏障加原生空闲判断（属于写入同步方式的改变，需用户决定）。
- 已跑：lint、typecheck、上述两个测试文件 130 项通过；未跑全量 `pnpm check`，未构建。

## 完成情况（2026-11-06）

- S1–S8 与新增 S4b（`samples/s4b.mjs`，编号库“一、二、三、”与手打编号混用；`common.mjs` 支持 `expectLabel`）均已构建并实测，问题与建议见 `docs/reviews/live-fixture-findings-20261106.md`。
- test 公文最后保存的版本是 **S7**（边角情况样本，修订关闭时构建）；收尾时已刷新页面，丢弃之后各样本的未保存改动。
- 无人托管期间扩展由后台 `chrome.runtime.reload()` 重载（共 5 次），未用 MCP `reload_extension`。
- 2026-11-06 下午按用户决定复测：新增 `s4c.mjs`（S4b 的粘贴列表版，编号后为制表符、级别带缩进与制表位）、`s7b.mjs`（同四句循环的 2309 字长段内两处错字）、`s7c.mjs`（逐句不同的 2312 字长段内两处错字）。S4b、S4c 编号修改卡在修订开启下转换成功；S7c 长段建议各自成卡、分别接受成功；S7b 因模型另提覆盖错字的“删重复”改写而整段成一张冲突卡（待用户决定）。扩展又后台重载 1 次。
- 2026-11-11：工具移入 `experiments/live-fixtures/`；用 S8a、S3、S4、S7、S7b 复测提示优化与新增检查项（表格宽度、序号连续性），收尾时刷新页面回到已保存的 S7。运行方式不变：`node experiments/live-fixtures/serve.mjs`，改样本后 `node experiments/live-fixtures/make.mjs`。

## 暂停点（2026-11-05 21:50，用户要求次日继续）

- 已修复并通过合成回归、尚未经插件真机复测：①编号转换去编号字段、⑤结果不明后的对话口径、⑥长文排版中段落读不到、⑦套用后复查重试、⑧超长提示文案。②③④（在途读取等待、读屏障、逐处写入落地核对）已真机复测通过。
- 扩展已于 21:49 按用户要求在 DocReview 后台调用 `chrome.runtime.reload()` 重载到最新构建（未用 MCP `reload_extension`），核对：仍在列表、已启用、installType development，新后台启动时间晚于构建。随后刷新了 test 公文页，此后 DevTools MCP 全部调用超时（Chrome 不忙），未能确认侧栏状态。
- test 公文已保存的基线为 **S2L 未排版版**（320 段、14,201 字，修订关闭时构建；OA 打开时会强制开启修订）。
- 本地样本服务已停止；继续前先运行 `node experiments/live-fixtures/serve.mjs`。
- 下一步：确认 MCP 可用 → 侧栏读取 S2L → 修订开启下「套用标准格式」（预期套满 320 段或明确提示未套用段数，复查读不到时自动重试）→ 依次构建并测 S3、S4（含编号修改卡，真机验证①）、S5–S8 → 补完 `docs/tasks/current.md` 2.1.67 节“自建样本全面实测”。

## 第一步：构建手段探测结论

环境：test 公文（WPS WebOffice，已核对的四个构建脚本），DocReview 2.1.67，修订开启、最终状态视图。探测前已接受全部修订（85→0）并关闭修订，探测内容写在同一份公文里，**未保存**。

### 1. 公开 JSAPI（MAIN world，`WPSOpenApi.Application.ActiveDocument`）

| 手段 | 结果 | 说明 |
|---|---|---|
| `Revisions.AcceptAll()` | 可用 | 85 条修订约 0.8 秒全部接受，`Revisions.Count` 读回 0 |
| `TrackRevisions = false / true` | 可用 | 读回一致 |
| `Content.Text = 'A\rB\rC'` | 可用 | 整篇替换（表格一并删除），`\r` 分段；新段落会继承旧段落样式（第 2 段成了“标题 1”），之后需统一设样式。修订开启时的痕迹未测 |
| `Range(a, a).Text = '…'` | 可用 | 插入；` `、`‑`、`­`、`\t`、`\v`（软回车）、`\r` 均按原样写入 |
| `Range` 的 InsertAfter / InsertParagraphAfter / ListFormat / Select / Delete / Paste / Style | **不存在** | 公开 Range 只有 Text、Start、End、Font、ParagraphFormat、Paragraphs、SetRange、Information、Find 等 |
| `Font` / `ParagraphFormat` 赋值 | 可用（插件既有路径） | 公开加粗读写无效（既有证据 poc.md §2.1.67） |
| `Tables.Add(range, 3, 3)` | 可建表 | Table 没有 `Cell`，不能填单元格、不能合并 → 表格改用 HTML 粘贴 |
| `Sections.Item(i).PageSetup` | 可读写 | 单位为 96 dpi 像素（37 毫米≈139.8）；写 TopMargin 立即生效。2026-10-03 记录的“六项读取全部抛错”在当前文档不复现 |
| `ListTemplates`、`Paragraphs`、`Styles` | 不存在 | — |

### 2. 编辑器原生命令（与界面按钮同一路径）

`APP.view.uilManager.editHandler.cmdExecutor.exec({ name: 'formatOp', param: { pos, len, rgs: [{ pos, len }], opType, … } })`：本地执行，立即生效，原生模型读回一致。已实测：

| opType | 含义 | 参数 | 读回 |
|---|---|---|---|
| 12 | 段落样式 | value 0 = 正文 | basestyle 正文 |
| 8 | 字体 | value '仿宋_GB2312' | 中文/西文/复杂文种字体同时设置 |
| 4 | 字号 | value = 磅 × 20（16 磅 = 320） | font_size_normal 320 |
| 0 | 加粗 | value true/false | 既有证据 |
| 11 | 对齐 | 1 左、2 居中、3 右、4 两端 | horizontal_align_mode |
| 13 | 行距 | rule 4（固定）、value 28、unit 0 | exact 560 |
| 102 / 101 / 103 | 首行 / 左 / 右缩进 | unit 4 = 字符，unit 0 = 磅 | first_line_indent_chars 200 |
| 104 / 105 | 段前 / 段后 | value 0、unit 0、isAuto false | 0 / 自动关闭 |
| 115 | 孤行控制 | value false | widow_control false |

完整枚举（只读解析已加载脚本 `825a` 模块）：Font_Bold 0、Italic 1、Underline 2、StrikeThrough 3、FontSize 4、GrowUp 5、Superscript 6、Subscript 7、Font_Name 8、Font_Color 9、Para_ChangeIndent 10、Para_Alignment 11、Style_ApplyToRange 12、Para_LineSpacing 13、Para_ChangeFirstLineIndent 14、List_ApplyToRange 15、Para_RemoveIndent 16、Para_Borders 17、Auto_Number_Continue 18、Auto_Number_Restart 19、Table_ApplyStyle 21、Table_CellAlignment 22、Table_CellFillColor 23、Table_RepeatHeader 24、Table_OutSideBorder 25、Table_FormatAlignment 26、Font_AllCaps 50、SmallCaps 51、DoubleStrikeThrough 52、EmphasisMark 53、Font_Hidden 54、Font_Scaling 55、Font_Spacing 56、Font_Para_ClearFormat 98、HighlightColor 99、Para_ReadingOrder 100、101–105 缩进与段距、Para_OutlineLevel 106、Para_WidowControl 115、KeepWithNext 116、KeepTogether 117、PageBreakBefore 118、Sec_Margins 200、Sec_PageOrientation 201、Sec_PageSize 202。

界面层入口（`editHandler`）：

| 用途 | 调用 | 结果 |
|---|---|---|
| 自动编号 | `paraFormat.setList(id, false, { pos, len }, galleryType)`（与工具栏编号库同一路径，经服务端） | 真正的自动编号，原生 `hasAutoNum()` 为真、`formatAutoNumNode` 读到“一、”“二、” |
| 编号库 | 无 0；“1.(1).①” 3/2；“1. 1.1. 1.1.1.” 6/3、5/3；“①②③” 6/2；“一、二、三、” 1/2；“(1)(2)(3)” 8/2；“(一)(二)(三)” 2/2；“1)2)3)” 5/2；“a.b.c.” 7/2；多级“一 (一) 1. 二” 1/3（id/galleryType） | — |
| 编号降级 | `selection.setPosition(段首, 段首)` 后 `insertTab(false)`（与按 Tab 键相同，命令 typeTab） | “二、”→“（一）” |
| 重新/继续编号 | `changeAutoNum(19 / 18)`（服务端，作用于当前选区） | 未实测 |
| 分页、分节 | `insertBreak(类型)`（服务端） | 类型值未核对；改用 HTML 粘贴 |
| 粘贴 HTML | `pasteHtml(html, { pos, len })` | 见第 4 节 |
| 选区 | `selection.setPosition(begin, end)` | 可用 |

### 3. 真人方式

MCP `type_text` 输入中文、`Enter` 新段（`\r`）、`Shift+Enter` 软回车（`\v`）均可靠。工具栏按钮在快照里无名称、需坐标点击；同一功能已由上表的界面函数覆盖，未逐个点击。

### 4. 粘贴（`pasteHtml`，与 Ctrl+V 粘贴 HTML 同一服务端 paste 命令）

| 内容 | 结果 |
|---|---|
| 表格、`colspan` 合并单元格 | ✓（表内段落 nest_level 1） |
| 嵌套表格 | ✓（内层 nest_level 2） |
| `<ol>` | 真正的自动编号“1.”“2.”；`<ol start=3>` 与 `list-style-type:cjk-ideographic` **不生效** |
| Word 剪贴板格式 `@list l0:levelN {mso-level-number-format; mso-level-text; mso-level-start-at}` + `<p style="mso-list:l0 levelN lfo1">` | **真正的多级自动编号**：“%1、”中文计数、“（%2）”、“%3.”、“（%4）”全部正确，同一列表；`mso-level-start-at:2` 生效（从“二、”起） |
| 字体、字号、居中 | 保留 |
| `<br>` / `mso-tab-count` | 软回车 `\v` / 制表符 `\t` |
| `page-break-before:always` | 分页（原生字符 `\x0f`） |
| `mso-break-type:section-break` | 分节（`\x0c`，第 2 节另起一页） |
| `<img src="data:image/png;base64,…">` | 图片（原生字符 `\x01`；公开 InlineShapes.Count 仍为 0） |
| `@page` 各节页边距 | **不生效**，第 2 节沿用默认 → 改用公开 PageSetup 逐节设置 |
| 文本框 | 未测 |

粘贴的第一段并入光标所在段，末尾保留原段落标记（多出一个空段），构建后需删除。

### 5. 选定的构建流程（待实现）

1. 复位：`Revisions.AcceptAll()` → `TrackRevisions = false` → `Content.Text = ''`；
2. `pasteHtml` 粘贴 Word 格式 HTML（段落、表格、多级自动编号、分页分节、图片）；
3. 删除末尾多出的空段；逐段比对文字，空白、特殊字符差异用 `Range.Text` 修正；
4. `formatOp` 逐段设样式、字体、字号、加粗、对齐、缩进、行距、段距、孤行；
5. 公开 PageSetup 逐节设纸张与页边距；
6. 按样本需要开启修订、再做修订编辑（S5）；
7. 只读核对：可见正文逐段相等、编号标签、表格/节数、格式抽查，只返回布尔值、计数和段序号。

运行方式（待实现）：`node experiments/live-fixtures/serve.mjs` 启动只监听 127.0.0.1:8765 的本地服务；在 DocReview 的 service worker 里 `fetch` 构建器与样本 JSON，经 `chrome.scripting.executeScript({ world: 'MAIN' })` 注入 test 标签页的 WPS 编辑器 frame 执行（已验证 SW 可取本地服务、该 frame 可执行 eval）。

## 暂停时 test 公文的状态

- 内容为探测用的零散段落、2 张小表、多级编号、分页分节、图片段和键盘输入，**未保存**；
- 修订已关闭（原 85 条修订已接受，未保存）；第 1 节上边距被改为约 27.8 毫米（未保存）；
- 按以往记录，不保存直接刷新公文页会回到上次保存的版本。

## 构建与复测（当前用法）

1. `node experiments/live-fixtures/serve.mjs`（后台，只监听 127.0.0.1:8765）；
2. 改样本后 `node experiments/live-fixtures/make.mjs [s1 s2 …]` 生成 `build/<id>.json` 与 `SAMPLES.md`；
3. 在 DocReview 的 service worker 中运行 `lib/runner.sw.js`：先 `op = 'start'`（后台构建，立即返回），再循环 `op = 'job'` 取结果；`'verify'` 只读核对；`'track'`（opts.on）开关修订；`'edits'` 做 S5 的修订编辑；
4. 构建完成后点 OA「保存」作为该样本基线；OA 打开公文时会强制开启修订。

构建器要点：复位（接受全部修订→关修订→清空）→ 粘贴 Word 格式 HTML（等正文段数到齐）→ 删末尾多出的空段（把“倒数第二个段落标记＋全文末段标记”置空）→ 逐段修正文字 → 按连续正文段写基础格式、再写逐段差异（格式核对不过再整体补写）→ 编号调整 → 公开 PageSetup 逐节设页边距 → 只读核对（未通过稍等重核）。
