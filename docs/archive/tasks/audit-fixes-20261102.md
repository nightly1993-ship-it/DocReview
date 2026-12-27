# 全面审计问题统一修复（2026-11-02）

状态：已完成（2.1.65 候选，待用户重载验收）。
目标：统一修复 `docs/reviews/project-audit-20261102.md` 的 A-01–A-13、A-16–A-18 与第 5 节文档漂移，统一测试。
范围：诊断准确性与侧栏用语；权限清理、授权记录、表格判定与存储限制的失败开放分支；消息/MAIN 产物/锁定分支测试与构建闸门；模型完成判定与 POST 加固；死代码、MAIN 缓存、第三方许可、文档与版本同步。
非目标：A-14（版本库处置由用户决定）；A-15 超长函数重构（不为重构单独冒险）；改变写入、恢复、回滚、自动重试或保存行为；新增权限、供应商或依赖；同步桌面版（只核对边界与映射）。
允许修改：相关 `src/`、`entrypoints/`、`scripts/`、测试、Contract/ADR/PROJECT/架构文档、版本与候选记录。
安全不变量：写入路径只会更严不会更松；派发后不明一律锁定；不持久化正文/模型输出；Key 只在可信上下文；侧栏只用普通用户语言，数值与阶段只进诊断；诊断不含 URL、Key、各类 id 与 fingerprint。
验收标准：审计各条有对应修复或明确说明；新增测试覆盖每条修复；lint、typecheck、全部测试、场景测试、构建与桌面版构建通过。
必须运行的测试：lint、typecheck、test、test:scenarios、build、desktop:build。

结果：
- A-01 表格适配阶段记表格序号，诊断 `applyFailure` 增加 `table`；A-07 `CONVERT_REASONS` 补 `target-ambiguous`、删无产生方的 `not-found`，对话缺正文记 `invalid-response`，写入新增 `write.cause`；A-02 侧栏定位/一键接受停止/格式检查改为普通说明；A-18 型号字段丢弃网址与类 Key 值。
- A-03 档案存储非列表或缺失即跳过权限清理；A-17 授权记录串行写入；A-04 已核对构建原生不明时公开“否”不作非表格证据；A-06 `createStorageRestriction`：限制未生效拒绝写入、下次重试（后台与设置页）。
- A-05 消息来源映射精确键与后台解析类型全覆盖、常驻 MAIN 无写命令闸门（构建与测试）、注入目标形态、页面套用 7 个分支、10000 段上限、跨段上限可写侧、`apply-failed` 断言带停止点、近期回归文件进 `test:scenarios`；A-11 边界闸门补全写法、`@wxt-dev`、动态导入与根别名，`desktop:build` 前运行；A-08 后台校验套用结果与页边读数后转发。
- A-09 流式补全只认 `stop`、Codex 夹具不认裸 `[DONE]`、对话截断报 `length-cap`；A-16 POST `credentials: 'omit'`。
- A-10 删 `one-shot-list-labels-read`/`one-shot-document-bytes-read` 与编号标签通道，清理注释与重复码，修 `sync-map`；A-12 实时复查不再在页面全局缓存结果；A-13 随包附 React 许可（扩展与桌面版侧栏），构建检查许可文件。
- 文档：PROJECT 版本/缓存/风险表/证据范围，架构概览，ADR-003/004，M4 账本，M6 目录缓存，M8 历史段落与 2.1.65 节，project-log，PLAN/SYNC，研究文档死链。
- 未做：A-14（版本库处置由用户决定）、A-15（超长函数不单独重构）；桌面版未同步（`desktop:sync-report` 列出待移植项，平时不需要同步）。
验证：lint、typecheck、139 文件 2137 项测试、`test:scenarios` 20 文件 566 项、构建 27 文件 976.49 kB 门禁通过（manifest 2.1.65，权限不变）、`desktop:build`（含边界闸门）通过。真实 OA 未做写入。
回退：`.output/backups/chrome-mv3-2.1.64-before-audit-fixes-20261102`。
