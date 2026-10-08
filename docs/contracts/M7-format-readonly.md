# Contract：M7 版式只读检查（首切片）

- **状态**：与 M7 首切片实现同步
- **依据**：`PROJECT.md` 2.4、ADR-002、ADR-003、`docs/evidence/poc.md`
- **本切片不定义**：版式写入、Font/ParagraphFormat 探测、结构角色识别、模型调用

## 1. 分层

```text
侧栏「检查版式」
→ Isolated 发 docreview-layout-read
→ Background 确认唯一 WPS frame
→ one-shot MAIN 只读 PageSetup
→ 本地单位判定 + 模板比对
→ 只读报告（符合 / 不符合 / 未检查）
```

版式不调用模型。报告只在页面内存；Background 重启即丢失，不重放。

## 2. 版本化模板 `gbt-9704-2012`

来源：GB/T 9704-2012《党政机关公文格式》§5.1 幅面、§5.2.1 页边与版心（公开摘述的数值，不收录标准全文）。

| 属性 | 标准值 | 容差 |
|---|---|---|
| 纸宽 | 210 mm | ±1 mm |
| 纸高 | 297 mm | ±1 mm |
| 天头（上） | 37 mm | ±1 mm |
| 订口（左） | 28 mm | ±1 mm |
| 下白边 | 35 mm（297−37−225） | ±1 mm |
| 右白边 | 26 mm（210−28−156） | ±1 mm |
| 版心 | 156 mm × 225 mm | 由页边导出，不单独读 |

正文 3 号仿宋、每面 22 行 × 28 字、黑色等本切片不探测，报告中固定 `unchecked`，原因 `not-probed`。

## 3. 只读探测

固定字面量路径（每级 `await`）：

```text
WPSOpenApi.Application.ActiveDocument.Sections.Item(1).PageSetup.{PageWidth,PageHeight,TopMargin,BottomMargin,LeftMargin,RightMargin}
```

`Item` 只允许常数 `1`。若第一节 PageSetup 不是对象，回退 `ActiveDocument.PageSetup`。注入函数必须自包含，不得引用模块作用域。

- 禁止赋值、Range、Undo、Save、Font/ParagraphFormat、动态属性名、任意方法转发。
- 常驻 MAIN 文本 reader 不得增加这些字段。
- 注入函数必须自包含（与 `executeOneShotWrite` 相同约束）。
- 正式 Background 仅注入这个最小 PageSetup one-shot，不再调用 WebOffice、段落格式或 WPS frame 内文档字节探针。单字段缺失/抛错/非有限数字 → 该字段缺省，不失败整次读取（除非没有 WPS API / 无 ActiveDocument / 无 PageSetup 对象）。

`LayoutReadErrorCode`：`no-wps-api` | `api-unsupported` | `target-ambiguous` | `inject-failed` | `unknown`

成功载荷只含可选有限数字，不含正文、URL、frame id。

## 4. 单位判定

用 `PageWidth` 判定整组页边单位；无法判定则六项均为 `unchecked` / `unit-unknown`。

| 启发式 | 单位 | 210 mm 约数 |
|---|---|---|
| `[200, 220]` | mm | 210 |
| `[580, 610]` | pt（mm × 72 / 25.4） | 595.3 |
| `[780, 810]` | px（96dpi，mm × 96 / 25.4） | 793.7 |
| `[11800, 12050]` | twips（mm × 1440 / 25.4） | 11905.5 |
| 其他或 PageWidth 缺失 | 未知 | — |

当前 OA 实测纸宽约 793.73、纸高约 1122.53，按 96dpi 像素换算为 A4。页边 96/120 亦按同一单位换算后再比容差。

换算到 mm 后再比容差。不得把未知单位当 mm。

## 5. 报告

```text
status: match | mismatch | unchecked
```

每项：`id`、`label`、`expected`（展示用）、`observed`（无则 null）、`status`、`reason?`（`not-probed` | `unit-unknown` | `api-unsupported` | `not-number`）。

整体 `ok: true` 仍可全部为 `unchecked`。探测失败时侧栏显示普通错误，不伪造符合。

## 6. 消息

`{ type: 'docreview-layout-read' }`：无正文、无凭据、无额外键。

成功：one-shot 仅返回 `{ ok: true, values: { pageWidth?: number, ... } }`；Background 对外返回比对后的 `{ ok: true, layout }`，解析必须 exact-key。

失败：与现有 Background 失败形状一致，`error` 为上列错误码；详情不得含 URL/key。

