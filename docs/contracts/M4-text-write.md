# Contract：M4 单条安全文本修改

> 本合同的文本写入门禁仍有效；其中权限清单是 M4 当时基线，当前累计权限以 `PROJECT.md` 为准。

- **里程碑**：M4
- **状态**：与 M4 实现同步
- **依据**：`docs/adr/ADR-002-trusted-wps-write.md`、`docs/adr/ADR-003-runtime-session-lifecycle.md`、`docs/evidence/poc.md`

## 1. 授权

- 仅 Shadow DOM「接受」或「一键接受」按钮的 `event.isTrusted === true` 可启动。
- 授权一次性：绑定 `transactionId`、当前 `documentSessionId`、该条 `candidateIndex`；单次消费。
- 页面 `postMessage`、合成 click 不得启动写入。

### 按正文位置排列与同段合并

- 用户已授权同段问题集中展示、一键接受。模型返回后，仅使用本地核稿快照的唯一精确位置排序；找不到或有多处的位置不猜测，建议放末尾并提示手动处理。
- 同段（不跨换行或表格单元格边界）的多个有效规则问题合为一张卡，显示该段原文、合并建议、各条类别/说明。单条问题保留原有摘录与接受方式。
- 跨段摘录不等于跨段写入：完整原文唯一、实际最小差异完全处于一个段落且不含边界标记时，可自动接受。优先投影为该段完整唯一上下文并参与同段合并；该段重复或过长时保留原唯一跨段摘录作为单独卡，MAIN 仍只写单段差异。摘录换行先按既有 CR/LF 规则归一化，不因未修改的换行拒写。
- 每个成员先在快照全文唯一定位，再提取实际差异；相同差异去重，不重叠的差异从后往前组合。引用原文重叠不等于修改冲突；实际改动冲突、同位置不同插入或合并后超过 2048 字时不允许整段接受，不自动选择某条覆盖另一条。
- 合并卡使用段落完整上下文，仍必须唯一；只在首次呈现时合成供用户审阅，不能在点击后增添或改变拟修改内容。已全文复核成功的插件事务可按下述规则同步未修改的引用上下文。接受时按新鲜全文与完整上下文重新定位；全文 raw/归一化读数差异不单独拒写。使用一次既有文本 transaction，成功后统一标记该卡已写入，恢复后保持未接受。
- 不循环写入合并卡成员。一键接受按下述固定集合串行处理各卡；前段接受后更新 fingerprint，后段重新计算位置，不沿用显示排序时的 offset。
- 一张合并卡忽略的是该卡全部成员。冲突卡保留每条原文/建议供手动选择；纯空白、单元格标记及超出下述跨段条件的建议保持手动处理。

### 已确认修订后的引用上下文

- 仅在本插件的本条事务全文复读与期望完全一致、且会话仍有效后，按该已知最小差异刷新其他建议；不依据任意新鲜读数推断或跟随外部编辑。
- 前一条差异必须完全落在后一条唯一原文的未修改前缀或后缀；同时更新原文和建议中的这一段上下文，新的引用必须唯一且仍在期望位置，拟删除/插入字符保持不变，长度仍不超过2048。代理字符不可拆分。
- 涉及后一条拟修改区间、边界插入歧义、跨出上下文或新引用不唯一时转手动，不能覆盖前条决定。原有编号、复杂结构或其他手动保护不得移除。
- 原文与建议相同的提醒卡（2.1.50）没有修改意图：前一条差异完全落在其引用内时同步引用；跨出引用时不标“同一修改范围”，仅在引用无法唯一定位时给出定位说明。侧栏只显示一次原文并注明 AI 未给出修改文字，提示末尾的来源代码只保留在数据中。
- 固定批次仍冻结候选id和顺序，不增补候选；每次派发使用同id的新上下文并经过原有全部门禁。新增手动/冲突项停止批次。界面标注上下文同步，复制诊断记录状态、观察阶段及同步次数。

## 2. 写前门禁（全部满足才 apply）

