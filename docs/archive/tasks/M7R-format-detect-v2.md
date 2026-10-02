# M7R：版式检测 v2（OA 已保存 docx 通道）

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

## 目标

把正文/标题的字体与段落格式检测从「未检查」变为真实比对：OA 页面读 `fileid` → 同源拉取已保存 docx → 内存逐段解析 → 接入现有段落分类与 GB/T 9704 报告。

## 范围

- 新增 OA 页面（隔离世界）侧：fileid 发现、同源 fetch、docx 解析、报告合并；
- 修改 `src/layout/`、侧栏/后台相关接线与 `docs/contracts/M7-format-readonly.md`（补数据源 v2 节）。

## 非目标

- 不做任何写入（M8R 另卡）；
- 不自动保存、不提交流转；
- 不支持 .doc（OLE2）解析——失败关闭并明示；
- 不新增权限、host、依赖；不调用模型。

## 允许修改

`src/layout/**`、`src/wps/**`（只增不删）、`entrypoints/**`（接线）、`tests/**`、`docs/contracts/M7-format-readonly.md`。

## 安全不变量

1. 仅同源 GET，仅已批准 OA host；fetch 在 OA 页面隔离世界执行，cookie 自动携带，绝不手动读取/记录 cookie；
2. docx 字节只存在于内存，不落盘、不进日志、不发给模型；提取的文本仅限段落前缀（≤24 字符）用于分类；
3. 响应 ≤2MB、10 秒超时（AbortController）、验 PK 魔数，不满足即失败关闭；
4. 报告必须标注「基于已保存正文」；检测失败时报错清晰（找不到 fileid / 非 docx / 超时），不装作成功；
5. fileid 不进模型、不进日志。

## 验收标准

- 版式检查报告在 docx 通道可用时：正文/四层标题/公文标题的字体名、字号、对齐、行距（固定 28 磅）、首行缩进逐项给出 ✅/❌；不可用时维持旧「未检查」并给出原因；
- `pnpm check` 全绿（lint/typecheck/test/build），测试数 ≥ 现 773 并新增本卡测试；
- `git status` 无越界文件；manifest 不变（现有 manifest 测试锁住）。

## 必须运行的测试

`pnpm check` 全套；新增：fileid 发现（多 iframe/缺参/跨源 src）、fetch 守卫（超时/超大/非 PK）、zip 解析（stored+deflate 两种条目）、段落指标提取（字体/半磅字号/对齐/行距/缩进/前缀分类）、报告合并与来源标注、.doc 失败关闭。
