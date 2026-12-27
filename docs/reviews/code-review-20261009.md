**DocReview 全面代码审查｜2026-10-09 开始，2026-10-10 交付**

审查基线：`7dd98b6`，扩展版本 `2.1.55`。本轮确认 7 个问题：6 个 P2、1 个 P3；另有 4 个性能优化方向。没有确认 P0/P1 问题。建议先处理格式结果的新鲜度与 DOCX 误判，再处理读取恢复和性能。

后续状态：2026-10-10 已完成修复及优化，见 [交付记录](../../docs/reviews/review-fixes-20261010.md)。本报告以下内容保留审查时状态，源码行号以 `7dd98b6` 为基线。

本轮仅审查并生成本报告，没有修改产品源码、已有测试、依赖、权限或当前 Task Card。以下问题均用合成数据复现；未将合成复现表述为真实 OA 上的发生记录。

**问题清单**

| 编号 | 优先级 | 问题 | 主要影响 |
| --- | --- | --- | --- |
| F1 | P2 | 自动格式复查失败后保留旧实时结果 | 已过期的“符合”仍被显示为当前编辑内容 |
| F2 | P2 | 自动复查旧响应能覆盖新的手动检查 | 同一文档内结果可能从“不符”回退为旧“符合” |
| F3 | P2 | 分散对齐被解析成两端对齐 | 已保存 DOCX 正文对齐误报符合 |
| F4 | P2 | 忽略自动段前、段后间距开关 | 已保存 DOCX 的自动段距误报为 0 磅符合 |
| F5 | P2 | 分 run 的段首空白使前缀过早截断 | 一个普通段落可使全文自动编号对应失败 |
| F6 | P2 | 启动时固定捕获 WPSOpenApi | 接口稍后初始化时，“重新读取”仍无法恢复 |
| F7 | P3 | XML 实体被二次解码 | 特定字面文本前缀错误，并使编号对应失败 |

P2 表示应正常安排修复的功能正确性问题；P3 表示触发较少的正确性问题。

**F1 — 自动复查失败后，旧实时结果没有失效**

位置：[wps-reader.content.tsx:680](../../entrypoints/wps-reader.content.tsx:680)，显示逻辑见 [layout-view.ts:460](../../src/ui/layout-view.ts:460) 和 [layout-view.ts:560](../../src/ui/layout-view.ts:560)。

`refreshLiveLayout()` 仅在返回非空 `live-editor` 项时替换旧结果。后台返回失败、畸形响应或抛异常时，普通自动复查既不移除旧实时项，也不向用户标明结果过期。界面只要看到旧实时字段，就继续显示“检查的是当前编辑内容……编辑后会自动更新”。

复现：首次检查返回段前间距 `match`；3 秒后的自动检查返回 `{ ok: false, error: 'inject-failed' }`。结果仍保留旧 `match`，`layoutError` 仍为 `null`。如果用户已经改动文档而复查持续失败，旧结论可以一直留在界面上。

建议：失败时将实时结果标记为过期或不可用，明确展示最近成功时间，或降级到已保存结果并注明来源。保留只读复查的既有退避策略。这与 MAIN 正常返回“实时能力不可用”项的路径不同，后者已有替换逻辑。

**F2 — 布局读取缺少独立请求代际，允许旧响应覆盖新结果**

位置：[wps-reader.content.tsx:673](../../entrypoints/wps-reader.content.tsx:673)、[wps-reader.content.tsx:708](../../entrypoints/wps-reader.content.tsx:708)。

自动复查使用 `liveReadBusy`，手动检查使用 `layoutBusy`。自动请求已经在途时，手动检查仍可启动；回执只核对文档的 `readGeneration/session`，没有核对布局检查自身的新旧次序。自动回执会把自己的实时项合并进当时的 `layoutReport`。

复现：自动请求 A 挂起；手动请求 B 完成，报告为 `mismatch`；再释放 A 的旧 `match` 响应。B 的结果被覆盖为 `match`。该用例在同一文档内成立，不依赖换文档。实际发生频率取决于异步响应次序，尚未在 OA 现场观测。

建议：为手动检查、自动复查和套用后复查建立统一的布局请求序列，拒绝过期响应；也可串行调度，但必须保留套用后的强制复查。此问题属于布局报告链路，与 2.1.55 已修复的正文复读排队问题不同。