1. 重新只读活动文档（既有 M2 路径，禁止写）。
2. 复读成功且能建新快照；session 必须与核稿一致。全文 raw fingerprint 或归一化读数不一致不单独 `document-changed`。写入 Range 始终来自本次新鲜快照上的唯一定位；该条原文被改掉或出现多处则按第 3 条拒绝。
3. 对该条 `originalText`/`suggestedText`/`ruleId` 在**新鲜**归一化文本上跑 `resolveIssues`：必须恰好一条 `resolved`，且 `originalText` 仍等于命中处。
4. `suggestedText !== originalText`；两者均为纯文本；长度不超过 Schema 上限。
5. raw Range 来自本地边界映射，不是模型 offset。请求保留该条完整 `originalText`/`suggestedText` 上下文，不能在 Content Script 缩成空格、标点等短差异后丢掉定位依据。
6. 目标 WPS frame 恰好一个：`http://192.168.1.7:8089`；0 或多个 → 失败。2.1.54 起还必须是本会话读取时的那份文档：Chrome 的 frameId 跨导航不变，每次读取成功后页面记录编辑器文档身份（frame 当前 `documentId` 与去掉片段的地址摘要，不透明，只做相等比较，不进模型、诊断、日志或存储）。接受前重新查询比对：换了文档则不派发并使会话失效（侧栏提示重新读取），无法确认则拒写；写入与恢复请求都带该身份，Background 再核对一次。2.1.55 起会话读取前后各查一次身份，一致才提交快照（读取期间换了文档则该次读取失败，无法识别时仍可阅读与核稿，但修改类操作拒绝）；写入、恢复与定位请求必须带身份，缺少即 `payload-invalid`；Background 发现身份不一致返回 `target-changed`（注入前，未写入），页面据此使会话失效并提示重新读取、不锁，无法确认唯一可识别的编辑器仍为 `target-ambiguous`。

纯空白原文（空格、制表符、换行等）只作为手动处理提示，不允许接受或跳转；侧栏显示空白种类/数量及缺少上下文的原因，保留忽略功能。两入口在发出复读/MAIN 请求前再次保护。模型提示只在明显误断段、重复空行影响语义时允许提出有两侧文字上下文的跨段修改；本地保护不依赖模型遵循提示。

## 3. Transaction

### 自动编号保护（2.1.8）

呈现前、同段合并前识别新增段首文字序号；已有自动编号提示重复风险，编号未知时提示手动确认。此类卡仍允许只读定位，与同段其他普通改字卡分开，并按正文位置显示。接受入口在新鲜正文上再次检查，不依赖模型分类/说明或是否遵守提示词，不将编号模板拼入 originalText/suggestedText。没有自动编号写入/删除 API。既有纯文字序号改字及普通文字修正继续走原门禁。

```text
prepared → applying → verified
                   ↘ restored
                   ↘ failed
                   ↘ uncertain
```

| 状态 | 含义 |
|---|---|
| prepared | 门禁通过，尚未注入 |
| applying | one-shot 已发出 |
| verified | 复读证明目标处已是 suggestedText |
| restored | 写入未验证成功，且已安全写回 originalText |
| failed | 未写入或明确失败，文档应仍为原文 |
| uncertain | 不能证明成功也不能安全恢复；**锁死后续写入** |

Background 内存 ledger 只用于去重/失败关闭，不恢复执行。Worker 重启视为 uncertain（若当时 applying）或丢弃（页面 session 已死）。

## 4. One-shot MAIN

- 由 Background `scripting.executeScript({ world:'MAIN', frameIds:[id] })` 注入，执行完即结束。请求带文档身份时（2.1.54）先核对身份再改用 `documentIds:[id]` 注入，核对后 frame 载入新文档则注入失败，不会落到新文档。单次注入最长等待 60 秒，超时按 `verify-failed` 进入 `uncertain`，不重试。
- 常驻 `wps-reader-main` **不得**增加写命令。
- 注入函数只允许：读 `ActiveDocument.Content.Text`；`Range(start,end)` 读/写 `.Text`，以及§4.1列明的跨段只读门禁。禁止 Undo、Save、任意方法名转发。
- 写前：在 MAIN 全文复核完整原文唯一性并校准完整上下文 Range，`Range.Text` 必须与 `originalText` EOL 归一化相等；提示偏移本身不能授权重复原文。
- 在已验证的完整上下文内计算最小差异，保留未变化的换行和代理字符边界。局部 Range 的两侧上下文及原文均须精确相等，不通过则拒写。插入可带一个相邻未变字符以避免零宽 Range；差异涉及换段时执行下述跨段门禁。
- 完整上下文复核后，最后新建实际赋值的局部 Range，读取该 Range.Text 后一次赋值；之后不再新建其他 Range 才执行赋值，避免 live Range 代理被重定位。
- 返回 `textAfter` 与实际写入后完整上下文的 `restoreRange: {start,end}`。范围限于本次已验证上下文，不来自模型；仅在页面内存用于本次恢复。
- 立即再读全文返回给 Isolated，不得只信赋值成功。

