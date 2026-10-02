# A19 范围不匹配被误报为不支持定位
目标：登记真实失败，修复 MAIN 定位失败经消息边界丢失原因的问题。
范围：定位只读返回值、严格解析器、错误提示与合成回归。
非目标：放宽范围匹配、增大盲搜范围、新增 WPS 方法、修改文字写入或回滚。
安全不变量：选区未通过复核继续拒绝；诊断仅含阶段/长度/差异下标，不包含正文片段；不自动重试或保存。
验收：真实 executeOneShotReveal 的差异失败可经两层 parser 保留 range-mismatch，不再变 api-unsupported；异常字段/访问器拒绝；原文未修改。
必须运行：定向测试、pnpm test:scenarios、pnpm check。
状态：诊断缺陷本地修复完成，实际 A19 范围不匹配继续由 current.md 跟进。用户刷新后仍定位失败；已确认代码存在误报，真实 Range 不匹配根因未确认，不能将诊断修复计为 A19 通过。

证据：直接 executeOneShotReveal → parseOneShotRevealOutcome → parseRevealOutcomeResponse 的合成失败，修复前返回 null，修复后保留范围失败与数值诊断。8 项新增回归；定向 79/79、场景 182/182、全量 1123/1123 与构建通过。
已审查 /tmp/docreview-reveal-diagnostic-before 中本轮差异、拒绝额外字段/访问器与原文片段移除；git diff --check 通过。2.1.6 包 18 文件逐字节校验。未取得真实编辑器 Range 数据，未测试或声称真实定位已恢复。
