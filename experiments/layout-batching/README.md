# layout-batching（正式接入后：基准与说明）

同样式连续正文段组写已按 2026-09-06 用户决定**正式接入**生产引擎
（`src/wps/one-shot-layout-apply.ts`）。本目录保留计划器原型、离线对照演示，
以及加载生产引擎的可复跑基准；**产品运行路径不 import 本目录**。

- 引擎不 import 本目录；本目录不 import 产品代码（基准按路径读取引擎文件后
  用 `typescript.transpileModule` 独立编译加载，无新依赖）；
- 不读取真实 OA、不调用任何真实 WPS API、不读写 DOCX；输入全部为合成公文文本，
  不保留任何 OA 正文；
- 无新增依赖、不参与打包（`experiments/` 不在构建入口内）。

## 运行

```bash
# 正式引擎基准（合成宿主；支持 --paragraphs N 与 --baseline 旧引擎路径）
node experiments/layout-batching/benchmark-engine.mjs
node experiments/layout-batching/benchmark-engine.mjs --paragraphs 300 --baseline /path/to/旧版/one-shot-layout-apply.ts

# 离线对照演示（Node ≥ 22 原生运行 TS，无需构建）
node experiments/layout-batching/demo.ts

# 行为测试（保护边界、拒绝合并、对照一致性；正式引擎组写行为测试见
# tests/layout/one-shot-layout-batching.test.ts）
pnpm exec vitest run tests/layout/style-run-plan.test.ts
```

基准在同一合成宿主上运行「逐段基线（无 tableScanComplete 证据）」与
「正式组写（scanComplete=true）」两条路径，硬校验两条路径最终文字、全部格式
字段与段落计数逐字段一致，并输出 writeStyle 次数（stylePasses）与同步次数
（settleCalls）。合成 300 段当前快照：逐段 300 次 writeStyle / 100 次同步；
组写 20 次 writeStyle / 20 次同步。计时均为模拟值，不代表真实 OA 性能。

## 正式接入状态（2026-09-06）

- 引擎在单遍遍历中流式收集相邻同目标正文段：有界 pendingBodyRun（最多 16 段、
  原文总计 8192 个 UTF-16 单位），满组或保护边界即排空，不缓存全文；
- 排空时先排空旧命令，屏障后从当前 `Paragraphs.Item` 重新定位并严格核对每个
  成员 Start/End/Text，再建立组合 Range 核对范围与拼接原文；任一步不满足即
  对复核通过的成员逐段兼容回退，绝不向旧 offset/变化原文写；
- 组写复用白名单 `writeStyle`（全部字段来自 `styleFor('body')`，双层顺序不变）；
  能力预检（Font/ParagraphFormat）在任何写之前进行，缺失即退回逐段；已开始
  组写后必要字段/命令失败不逐段重放，按既有 `apply-failed` 失败关闭（页面锁定）；
- 表格证据：可选 `tableScanComplete` 只在已保存 docx 成功完整解析且前缀未截断时
  为 true；明确的桥内表格正信号始终禁止合并；无证据时只有实际读到可靠非表格
  信息才合并。已知限制：已保存 docx 看不到未保存的新表格，该限制未消除；
- 主送插空段/独立同步、标题日期兜底、隐藏空格删除的写前屏障等既有语义不变；
  纯格式段每 3 段同步的旧行为在不可合并路径上保持；
- 计数保持段落口径：applied/total 与字段计数按成员数，`performance.stylePasses`
  反映 `writeStyle` 实际次数（一组一次）。

**真实 OA 待验证**：多段组合 Range 在真实 OA 上的落盘行为、组写顺序与性能
收益尚未在真机验证；接入决定由用户明确授权（“直接优化到最终版本”），不声称
已真机验收。

## 文件

- `benchmark-engine.mjs`：正式引擎可复跑基准（合成宿主；`--baseline` 支持旧引擎对照，硬校验最终状态一致）；
- `src/style-run-plan.ts`：计划器（`planStyleRuns`）、统一字段列表与字段计数（`ALL_TARGET_FIELDS`/`targetFieldCount`）、守卫（`isValidSnapshot`/`guardPassed`）、两种模拟（`simulatePerParagraph` / `simulateGrouped`）与一致性断言（`assertSameFinalFormat`）；
- `demo.ts`：可复跑的离线对照脚本（合成数据）；
- 行为测试：`tests/layout/style-run-plan.test.ts`（离线计划器）、`tests/layout/one-shot-layout-batching.test.ts`（正式引擎组写：定向合成宿主）。
