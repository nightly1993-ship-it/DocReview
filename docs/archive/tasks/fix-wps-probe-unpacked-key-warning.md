# 修复探针加载目录密钥警告

- **状态**：已完成
- **日期**：2026-09-03

## 目标

消除 Chrome 因已解压扩展目录包含 PEM 而给出的密钥警告，同时保留探针与本地签名资产。

## 实施

- 新建 `experiments/wps-probe/unpacked/`；
- 将 Manifest、Popup 与 Capture 的五个 HTML/JS/JSON 文件原样迁入该目录；
- `.private/` 保持为 `unpacked/` 的同级目录，CRX/PEM 路径和权限不变；
- 更新两份实验目录说明，明确 Chrome 只能加载 `unpacked/`。

## 安全边界

- 未改变探针逻辑或 Manifest 权限；
- 未读取、复制、改名或修改 CRX/PEM；
- 未加载或运行探针，未操作浏览器或 OA；
- 未修改当前版式修复任务的产品代码、测试或范围。

## 验收结果

- `unpacked/` 仅含五个可加载文件，不含 PEM、CRX 或 `.private/`；
- Manifest 可解析，`default_popup`、两份 HTML script 与 Capture 运行时引用均在目录内闭合；
- 五个迁移文件的 SHA-256 与迁移前逐一一致；
- CRX/PEM 仍位于 `.private/`，权限均为 `600`；
- `git diff --check` 通过；未 commit、push。