**F3 — `distribute` 被当成 `both`，导致正文对齐误报通过**

位置：[docx-paragraph-metrics.ts:366](../../src/layout/docx-paragraph-metrics.ts:366)。

映射表将 OOXML 的 `both` 和 `distribute` 都映射为 `3`，而正文规则用 `3` 表示两端对齐。两者是不同的对齐模式，不能合并。[Microsoft 的 JustificationValues 定义](https://learn.microsoft.com/it-it/dotnet/api/documentformat.openxml.wordprocessing.justificationvalues?view=openxml-2.19.0)分别列出这两个值。

复现：使用项目的合规正文 DOCX fixture，仅将 `w:jc w:val="both"` 改为 `w:val="distribute"`。解析结果仍为 `alignment: 3`，合并后的正文卡片仍为 `match`。

建议：为分散对齐保留不同值，或在现有字段无法表达时返回未知；对要求两端对齐的正文应判为不符。需覆盖已保存结果与实时结果不可用时的回退显示，本轮没有发现实时检查也使用这张错误映射表。

**F4 — 自动段距开启时，仍信任应被忽略的数值字段**

位置：[docx-paragraph-metrics.ts:381](../../src/layout/docx-paragraph-metrics.ts:381)，以及同文件的样式段距继承逻辑。

段距解析处理 `before/after`、`beforeLines/afterLines`，没有处理 `beforeAutospacing/afterAutospacing`。自动段距启用时，显式磅值不能证明有效段距为零；自动开关还可能从样式继承。[Microsoft 的 BeforeAutoSpacing 文档](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.spacingbetweenlines.beforeautospacing?view=openxml-3.0.1)明确说明自动启用时忽略 `before` 和 `beforeLines`。

复现：在合规正文中加入 `w:beforeAutospacing="1"`，保留 `w:before="0"`。解析得到 `spaceBefore: 0`，正文卡片为 `match`，与项目“0 磅、0 行、关闭自动”的目标不一致。

建议：段落和样式继承共同解析自动开关，明确直接设置与继承的优先级。已确认开启时应显示不符，无法解析有效状态时应显示无法确认；不能继续用 `before="0"` 得出符合。段后开关采用同样处理。

**F5 — 归一化前提前结束文本扫描，使整份编号对应失败**

位置：[docx-paragraph-metrics.ts:439](../../src/layout/docx-paragraph-metrics.ts:439)、[docx-paragraph-metrics.ts:764](../../src/layout/docx-paragraph-metrics.ts:764)。后续影响见 [report.ts:643](../../src/layout/report.ts:643)。

`paragraphText()` 在原始累计长度达到 24 时停止读取后续 run，随后才去换行、`trim()` 和截断。编号解析则先得到完整可见文字，再归一化并取 24 个字符。段首有空白且文字拆成多个 run 时，两条路径可能得到不同长度的前缀；全文 `every()` 对应失败后，所有段落都会被标为编号未知，已保存样式卡片进一步全部降为 `unchecked`。

复现：普通段落第一 run 为两个空格加 22 个“甲”，第二 run 为“乙丙丁”，后面接一个合法自动编号标题。格式解析前缀只有 22 字，编号解析前缀为 24 字，两段的 `numberingKind` 都变成 `unknown`。将相同可见文字放入单个 run 的对照样本，后续标题正常识别为 `h2`。

建议：两处共享相同的可见文本投影和前缀归一化规则，按归一化后的有效前缀长度停止扫描。保留严格的段落对应守卫，不能通过放宽字符串比较来掩盖偏移。

**F6 — WPS API 晚于内容脚本初始化时，后续重读仍使用旧空引用**

位置：[wps-reader-main.content.ts:75](../../entrypoints/wps-reader-main.content.ts:75)，使用点为 [同文件:197](../../entrypoints/wps-reader-main.content.ts:197) 和 [同文件:316](../../entrypoints/wps-reader-main.content.ts:316)。

`main()` 在 `document_idle` 执行时只读取一次 `window.WPSOpenApi`，后续顶层与子 frame 的读取都引用这个常量。若接口稍后才被赋值，或初始化过程中替换了整个 API 对象，重读不会重新获取当前对象。

复现：启动 MAIN reader 时 API 为 `undefined`；随后赋值为可读取 `Application.ActiveDocument.Content.Text` 的对象，再发起读取并推进 601 毫秒。结果仍为 `no-wps-api`。这是对加载顺序的合成复现，真实 OA 是否出现该顺序尚未验证。

建议：在每次真正开始读取时从固定的 `window.WPSOpenApi` 路径取得当前引用，同一次读取内部保持单一引用。继续使用既有只读白名单、目标与会话核对，不增加任意方法转发。

**F7 — 连续替换导致转义后的数字实体再次被解码**

位置：[docx-paragraph-metrics.ts:182](../../src/layout/docx-paragraph-metrics.ts:182)。

`decodeEntities()` 先将 `&amp;` 替换为 `&`，再扫描数字实体。因此 XML 内容 `&amp;#65;正文` 应显示为字面文本 `&#65;正文`，当前却被解码为 `A正文`。编号 XML 解析使用单次解码，两条路径因此不一致。

复现：编号 DOCX 中第一段包含该字面文本，第二段是正常编号标题。第一段前缀变成 `A正文`，所有段落的编号对应降为 `unknown`。本轮确认的是前缀与检查结果异常，没有据此推断存在错误写入。

建议：用一次实体匹配完成解码，与编号 XML 解析规则保持一致；补充命名实体、数字实体和双重转义字面文本的回归样本。

**性能优化方向与量级**

所有测量均为本机 Node.js `v24.21.0`、macOS arm64 下的合成样本，使用中位数。它们用于识别局部开销，不代表 Chrome/OA 的端到端耗时或模型推理耗时。下述候选实现只在临时验证中使用，没有合入源码。

**O1 — 套用前的表格预检不必解析全部格式和编号。**

位置：[wps-reader.content.tsx:845](../../entrypoints/wps-reader.content.tsx:845)。该调用完整解析 DOCX，最后仅使用表格段落前缀、段落总数和截断状态。字体、段距、页面设置和编号关联在此处没有被消费。

| 合成段落数 | 段落 XML 字符数 | 完整解析中位数 | 仅解压/读取 XML 中位数 |
| --- | ---: | ---: | ---: |
| 1,000 | 178,000 | 16.64 ms | 0.41 ms |
| 4,000 | 712,000 | 57.36 ms | 0.85 ms |

样本含 `numbering.xml`，预热 1 次、测量 7 次。压缩包分别为 1,765 和 4,017 字节，重复文本压缩率很高，不代表实际文档大小。仅解压不是可替代的表格预检实现，不能据此宣称优化后只需 0.85 毫秒；数据说明主要开销在解析阶段。

建议抽出复用有界解压能力的专用表格元数据扫描，保留修订过滤、表格边界、前缀、段落上限和完整性证明。特别不能因为只提取表格而失去 `tableScanComplete` 的严格条件。大文档还可评估分批处理，让出主线程；是否产生长任务及改善多少 INP，需要在 Chrome 中测量。

**O2 — XML 命名空间表只在出现新声明时复制。**

位置：[numbering-xml.ts:58](../../src/layout/numbering-xml.ts:58)。当前每个元素都复制父级 `Map`，大多数节点没有新 namespace 声明。

临时候选仅在当前元素存在 `xmlns` 声明时复制，否则复用不再修改的父表。带 15 个附加 namespace 的合成 XML，预热 3 次、测量 9 次，并核对候选与基线解析树深度相等：

| 段落数 | 当前解析 | 按需复制候选 |
| --- | ---: | ---: |
| 1,000 | 2.162 ms | 1.025 ms |
| 5,000 | 10.790 ms | 5.366 ms |

这是 XML 子过程的收益，不能外推为核稿整体提速约一半。实现时要保留子节点重绑定、兄弟节点隔离及默认命名空间语义。该方向已在当前 Task Card 中明确延期，本轮测量补充了量级。

**O3 — 只需要规范化文字的调用不要同时构造全部边界映射。**

位置：[normalizer.ts:25](../../src/document/normalizer.ts:25)，典型调用为 [document-session.ts:108](../../src/document/document-session.ts:108) 和 [同文件:136](../../src/document/document-session.ts:136)。这些调用只消费 `normalizedText`，但仍分配逐字符数组及 `normalizedBoundaryToRawBoundary`。

含 CRLF 的合成文本，9 次测量的中位数；候选只执行相同的换行替换，已核对文字结果一致：

| 输入 UTF-16 单位数 | 当前含映射实现 | 只转换文字候选 | 当前额外建立的映射项 |
| --- | ---: | ---: | ---: |
| 20,000 | 0.339 ms | 0.030 ms | 18,001 |
| 500,000 | 14.151 ms | 0.914 ms | 450,001 |

普通核稿上限附近每次只是约 0.3 毫秒差异，不能解释用户感知的长时间模型等待；读取大文档时更有助于减少分配与垃圾回收。定位、替换和原文区间转换仍必须保留完整映射。该方向同样属于当前 Task Card 已延期事项。

**O4 — 每次新鲜读取固定等待 600 毫秒，重复调用会累计用户等待。**

位置：[wps-reader-main.content.ts:62](../../entrypoints/wps-reader-main.content.ts:62)、[同文件:374](../../entrypoints/wps-reader-main.content.ts:374)。注释写的是首次快照登记，但计时器用于每次请求。

按现有调用链计算，普通核稿在起始、发送模型前、模型返回后进行 3 次新鲜读取，固定等待分量合计至少 1.8 秒；成功获取编号元数据的路径还增加一次，达到 2.4 秒。单条接受前后两次读取至少累计 1.2 秒；连续接受 10 条时，仅这一等待分量理论上即可达到 12 秒。这是代码路径的定时器累计值，不是 OA 实测总耗时。

建议单独评估在 frame registry 已稳定且 epoch 未变化时减少重复登记等待，首次读取及 registry 变化后仍执行稳定等待，并保留迟到 frame 失效、每次新鲜读取和写前后复核。不能直接把常量改为零、共享旧正文或省略安全复核。当前 Task Card 已明确要求该项单独处理。

**已有优化与审查范围**

已核对并排除重复建议：文本差异展示已有 `useMemo`；后续问题卡片已有 `content-visibility` 与固有尺寸；实时格式检查已有 3/6/12/20 秒退避和短期缓存；格式初检返回新鲜实时结果时不再立即重复读取；Provider 发现缓存、并发限制和凭据刷新合并已存在。

本轮静态审查覆盖扩展配置与构建、Background 消息和注入边界、文档会话及取消、模型 Gateway/Provider/OAuth/SSE、核稿与接受协调、WPS 读取/定位/写入/套用保护、DOCX/编号解析和侧栏渲染。涉及安全边界的检查包括 sender 校验、按 `documentIds` 注入、模型载荷、凭据存储及重定向、写入结果不明时的锁定行为。本轮没有确认需要列为 P0/P1 的缺陷；这不替代真实宿主验收，也不等于对所有输入的形式化证明。

Chrome DevTools 只读确认本机已启用 DocReview `2.1.55`。当前可见页面中没有目标 OA 公文页，因此未执行真实 WPS 交互、写入、保存、模型请求或端到端性能测量。

**验证与交付记录**

- 审查开始时工作区干净；基线为 `7dd98b6`。
- 使用已有本地依赖运行 ESLint、TypeScript 检查，均通过。
- 基线 Vitest：118 个测试文件、1,882 项测试全部通过。
- 另用 3 个临时测试文件验证上述 7 个错误表现，7 项均复现。其断言确认的是当前缺陷行为，不能算修复回归通过。临时测试已在交付前移除；本报告保留触发数据和步骤。
- 构建命令：`pnpm --config.verifyDepsBeforeRun=false build`。使用既有依赖，避免 pnpm 在运行脚本前自动重新安装；未改变依赖或锁文件。
- 构建生成 `.output/chrome-mv3`，26 个文件、966.03 kB；MV3、扩展身份、权限、图标、生产 JSX 和禁止正文存储等构建门禁通过，manifest 版本仍为 `2.1.55`。
- 未重载已安装扩展，未刷新用户公文，未执行真实 OA 保存。现有活动 Task Card 保持原样。

后续修复应先将相应复现改成断言正确行为的回归测试，再实施最小修复；性能改动分别测量。真实环境验收重点为：复查失败时是否显示过期、连续手动检查结果是否稳定、自动段距与分散对齐的已保存检查、晚加载接口后的重读，以及大文档的主线程与阶段耗时。