禁止：`allFrames: true` 的写入；空文档补写 `test`；把探针 `reversibleWpsReplaceFrame` 拷进正式树。

### 4.1 受控跨段写入（2026-09-12 用户明确授权）

- 原文与建议各不超过2048个UTF-16单元、4段，首尾不能是换段符，均有非空白文字；除LF外的控制字符（含制表符、单元格、域和分页标记）拒绝。保留完整唯一上下文，不循环写卡片内的段落。
- 公开接口门禁（未核对构建，或原生模型不可用时）——MAIN额外只读：Document.TrackRevisions必须为false、Shapes.Count为0；Range.Information({Type:12})明确不在表中；Tables/Fields/Revisions/InlineShapes/ContentControls/Hyperlinks/Bookmarks.Count为0；ListFormat.ListType为0；Paragraphs.Count与本范围实际换段数一致。
- Range.Style或Style.NameLocal，以及Font的Name/NameFarEast/Size/Bold/Italic/Underline/Color/StrikeThrough/Superscript/Subscript/Spacing/Scaling，ParagraphFormat的Alignment/FirstLineIndent/LeftIndent/RightIndent/SpaceBefore/SpaceAfter/SpaceBeforeAuto/SpaceAfterAuto/LineUnitBefore/LineUnitAfter/LineSpacingRule/LineSpacing/KeepWithNext/KeepTogether/PageBreakBefore/WidowControl/OutlineLevel必须均可读取、无混合值。新增接口仅用于只读能力检查，不允许修改格式、编号或集合。
- 整个元数据检查有2.5秒上限；缺失、异常或超时均返回写前`boundary-unsupported`，卡片移到手动处理，仍可只读定位。超时后的异步读取不会触发写入。
- 只使用已观察到的一致CR/LF/CRLF段落编码；恢复最后一个已删除的边界时，可使用本事务原文保存的原始编码。赋值Range最后重新取得并复核；一次Text赋值前即标记结果可能改变，setter抛错也按结果未知处理。
- 写后完整上下文、段数、结构、样式及上述格式值必须再次一致，再走原有Isolated全文复读；检查失败返回`verify-failed`并锁定，不重放、不补写格式。仅原有坐标绑定恢复协议允许的情况才恢复文字；不能保证格式时不自动恢复。
- 本地模拟不证明真实OA具备所有接口或保持格式。真实候选验收见A25，缺少接口的编辑器仍需手动处理。

#### 已核对构建的原生门禁（2.1.48，2026-10-02 用户要求在安全前提下实现）

- 依据：2026-10-02 只读探查（`docs/evidence/poc.md`）显示，当前部署的公开 Range 缺少 Style/ListFormat/Tables/Fields/Revisions/Bookmarks/Hyperlinks/InlineShapes，Font.Name/Size 与 ParagraphFormat 各属性不可读，上述公开门禁在此永远拒写；测试公文处于修订模式。
- 启用条件：仅 `revision-stable-read.ts` 的四个已核对构建，WPSOpenApi 与宿主文档对象一致，原生全文长度 1–500000 且 `final.collectPapxs/collectChpxs` 连续覆盖全文（各段 `good`、位置衔接）。否则返回 null，沿用公开门禁。原生全文在本范围必须与经复核的 Range 读数（修订文档为宿主公开投影对应的原生文本）逐字相等，否则拒写。
- 门禁（同样 2.5 秒上限，只读）：
  - TrackRevisions 为 false；为 true 时宿主必须处于隐藏修订的最终状态视图（`isRevisionHiddenMode() === true`），其他值拒写。
  - 文档 Shapes/InlineShapes/Fields 及范围 ContentControls 的 Count 为 0。
  - 范围原生文本除段落标记外无控制字符（单元格、域、对象、分页、手动换行等）。
  - 范围覆盖的原生段落不超过 8 个（含隐藏的已删除段落标记），均 `nest_level=0`、`para_type=0`、无 `table_row`，`list_id=-1` 且 `hasAutoNum()===false`。
  - 各段基础样式、对齐、缩进（绝对值与字符数）、段前段后（含自动与行单位）、行距、孤行/与下段同页/段中不分页/段前分页、`sup_line_num`、`list_level` 的签名一致；缺少对齐、首行缩进、行距或样式读数视为编辑器无法确认。
  - 实际修改区间内每个可见段落标记两侧最近的可见文字字符格式（中西文字体、字号、加粗、倾斜、下划线、删除线、缩放、字距、颜色）一致；一侧为空段时不比较。