`isBackgroundResponse` 必须拒绝夹带 layout 的核稿/对话/写入成功响应。

## 7. UI

- 正文 `ready` 后显示版式区块；按钮「检查版式」；不依赖 API Key。
- 列出模板全部项；未探测项明确「未检查」。
- 无应用、写入、全部应用按钮。
- 脚注：版式检查只读，不会改公文，也不会调用模型。

## 8. 数据源 v2（M7R / ADR-004）

字体/字号/段落格式在当前 OA 不再依赖 WPSOpenApi 的 Font/ParagraphFormat 读接口：

1. 隔离世界只扫描当前 OA 顶页最多 20 个 iframe，优先匹配 `/docs/e9/weboffice_wps*` 的 `fileid` 参数；值仅允许 1–64 位 ASCII 字母/数字，找不到即失败关闭。
2. 使用当前 OA 页同源 `GET /weaver/weaver.file.FileDownload?fileid=`，`credentials: include`、`redirect: error`；10 秒超时、响应 ≤2MB、PK 魔数守卫（不得把 `f=` 当作下载参数）。
3. 内存解析 `word/document.xml`：最多 400 个 ZIP 条目、正文 XML ≤1000000 字符、最多 10000 段（引擎安全上限）；只读取 `w:body` 内段落，文本只取前缀 24 字符供本地分类，正文不进入报告/模型；最后一节 `sectPr` 的 `pgSz`/`pgMar` 供纸张/页边（twips）。
4. method 0 直接读取，method 8 使用 `DecompressionStream('deflate-raw')`；其他压缩方式、`.doc`/OLE2、坏包、缺正文、超时、超限均失败关闭。
5. docx 检查项（含纸张/页边，若 `sectPr` 可读）属于已保存来源；WPS PageSetup 只读仅作兑底。侧栏展示（2.1.47 起）：有当前编辑器实时结果时以其为准，已保存来源的同类项不重复列出，仅当当前内容已符合而已保存版本仍有不符合项时，给出一句保存并刷新后复查的提示及可展开的问题列表；没有实时结果时按已保存来源展示并注明“未保存的修改不在其中”。纸张与页边距（2.1.49 起）：有实时结果时按实时逐节读数（各节宽高与四边，1 毫米容差）判定，结论明确时不受公开 PageSetup 读取失败影响，并显示首个不符合节（无则首节）的毫米读数；逐节读数无法确认时才采用当前编辑器 PageSetup 的完整读数，已保存 `sectPr` 只用于已保存来源展示和“当前已符合、已保存版本不符合”的保存提示。报告对象与判定不因展示合并而改变。通道失败或任一必需属性没有可判定证据时，相应整体项保持 `unchecked`；已观测到的明确不匹配仍为 `mismatch`。原因只使用有限码（fileid-not-found、not-docx、timeout、too-large、network、archive-invalid 等），不伪造符合。

## 9. 不保证

- 当前 OA/WPS 的 PageSetup 可读或单位稳定：2026-10-03 当前部署的公开 PageSetup 属性读取均抛错（见 `docs/evidence/poc.md`），纸张与页边距以实时逐节读数和已保存 `sectPr` 为准。
- 页边距读值等于印刷成品白边。
- 已保存 docx 不包含编辑器中尚未保存的改动。
- M8 白名单写入。


## 2.1.35 实时有效格式与局部复查

在此前最小PageSetup通道之外，按用户本轮授权增加 `executeOneShotLiveLayoutRead`。只在已核对四构建资源、唯一frame内执行；主文档最多10000段/100000字符格式片段/100万UTF-16单位，逐段和字符范围必须完整覆盖。有效值经getPropVal读取；字体只解析普通有效索引，不调用可能补写字体表的便捷getter。隐藏修订过滤沿既有版本语义，正文和原生对象不出MAIN。输出最多32个有界finding，由Background和页面严格解析；`source:live-editor`要求`live-`前缀，其他旧来源保持原校验。报告总上限64项不变。

段距、字体、字号、字距、缩放、缩进、对齐、固定行距、孤行控制按各类最终套用目标核对；任何必需值缺失或未知均不判符合，混合值逐片段检查。段号和计数可展示，最多6个不符段号示例；特殊文字、主题字体和序号字体证据不足明确未知。分节/编号/字体资源/分页诊断仅白名单数值及有界字体名称，无正文片段。

缓存、后台与面板读取生命周期见ADR-004新增节。`docreview-layout-live-read`只接受type键。实时和保存文件卡分别标注来源，保存文件失败不覆盖实时卡。套用成功后自动只读复查，不触发保存、重试或新的格式写入。源切换/格式变化的旧缓存不能授权写入。

