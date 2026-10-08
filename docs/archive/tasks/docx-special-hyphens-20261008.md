# 2.1.55 本机补修：DOCX 特殊连字符对应

状态：本地实现与构建完成，真实 OA 验收待用户（2026-10-08）

目标：修复正文中的 noBreakHyphen / softHyphen 元素导致已保存格式检查的编号对应失败，并完成本机 2.1.55 构建。
范围：段落前缀按文档顺序保留 U+2011 / U+00AD，与现有编号解析一致；验证特殊字符、24 字符上限和修订过滤。
非目标：不改 MAIN 读取、写入、身份算法、600 毫秒等待、权限或依赖；不执行真实 OA 保存。
允许修改：src/layout/docx-paragraph-metrics.ts、相关解析测试、变更记录与本任务文档。
安全不变量：DOCX 仅在内存解析；保留大小上限、编号对应失败关闭与核稿修订拒绝；不新增数据去向。
验收标准：正文或编号段含两种连字符元素时仍与编号解析对应；前缀不超过 24 字符；删除/移出修订内的字符仍忽略。
必须运行的测试：先确认新增回归在修复前失败；相关 DOCX/编号测试、lint、typecheck、pnpm build 及构建门禁。

真实 OA 验收继续按 docs/tasks/current.md 第 13 项由用户在 test 公文或副本中执行，不归档或覆盖现有验收卡。

结果：只补齐已保存段落前缀的特殊连字符投影；编号解析、修订过滤、MAIN 读写与身份算法不变。
证据：6 项新增回归在修复前均因前缀缺字符、编号 unknown 失败；修复后 tests/layout/automatic-numbering.test.ts、tests/layout/docx-paragraph-metrics.test.ts、tests/layout/docx-numbering.test.ts、tests/layout/heading-consistency.test.ts、tests/review/core/numbering-context.test.ts 共 118 项通过。两种连字符覆盖正文/编号段、自闭合/成对标签、XML 实体相邻及第 24 字符边界；现有修订测试补充隐藏软连字符，仍拒绝核稿复杂修订投影。lint、typecheck 通过。
构建：pnpm_config_verify_deps_before_run=false pnpm build（使用已有依赖）通过；.output/chrome-mv3 为 2.1.55，26 文件、966.03 kB，构建门禁与固定扩展 ID 通过，权限无变化。旧 2.1.54 构建已备份到 .output/backups/chrome-mv3-2.1.54-before-2.1.55-local-20261008。
交付状态：补修纳入 2.1.55 版本，提交与分支同步状态以 Git 为准；扩展重载、侧栏版本及 OA 保存后接受建议尚待用户验收。