- 修订文档的实际修改区间仍不得覆盖隐藏修订（`revision-overlap`）；完整上下文可以含未修改的隐藏历史。写前在可见正文（核稿坐标）确认上下文起点处即为原文。
- 写后：一次赋值后立即重新映射可见正文，前缀、建议文字及其后全部正文须与写前逐字对应；建议文字所在原生段落仍须满足上述段落条件且签名与写前一致。`restoreRange` 取建议文字的实际原生范围。任一项失败返回 `verify-failed` 并锁定；不调用格式、编号、修订或视图接口，不接受/拒绝修订，不补写格式、不重放。
- 拒写原因：`boundary-unsupported` 可附带有限 `reason`（size/encoding/view/objects/special-content/table/numbering/paragraph-format/character-format/unverified-editor/timeout），公开与原生门禁共用；消息层只允许它随 `boundary-unsupported` 出现并按枚举严格校验。侧栏按原因说明为何需手动处理，复制诊断只保留该枚举。
- 仍手动处理：跨表格单元格、自动编号段落、会覆盖已删除修订的修改、段落或拼接处字符格式不一致、含图形/域/内容控件的公文、修订标记视图、超出 4 段/2048 字。

## 5. 复读与恢复

- 期望：新鲜 raw 文本在映射后的区间（或对 suggestedText 的唯一精确匹配）等于建议。
- 若不符：仅当本次 one-shot 返回有效 `restoreRange`，且该实际坐标的完整上下文仍等于 `suggestedText` 时恢复其中差异并再复读；成功 → `restored`，否则 → `uncertain`。禁止拿桥读偏移代替实际坐标，禁止全文搜索建议文本或单个替换字符恢复到别处。
- `uncertain` 后本页生命周期内拒绝一切新写入。

## 6. 批次规则

2026-09-11 用户明确授权「一键接受」：一次真实点击绑定当前文档/核稿会话及当前固定可写卡集合，排除已接受、已忽略和手动卡。每卡使用独立一次性 transaction，逐条新鲜读取、唯一定位、原有写前后复核；整批占用页面操作槽，拒绝重复点击及定位、单条接受、忽略、版式套用、重读的竞争。2.1.11 起，首次事务与单条接受一致，只在新鲜正文中严格复核目标，不因核稿前旧全文快照差异单独拒写。首次成功后的各条新鲜归一化正文仍须等于批次上次确认的快照；不一致即停止，并仅报告长度/差异位置，不把读取差异断言为用户改文。

只有 verified 才累计成功并处理下一张卡。失败、restored、uncertain、文档或核稿会话变化均停止；uncertain 保持页面写锁。停止按钮阻止尚未派发的写入，已经派发的当前事务完成必要复核/恢复后才释放槽。显示已确认/未完成/待手动数量。没有后台续跑、自动重试、重放、整批回滚或 OA 保存；再次处理剩余项必须重新真实点击。

一次 `verified` 后更新本地快照与 fingerprint，**不**作废整批、**不**再调用模型。快照文本必须来自**桥内新鲜复读**（与全部后续复读同通道；真机上 MAIN 侧 `Content.Text` 与桥读存在坐标/内容差异，直接提交 MAIN 读回会切断后续指纹链），复读带一次 300ms 重试；桥内两次都不能确认时只允许第 5 节规定的定点受保护恢复，缺少实际坐标或无法证明恢复则 `uncertain` 锁。下一条 Accept 仍走写前门禁（新鲜复读 + Resolver 唯一定位）。对不上的那一条拒绝即可，其余仍可接受。

## 7. 错误码

