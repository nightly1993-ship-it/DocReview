# 套用：段前段后 0 磅走命令通道

## 目标

按对齐/行距的历史突破，把段前段后 **磅值 0** 写成桥命令，而不是只给 stub 赋属性。禁止 `CloseUp`/`OpenUp`。

## 背景（过去怎么做成的）

该 OA 的 WPSOpenApi 是命令式桥（P2）：`Font`/`ParagraphFormat`/`SetAlignment`/`SetFixedLineSpacing` 在 live stub 上是 **function**。属性赋值经常不落盘；无参调用会报 `The 'X' is marked as required in 'Y()'` 自报签名，再按位置参数写入。

已验证同类通道：

- 对齐：`SetAlignment(4)`，成功后不再写 `Alignment` 属性
- 行距：`SetFixedLineSpacing(28, 0)`，Unit 0 = 磅
- 缩进/字体：字典里的属性赋值

段前段后目前只 `assign(SpaceBefore/SpaceAfter, 0)`。若 live stub 上这两项其实是 function，赋值不会进命令队列，保存后 docx 仍非 0。用户明确不要 `CloseUp()`，只要磅值 0。

## 范围

- `writeStyle` 段距写入
- fake-wps-api 可选 setter
- 套用测试
- M8 Contract 段距通道一句

## 非目标

- 不调用 `CloseUp` / `OpenUp` / `OpenOrCloseUp` / `Reset`
- 不改对齐、行距、缩进、页边、空格、表格跳过
- 不改探测扩展（本卡不跑 OA 探针写测试）
- 不增加权限/host/依赖；不改 `LAYOUT_APPLY_COUNT_KEYS`

## 允许修改

- `src/wps/one-shot-layout-apply.ts`
- `src/testing/fake-wps-api.ts`
- `tests/layout/one-shot-layout-apply.test.ts`
- `docs/contracts/M8-format-apply.md`
- `docs/tasks/current.md`

## 安全不变量

1. 用户点击才套用；表格段不写。
2. 方法不存在或抛错则跳过该变体，不失败关闭整次套用。
3. 禁止 `allFrames`、禁止 CloseUp 系、禁止保存/提交。
4. `uncertain` 写锁仍不可绕过。

## 实现约束

对每个 paragraphFormat 层，段前、段后分别：

1. 若 `SetSpaceBefore` / `SetSpaceAfter` 为 function：用现有 `callFirstSuccessful`，变体顺序：
   - `[0]`
   - `[0, 0]`（第二元 Unit=0 表示磅，对标 SetFixedLineSpacing）
   - `[{ Value: 0, Unit: 0 }]`
   成功一种即停，**不要再 assign 同名字**。
2. 否则若 `SpaceBefore` / `SpaceAfter` 本身为 function：对**该名字**用同一组变体调用。
3. 否则 `assign(..., 0)`（保持现有属性路径）。
4. 保留现有 Auto/LineUnit 的 assign(0)，不要改成 CloseUp。
5. 注入函数内不得引用模块作用域；只复用已有 `callFixed` / `callFirstSuccessful` / `assign`。

## 验收标准

- 存在 `SetSpaceBefore` 时：被以 `[0]` 调用；`SpaceBefore` 属性不被赋 0（对标 SetAlignment 成功后不写 Alignment）。
- `SpaceBefore` 为 function、无 Set* 时：调用 `SpaceBefore(0)`。
- 二者都不是 function 时：仍 `SpaceBefore/SpaceAfter = 0`。
- 任何路径都不得出现 CloseUp/OpenUp 调用。
- 现有对齐/行距测试不回退。

## 必须运行的测试

Worker：`pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts`

主 Agent：lint、typecheck、该文件测试，必要时全量。

## 真实 OA

用户重载后套用 → 手动保存 → 再检查。未验证不改 poc.md。

## 完成结论

- 段前段后 0 磅改为命令通道：`SetSpaceBefore(0)` / 同名函数，缺方法才属性赋值；未用 CloseUp。
- Host Gate：eslint 0 / tsc 0 / Vitest **63 文件 829 项** / WXT build 通过。
- 残余：WebOffice 字典仍无 SetSpaceBefore；若真 OA stub 上没有该方法，行为与属性赋值相同，仍可能不落盘。
