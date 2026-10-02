# 二级标题段距未归零：单段路径段距补写

用户现象：自动调整格式后，部分文本段前/段后无法归零，目前发现二级标题（（一）级）如此；正文段距经 2.1.2 修复后已正常。
日期：2026-09-14。
版本：2.1.17 试用候选。

## 根因（2026-09-14 排查，未改代码前确认）

- 段距写入双轨制：正文连续段经组写（文档级 Range）+ 仅组写启用的严格跟踪，任一段距字段全层失败即 apply-failed；标题/主送/成文日期及逐段回退段走单段 best-effort，段距失败被完全静默——`StyleWriteResult` 无段距字段，汇总与诊断均不可见。
- 本地合成宿主复现证实三种形态：段 Range 拒写（抛错）→ 套用仍 ok；段 Range 接受但不落盘 → 套用仍 ok；同样拒写发生在组写通道 → apply-failed。即单段路径段距任何失败都不可观测。
- 官方 OA WebOffice ParagraphFormat 字典未列出任何段距属性/方法；`SetSpaceBefore/After`、`SpaceBefore/After`、`LineUnitBefore/After` 仅在 WPS365 补充字典。当前桥对这些写入的接受与落盘无官方保证。
- 当时假设：正文经文档级 Range 组写落盘、标题经段落 Range 单段写未落盘。2026-09-14 A28 真机结果推翻该假设（正文同样存在不为 0），该表述不成立；后续证据与定界见 docs/archive/tasks/spacing-inheritance-evidence.md。

## 修复内容

- `src/wps/one-shot-layout-apply.ts`：
  - `zeroCommandSpacing` 自 `writeStyle` 外提为共享函数；新增 `resolveParagraphFormatLayers`（与 writeStyle 相同的 live+snapshot 层解析）与 `writeSpacingWhitelist`（仅段距白名单：`SpaceBeforeAuto/SpaceAfterAuto`、`LineUnitBefore/LineUnitAfter`、磅值命令/属性、`Spacing`，全部 0 值）。
  - `writeCoverage`（标题/主送/日期/不能入组正文）与 `closePendingBodyRun` 逐段兼容回退：段落 Range 写后，若未走全量文档级回退，则经 `ensureDocRange()`/`buildDocumentRange`（当前段偏移现读现建）无条件补写一次段距白名单。只写段距，不重写字体/缩进/行距/对齐，不重放组写；通道不可用即跳过。
  - `StyleWriteResult` 增加 `spacing`（段前与段后在任一层被接受）；counts 增加 `spacing.success`；汇总增加「段距:n/总」。失败语义不变：仍不失败关闭，但不再静默。
- `src/review/messages.ts`：`LAYOUT_APPLY_COUNT_KEYS` 与 `parseLayoutApplyCounts` 同步 `spacing`（严格 schema，同构建内自洽）。
- `docs/contracts/M8-format-apply.md`：新增 2.1.17 单段路径段距补写条目。

## 已知边界

- 「接受但不落盘」在无文档级通道时本地不可观测，计数仍可能高估；落盘真相以用户保存后 docx 复检为准（与既有「套用不代表符合」一致）。
- 每个单段写入的段落增加一次文档级 Range 构造（读 Start/End）与一次段距白名单写；标题类段与逐段回退段数量有限，不改变正文组写批量化。
- 行单位段距（beforeLines）若在全通道均不可清，本修复不覆盖，需真机 docx 证据单独立项。

## 测试与证据

- 新增 `tests/layout/one-shot-layout-spacing.test.ts` 6 项：拒写→补写归零；静默不落盘→补写归零；全通道拒写→不失败关闭且 `段距:4/5` 可见；文档级通道不可用→优雅跳过；组通道不可用逐段回退→同样补写；组写显式拒写→仍 apply-failed（语义不变）。修复前 5 项红、修复后全绿。
- 更新受既有断言影响的用例：批测「未发生组写」判断改用 `group:Font.` 标记（补写只写段距不写 Font）；apply 测试中文档级 Range 探测次数与 `fallbackPasses` 按新行为更新。
- `pnpm test:scenarios` 328/328；`pnpm check` 85 文件 1327/1327、lint/typecheck/build/MV3 校验通过。
- 候选包 `DocReview-2.1.17-pilot-20260914.zip`，18 文件与构建逐字节一致，SHA-256：`6745a23b9836a6814b85c7d3233521f8c3264831af2a939f279473732eae0fe4`。
- 修复前备份：扩展包 `DocReview-2.1.16-pilot-20260912.zip`（哈希与 CHANGELOG 一致）与源码快照 `DocReview-src-backup-2.1.16-20260914-1028.zip`（SHA-256 `e4d1765bb0bd7337b5e9c4508c49e8e2ee1d03539eb88b501551e8a676aacade`）。

## 非目标

- 不改组写严格失败语义；不新增 API/供应商/权限；不做段距读回验证（桥读取不可靠）；不自动保存/提交；不处理红头/版记/页码。

## 真机复核（A15 扩展）

- 用户重载扩展→测试公文套用→手动保存→重新检测：二级标题段前/段后应为 0 磅；汇总应出现「段距:n/总」。
- 若仍见「1.0磅」级观察值，记录检测卡观察值与 WPS 段落设置对话框单位（磅/行），用于行单位残留立项。