2.1.12 来源诊断：卡片首次呈现保留本地匹配次数、读取长度、唯一匹配行号与距末尾字数；定位前/写入前更新当前观察。新鲜读取发现零匹配/多匹配时，原文核对说明直接写入该卡的 manualReason，退出可接受集合，不能反复点击一键写入。诊断不授权坐标或覆盖已有写前后门禁，不将未找到断言为模型幻觉；实际重新核稿前不自动恢复失效卡。仅本页内存，无正文副本/外部日志。

呈现阶段零匹配提示 `source-not-found`，多匹配提示 `source-ambiguous` 与精确匹配数。短标识符套在更长标识符内时只计完整标识符一处；单处命中后可扩展前后文直至 substring 唯一，供 MAIN 复核。两处完整相同仍 `source-ambiguous`，不猜测。零匹配时可在内存忽略空白计算相似次数，仅用于解释空格/换行差异，不返回位置、不生成可写卡、不改变接受门禁。

`not-trusted`、`document-changed`、`source-not-found`、`source-ambiguous`、`no-change`、`target-ambiguous`、`range-mismatch`、`write-failed`、`verify-failed`、`restore-failed`、`uncertain`、`write-locked`。

## 8. MAIN 侧 Range 坐标校准（写入与跳转共用）

- 真机证据：`Content.Text` 字符串下标与 `Range(start, end)` 坐标不一致（同文档正文 7875 字 / Range 7882 字），且 `Range(0,N).Text` 全文视图与 `Range(a,b).Text` 局部读亦互有漂移。
- 写入 one-shot 在 MAIN 内按完整原文解析候选区间：提示偏移 → `Content.Text` 内唯一定位 → `Range` 全文唯一锚点 ±24 滑动；每个完整上下文候选都必须通过严格写前校验（`Range.Text` 与期望文本 EOL 归一化相等），之后才计算局部差异。禁止全文重定位单个空格或标点；全部不过即 `range-mismatch` 拒写，不猜测。恢复只使用实际返回坐标，不走该重定位链。
- 写入不接受插入容忍匹配：替换区间若含额外字符会在赋值时删除它们，因此只有严格等值区间可写。
- 只读跳转（第 9 节）额外允许 ≤16 字符插入容忍与更宽的通道回退；两者互不影响。

## 9. 只读定位跳转（试做）

- 只读定位资格独立于自动写入资格：非空白原文即使因跨段、修改冲突或无法唯一定位而需手动处理，仍可点击查看原文。纯空白仍禁用定位；找不到时给出提示，多处匹配按下述规则处理。

- 侧栏点击建议卡片正文（非「接受」）启动；`event.isTrusted === true`。
- 新鲜复读；核稿 session 仍须一致。按 `originalText` 在新鲜 raw 正文中定位（换行归一化）。全文 raw fingerprint 不一致不单独阻止只读跳转。有多处时跳到第 1 处并提示；找不到则不跳。接受写入仍要求新鲜复读 + session 一致，并在新鲜全文上唯一匹配；不因整篇读数差异单独拒写。
- Background 注入独立 one-shot MAIN（`docreview-reveal`），唯一 WPS frame。核对应 Range.Text 后只调用 `Select`/`SetRange`。禁止赋值 Text、Font、ParagraphFormat、Highlight，禁止 Save/Undo。2.1.54 起核稿卡片与格式检查的定位同样绑定会话读取时的文档身份（规则同第 2 节第 6 条），最长等待 30 秒，超时按定位失败处理。
- 失败不进入 `uncertain`、不锁写入。无跳转能力返回 `api-unsupported`。
- 不持久化位置；每次点击重新定位。
- 隐藏修订（2.1.53）：四个已核对构建上文档含隐藏的删除修订时，先用与写入相同的稳定可见正文把原文定位到可见坐标，再按隐藏区间映射为原生坐标；只有该坐标的 `Range.Text` 恰好等于宿主投影才选中，否则回到下述 Range 校准。核稿卡片与格式检查段落定位共用此路径，仍只调用 `Select`/`SetRange`。
- 跳转从新鲜复读开始到 MAIN 返回结束占用页面操作槽，与接受、版式套用互斥；期间侧栏禁用新的跳转、接受、重新读取。不得覆盖前一次复读的回调，不排队自动写入。
- 跳转结果绑定 document/session 与 review generation；文档失效后清除定位提示并丢弃迟到反馈。接受开始即清除旧定位提示。
- 跳转成功不代表可以接受：跳转允许的多处/容忍匹配不用于写入授权。写前读取失败与该条无法唯一定位分别提示，仍按原有门禁拒写。

