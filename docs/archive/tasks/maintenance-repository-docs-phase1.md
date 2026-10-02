# Task Card：第一阶段低风险目录与文档整理

- **状态**：已完成
- **日期**：2026-09-01

## 目标

在不改变产品代码、构建路径或运行行为的前提下，建立统一文档入口，归档已完成任务，消除当前文档的过期冲突，并保护本地扩展签名产物。

## 范围

- 在仓库外创建并校验当前工作区备份；
- 增加根目录和 `docs/` 导航；
- 明确 PROJECT、Architecture、ADR、Contract、Evidence、Task Card 和 Project Log 的职责；
- 将已完成 Task Card 移入 `docs/archive/tasks/`；
- 修正当前架构、合同导航、证据和续接快照中的过期状态；
- 忽略根目录 `.crx/.pem`，并收紧现有 PEM 文件权限。

## 非目标

- 不移动 `src/`、`tests/`、`entrypoints/`、`gateway/` 或 `probe-extension/`；
- 不修改产品逻辑、测试逻辑、依赖、Manifest、权限、网络目的地或日志；
- 不删除历史文档、CRX 或 PEM；
- 不 commit、push、运行 OA 探针或操作 OA 保存/提交。

## 允许修改

`README.md`、`.gitignore`、`AGENTS.md`、`PROJECT.md`、`docs/**`，以及 `probe-extension.pem` 的文件权限。

## 安全不变量

- 先备份并验证，再整理；
- 保留现有 92 项工作区改动，不覆盖用户成果；
- PEM 不读取内容、不提交，权限收紧为仅当前用户可读写；
- 历史文档只移动，不改写历史结论。

## 验收标准

- 备份归档 SHA-256 校验通过；
- 当前文档不存在已知的 M7/M8 过期状态冲突；
- `docs/tasks/` 只保留导航和当前 Task Card，完成任务均在归档；
- Markdown 本地链接可解析；
- 产品、测试和构建文件内容哈希与整理前一致；
- `pnpm check` 通过。

## 必须运行的测试

```bash
pnpm check
```

## 完成记录

- 仓库外备份及 SHA-256 校验通过；
- 历史 Task Card 已归档，当前文档职责和状态已收敛；
- Markdown 本地链接检查通过；
- 产品、测试和构建文件整理前后内容集合哈希一致；
- `pnpm check` 通过：62 个测试文件、833 项测试及 WXT build/verify 全绿。
