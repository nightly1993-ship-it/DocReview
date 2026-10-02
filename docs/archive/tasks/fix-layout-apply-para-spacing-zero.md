# 套用：段前段后写入 0 磅

## 目标

用户点击套用后，正文/标题/主送/成文日期等已套用段落的段前、段后落到 **0 磅**（关闭自动段距，并清掉以行/网格为单位的段距）。保存后再检查，段前段后不应再显示非 0。

## 背景

当前 `writeStyle` 只 `assign(SpaceBefore/SpaceAfter, 0)`，且 Contract 把段前后标成 best-effort。WPS 365 ParagraphFormat 另有：

- `LineUnitBefore` / `LineUnitAfter`：段前/段后（网格线/行）
- `SpaceBeforeAuto` / `SpaceAfterAuto`：自动段距

公文里常见「段前 0.5 行」这类行单位；只写 `SpaceBefore=0` 不会清掉行单位，自动段距开启时磅值也会被忽略。官方 WebOffice 字典未列这些属性，WPS 365 字典有；以保存后 docx 为准。

## 范围

- MAIN `writeStyle` 段距写入顺序与测试
- fake-wps-api 为新属性提供可写记录（与现有 SpaceBefore 相同）
- 检测：docx `w:beforeLines` / `w:afterLines` 非 0 时不得把段前/段后当成 0 磅符合
- M8 Contract 白名单补一句；PROJECT 版式能力句如需点名段前段后则改半句

## 非目标

- 不新增套用计数协议字段（不改 `LAYOUT_APPLY_COUNT_KEYS` / summary 形状）
- 不改对齐、行距、缩进、页边、空格、表格跳过通道
- 不自动保存/提交；不增加权限/host/依赖/日志
- 不承诺孤行控制、字距、缩放（仍 best-effort）
- 不把未经验证的方法名（如不存在的 SetSpaceBefore）写进主路径

## 允许修改

- `src/wps/one-shot-layout-apply.ts`
- `src/testing/fake-wps-api.ts`
- `tests/layout/one-shot-layout-apply.test.ts`
- `src/layout/docx-paragraph-metrics.ts`
- `tests/layout/docx-paragraph-metrics.test.ts`
- 若现有 fixture 需要：`tests/fixtures/docx-fixtures.ts`、`tests/layout/report.test.ts`（仅因 beforeLines 行为）
- `docs/contracts/M8-format-apply.md`
- `PROJECT.md`（仅版式能力那一句，不改版本号）
- `docs/tasks/current.md`

## 安全不变量

1. 仍须用户点击套用；不调用模型；不 `allFrames`；不重放。
2. 表格内段落仍全部跳过，不写段距。
3. 只写白名单段落格式字段；不写路径、正文、URL。
4. `uncertain` 写锁仍不可绕过。
5. 赋值失败跳过该属性，不因段距失败关闭整次套用。

## 实现约束

1. 在现有 `SpaceBefore`/`SpaceAfter` 赋值处，对 live 与 snapshot 两层按此顺序写 0：
   `SpaceBeforeAuto` → `SpaceAfterAuto` → `LineUnitBefore` → `LineUnitAfter` → `SpaceBefore` → `SpaceAfter`（值均为 `0`）。
   Auto 用数字 `0`（WPS 365 记为 Long / msoFalse），不要只写 `false`。
2. 继续保留现有 `Spacing`/`WidowControl` 赋值，不要改它们的语义。
3. `assign` 失败不得抛出；不要为段距增加 settle 或新方法探测（除非该对象上已有函数且调用零参数/零值——默认不要）。
4. fake-wps-api：在 `paragraphFormatAssignments` 模式下为上述四字段加与 SpaceBefore 相同的 mutable + 记录；未声明时普通对象赋值即可。
5. 检测：`w:before`/`w:after` 仍 twips/20=磅。若 `beforeLines`/`afterLines`（百分之一行）> 0，则对应 spaceBefore/spaceAfter 不得落在 0±0.6 内（任一正行距至少记为 1，避免 0.5 行被 0.6 容差误判符合）。不要新增 metrics 字段。
6. 更新 `one-shot-layout-apply.test.ts` 里写死的 `live:SpaceBefore` 顺序断言。
7. 不改 `executeOneShotLayoutApply` 的注入边界、段落上限、表格前缀逻辑。

## 验收标准

- 套用测试：正文/标题段会把 Auto、LineUnit、SpaceBefore/After 写成 0；表格段仍不写。
- 属性赋值顺序与约束 1 一致（至少 live 层含这六项）。
- `beforeLines>0` 且 `before` 缺省或 0 的 docx，解析后 `spaceBefore >= 1`。
- 现有对齐/行距/缩进/页边测试不回退。
- 无新权限/依赖/host。

## 必须运行的测试

Worker：`pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts tests/layout/docx-paragraph-metrics.test.ts`

主 Agent：lint、typecheck、相关 vitest，必要时全量 test/build。

## 真实 OA

用户重载扩展后套用 → 手动保存 → 再检查。段前段后应为 0 磅。未经验证不得把 poc.md 标成已验证。

## 完成结论

- 套用已按 Auto → LineUnit → SpaceBefore/After 顺序写 0；检测对正 `beforeLines`/`afterLines` 不再误判 0 磅。
- Host Gate（2026-09-01 主 Agent）：eslint 0 / tsc 0 / Vitest **63 文件 826 项** / WXT build + verify-build 通过。
- 残余风险：WebOffice 字典未列 LineUnit/Auto，真实 OA 可能只吃到 SpaceBefore/After；须用户重载后套用并手动保存再检查，才能标 poc 已验证。
