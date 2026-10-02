# 格式套用效率优化（第一轮）

目标：保持逐段识别、逐段目标格式和文字守卫，减少无用读取及纯格式写入等待；提供有界内存耗时汇总以供真实 OA 比较。

范围：无用 Selection 读取清理；备用 Range 延迟构造；纯格式段落固定每 3 段同步；文字变动、异常、跳过边界及结束强制同步；性能汇总和测试。

非目标：不合并多段 Range、不并发写入、不自动调速/重试/重放、不削减 live/snapshot 兼容通道、不改识别规则/样式/表格策略、不自动保存或访问真实 OA。

允许修改：
- src/wps/one-shot-layout-apply.ts
- src/review/messages.ts、src/review/background-handler.ts
- entrypoints/wps-reader.content.tsx（仅套用耗时展示）
- tests/layout/one-shot-layout-apply.test.ts、tests/layout/apply-lock.test.ts
- tests/review/messages.test.ts、tests/review/background-handler.test.ts
- tests/ui/sidebar-review-render.test.ts、src/testing/wps/fake-wps-api.ts（必要时）
- docs/contracts/M8-format-apply.md
- docs/tasks/current.md（由主 Agent 维护）

安全不变量：唯一 frame one-shot、可信点击及共享写锁不变；不新增权限、依赖、网络目的地、storage 或日志。仅数字耗时和计数经严格白名单协议返回，旧响应兼容。对齐最后写、空间删除守卫和修改后重新定位不变。已有每次 barrier 的 150ms 及 2s 上限不变，缩减调用次数。等待超时/失败不新增重试或扩大后续批量。批次中不得在未同步前进行 Text 写；任何 Text 写（包括隐藏空格）前先排空格式批次，之后保留原同步与重新定位。

验收标准：
- 普通段落保持顺序处理，每 3 段同步，最后不足批也同步；异常/结构或跳过边界不携带未同步批次。
- 原有逐段分类、字体字号、行距、缩进、对齐、段距、页边、空格和表格保护测试不退化。
- 延迟备用 Range 在文字改变后不得重用旧 offset 或旧代理；缺覆盖时仍可回退。
- 耗时统计仅本次内存数字，字段有界、拒绝额外键/非有限值/负数；不改变 applied/counter 语义。
- 主 Agent 查看本轮实际差异，独立运行完整门禁。

必须运行的测试：
- 定向：pnpm exec vitest run tests/layout/one-shot-layout-apply.test.ts tests/layout/apply-lock.test.ts tests/review/messages.test.ts tests/review/background-handler.test.ts
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm build

实施顺序：主 Agent 规划和基线 → 单一 worker（zai-coding-cn/glm-5.3-flash，max）编码 → 主 Agent 审查及 Host Gate → 有阻塞发现才串行修复。

真实环境验收：用户在短文、长文、含表格、段首空格/主送插段的独立副本操作并手动保存；对比逐段保存结果和真实耗时。未验收前不声称提速倍数或单通道可靠；本轮保留双通道。每 5 段方案留待每 3 段真机结果之后评估。

状态：2026-09-05 实现与主 Agent Host Gate 完成，等待用户在真实 OA 测试副本中验收。活动卡保留到真实环境验收结束。

编排更新（用户明确批准）：Worker 改用智谱国内 Coding Plan `zai-coding-cn/glm-5.3-flash`，思考强度 max；原火山 run `85ad11d6-7c20-491a-9bed-8caa39112682` 已停止且未产生代码改动。已按 Pi 官方模型页补齐本地缺失的模型条目，沿用既有智谱凭据。

## 实施与主 Agent 验收记录（2026-09-05）

- 初始火山 Worker `85ad11d6-7c20-491a-9bed-8caa39112682` 停止，无代码改动。
- 用户批准改用智谱国内 Coding Plan 后，实施 Worker `58350a0e-30d6-4266-98de-6383fd22d3cf` 已退出并交付。
- 主 Agent 独立审查确认两个回归：写前屏障置于文字守卫之后会覆盖等待期间的用户编辑；延迟 Range 仅缓存方法存在的 live owner 会丢失 resolved 后备通道。另确认主送插段后的读回/备用目标需要整体切换。
- 串行修复 Worker `dfed45a1-b23b-449f-bfd8-4490eb855811` 已退出；主 Agent 复核修复差异，并独立复现确认等待期间的用户编辑保留、Text 写入 0 次，resolved 后备 Range 调用 1 次且标题字体成功设置。

最终变更文件：
- `src/wps/one-shot-layout-apply.ts`：每 3 段同步；文字变动前/跳过/异常/结束屏障；屏障后严格复读；延迟备用 Range 与成功 owner 缓存；主送插段后切换全部回退来源；移除已关闭 Selection 的解析；有界内存性能数据。
- `src/review/messages.ts`、`src/review/background-handler.ts`：可选 performance 严格解析和转发，旧响应兼容。
- `entrypoints/wps-reader.content.tsx`：展示套用引擎用时。
- `tests/layout/one-shot-layout-apply.test.ts`、`tests/review/messages.test.ts`、`tests/review/background-handler.test.ts`、`tests/ui/sidebar-review-render.test.ts`：批次、守卫、后备通道、重定位、诊断协议及展示测试。
- `docs/contracts/M8-format-apply.md`：同步本轮写入边界与性能协议。
- `.pi/settings.json`、`AGENTS.md`：按用户明确指令改用 `zai-coding-cn/glm-5.3-flash` / `max`。本机 `~/.pi/agent/models.json` 按 Pi 官方条目补齐模型，沿用既有凭据；未变更插件产品的模型、权限或网络目的地。

主 Agent 独立门禁：
- 变更前定向基线：4 文件 138 项通过。
- 完整测试：64 文件 893 项通过。
- `pnpm typecheck`、`pnpm lint`、`pnpm build`（含 MV3 verify-build）全部通过。
- 查看相对本轮开始前副本的实际差异；修改文件时间清单仅涉及上述范围；Git diff 空白检查通过。无新增产品依赖、权限、host、网络目的地、storage 或日志。
- 构建产物：`.output/chrome-mv3`。

性能对比（主 Agent 独立运行，同样的 30 段内存 Fake）：
- 优化前 4548ms、30 次屏障、30 次备用 Range 构造、1 次 Selection 读取。
- 优化后 1518ms、10 次屏障、0 次备用 Range 构造、0 次 Selection 读取。
- 逐段文字、全部模拟格式值、结果计数完全一致。
- 此 Fake 不模拟真实桥执行延迟或丢写，不能外推真实 OA 倍数。

残余风险及真实验收：
- 每 3 段同步的真实性能和是否丢写尚未在 OA 验证；保持 live/snapshot 双通道，未实施每 5 段或多段 Range 合并。
- UI 总用时来自 one-shot 套用引擎，不包含前置已保存 docx 下载/解析和消息分发；详细桶只计部分桥读写与等待，不能相加当成端到端耗时。
- 用户重新加载扩展并刷新 OA 页面，在独立测试副本套用、手动保存后重新检查；覆盖短文、长文、表格、段首空格、主送插空段，逐段核对字体字号、行距、缩进、对齐、段距和文字/表格未误改。代理未执行 OA 保存、提交或流转。

用户验收反馈：速度已变快，但主送首行仍缩进两字；本轮不可标为格式完整验收通过，修复续入新的活动卡。
