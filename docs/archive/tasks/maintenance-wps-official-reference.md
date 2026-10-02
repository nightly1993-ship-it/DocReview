# Task Card：固定 WPS 官方 JSAPI 参考目录

- **状态**：已完成
- **日期**：2026-09-01

## 目标

建立独立、精简的 WPS WebOffice 官方文档链接目录，并接入项目文档导航和 Agent 读取路由。

## 范围

- 新增 `docs/references/wps-weboffice-jsapi.md`；
- 更新 `docs/README.md` 与 `AGENTS.md` 的职责和读取路由；
- 只收录 WPS 官方域名，并区分 WebOffice 在线预览编辑文档与 WPS 365 补充 JSAPI 文档。

## 非目标

- 不修改 PROJECT、ADR、Contract、Evidence、源码、测试或构建配置；
- 不把官方网页描述标记为真实 OA 已验证能力；
- 不引入依赖、权限、网络请求或自动抓取脚本。

## 允许修改

`AGENTS.md`、`docs/README.md`、`docs/references/**`、本 Task Card 及其归档副本。

## 安全不变量

- 官方文档只作为候选 API 参考；真实能力仍以 `docs/evidence/poc.md` 和保存后复核为准；
- 不读取或操作真实 OA 文档；
- 保留现有未提交工作区，不 commit 或 push。

## 验收标准

- 官方主入口及项目常用 Word 对象、方法和枚举均有固定链接；
- `AGENTS.md` 能把 WPS API 卡点路由到该目录；
- Markdown 本地链接检查通过；
- `git diff --check` 通过。

## 必须运行的测试

纯文档变更：Markdown 本地链接检查与 `git diff --check`。

## 完成记录

- 新增 WPS 官方参考目录，收录 15 个 `wps.cn` 官方链接；
- WebOffice 在线预览编辑与 WPS 365 补充 JSAPI 已明确分层；
- `AGENTS.md` 读取路由和 `docs/README.md` 导航已接入；
- 55 个 Markdown 文件的本地链接检查通过，`git diff --check` 通过。