## 9. 权限

`permissions`: `storage`、`scripting`、`webNavigation`。  
`host_permissions`: 仅 `https://api.deepseek.com/*`。  
内容脚本 matches 不变。无 `<all_urls>`。

## 只读定位失败诊断（2.1.6）

定位失败的消息往返须保留已有 errorCode 与可选 stage（content/range）、contentLength/rangeLength/divergenceIndex（0–100000000 整数）。MAIN 不附加正文片段；严格 parser 拒绝额外字段与访问器。诊断元数据不参与选区或写入授权，不改变任何匹配/复核门禁。

## Range 坐标有限校准（2.1.7）

完整原文已在 Content 唯一匹配、提示坐标未通过时，仍仅使用现有 Range(start,end).Text 读取。完整 Range 中的原文位置仅作参考；若候选 Range 返回等长、至少 4 字且在完整 Range 中精确唯一的文字，按该观察位置与原文位置的差值推导下一候选。最多 4 次、累计候选偏移距参考点不超过 4096；重复/短/不等长/无匹配读数不推导。随后仍可走既有 ±24 检查；每一结果必须满足完整上下文复核、最小差异/两侧复核及赋值前复核。restore 仍固定原范围，不进入重新校准。

尾部长短差不能作为偏移量。该方法只修复有限候选的覆盖缺口，不证明所有 WPS 坐标视图都可转换。

## 隐藏修订的坐标对应（2.1.32）

- 核稿的稳定可见正文与 WPS 原生字符坐标不同。仅在 `revision-stable-read.ts` 已核对的四个构建脚本及全部只读元数据校验通过时，MAIN 以同一可见正文确认完整原文唯一性，再按被隐藏字符的位置映射原生范围；未知构建继续使用原公开 API 校准路径。
- 只读能力沿用稳定读取的 `APP.data.doc`、`final.collectChpxs`、`specHidden.prime/getText/hiddens` 与宿主修订可见性判断。完整上下文与两侧 Range 读数必须逐字等于同范围宿主公开投影，才能以对应原生文本做最小差异计算；不能去掉未知额外字符或用全文长度差猜坐标。
- 未修改的上下文可以含隐藏历史，实际一次赋值区间必须连续、无隐藏字符、与 Range.Text 逐字相等。若最小改动跨过隐藏字符，返回 `range-mismatch/revision-overlap` 并转手动。跨段修改（2.1.48 起）同样进入 §4.1 已核对构建的原生门禁，不在此路径另行放宽。
- 每次复核重新确认原生正文、文档对象及完整修订可见性；允许缓存补齐已知删除修订，新增未知隐藏范围拒绝。最终赋值 Range 仍最后创建，直接读数与原文相等并再次确认原生快照后才赋值。没有修订接受/拒绝、视图/缓存修改、额外原生命令或自动保存。
- 恢复仍绑定本事务返回的原生坐标，不能重定位。写后仍由原有稳定全文复读确认，失败继续沿用 `uncertain` 规则。
- 写入失败诊断可选 `stage`，仅允许 `revision-read/content/context/coordinates/revision-overlap/flanks/final-range`；仅 `range-mismatch` 可携带，消息层严格校验，复制诊断仅保留白名单阶段，不含正文。
- 合成回归不代表本次真实公文已验收；2.1.31 现场诊断仅能确认 MAIN 门禁失败，不能确定子阶段。

## 2.1.13 复读丢失与失效边界

新鲜复读的回执等待在Isolated端有10秒上限，发送异常也清理本次等待者。2.1.55 起同时到来的复读（如核稿复读与格式定位）排队依次发出，各自独立请求与10秒上限，不共享结果；会话失效、重新读取或页面失效时排队者一并取消。写前复读未完成时不派发写入；已派发后仍沿用既有有限复读/受保护恢复分支，无法确认时锁定，不自动重试写入。单条及批量事务在写后复读/快照提交过程中遇到文档失效，同样置uncertain并保持本页写锁，禁止仅丢弃迟到状态后解锁。