## 2.1.41 段落明细与定位

本节补充上面的旧版“无正文片段”输出约束：用户授权增加逐段定位，live finding 可携带最多 30 个 `details`，优先异常段。每条仅有 paragraph（1–10000）、observed/expected（各最多128字符）、status、可选 anchor（最多2048字符、LF换行）。已保存 DOCX 报告不增加正文。原生对象仍不能出 MAIN。

同一段落只传一份 anchor，其他明细按段号共享。anchor 仅为本页只读定位暂存的原文摘录，不显示到诊断、不写 storage、不发送模型。空段可使用相邻文字，上下文超限则不提供定位按钮。明细只显示数值、字体及状态；非固定行距和未经核对的非零行单位值按原始值显示，不编造单位换算。

定位必须由可信点击触发，引用必须存在于当前实时报告；占用共享 reveal 操作槽，重新读取正文并确认唯一匹配，再沿原有 docreview-reveal 范围复核通道选择原文。原文变化、重复、session变化或能力不明均停止。无写入、保存或格式修复重放。

自动复查从3秒开始，结果稳定后按6/12/20秒退避；格式结果变化、重新打开面板、页面恢复可见、手动检查和套用后复核重置间隔。隐藏页面直接清理定时器，写入在途不发起新普通复查；套用后的立即复核与文档代际守卫保留。未验证原生变更事件时不订阅猜测接口。


## 2.1.42 已保存 DOCX 的证据完整性

- 聚合一类段落时逐项记录缺值数量，不能因为已读取段落都符合，就将含未知段落的整组判为符合。已知不符优先报告不符，其余缺失证据报告未检查。
- 字体、字号、字距与缩放读取所有可见文字 run。不同直接值记录为段内混合；任何 run 缺少可判定值时，不用另一个 run 或段落标记的 rPr 冒充整段格式。空段仍可读取段落标记。未实现的样式继承保持未知。
- DOCX 字号/行距已经转换为磅，按磅与模板比较；不再应用旧探针的 px 兼容折算。实时编辑器与旧探针的其他单位处理保持原逻辑。
- mixedFields 仅为本地解析证据，不增加 MAIN 原生对象或模型载荷，不改变格式套用命令。

## 2.1.51 多行标题与落款角色

实时检查与套用使用同一组角色规则（M8 §2）：标题续行按公文标题核对；成文日期期望右对齐、首行 0、右缩进 4 字；发文机关署名期望右对齐、首行 0、右缩进为以成文日期居中的计算值；联系人期望左对齐、首行 2 字。缩进项（界面名“缩进”）对这些角色同时核对首行缩进与右缩进（字符值容差 0.25 字）；只有磅值、没有字符值的右缩进记为无法确认。角色依赖相邻段，先于缓存键确定并计入缓存键；后续段文字只为识别在 MAIN 内读取。

已保存 DOCX 检查只有每段有界前缀：完整（短于前缀上限）的行才参与日期、署名、主送和续行判断。续行计入公文标题卡，主送、成文日期、署名、联系人不计入正文卡（它们的版式由实时检查核对）。诊断不新增字段。

## 2.1.52 落款空行检查

实时检查按套用相同的块规则（M8 §2.1.52）统计正文与第一行署名之间的可见空段数、块内空段数，输出 `live-signature-spacing`（“正文后空N行；落款内空M行”），全部为 3 和 0 才符合；没有署名的文档不输出。侧栏把它作为“落款空行”项展示，诊断沿用 id/状态白名单。已保存 DOCX 检查不判断空行。

## 2.1.54 审查修复

- 序号规则：实时检查、已保存检查与套用（M8 §2）共用同一组标题前缀规则（汉字序号含百、千、零、〇，全角/半角括号与数字，“1.5亿元”这类小数开头按正文）；自动编号标签完整匹配且括号成对。三条路径用同一组样本做一致性测试。
- 已保存 DOCX：读取段落与字符属性前剔除修订历史（`pPrChange`、`rPrChange`、`sectPrChange`、`numPrChange`、表格属性变更）与 `w:del`/`w:moveFrom` 内容，`styles.xml` 同样处理；修订前的旧格式和已删除文字不再当作当前格式。
- 页面下载链接：已知编辑器 fileid 而页面链接无一匹配时，不再采用唯一链接，改走裸 fileid 通道（ADR-004）。
- 段落定位绑定会话读取时的编辑器文档身份（M4 §9）。
