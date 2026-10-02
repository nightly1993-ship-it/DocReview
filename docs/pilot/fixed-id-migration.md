# 固定扩展 ID（①）

状态：**已完成迁移（2026-10-02，2.1.46）**。所有构建都带固定公钥，扩展 ID 固定为 **`eggpallcomdofimbkpkcfghieabkeold`**，与文件夹路径无关。旧的路径派生 ID `aflhnmifopoeajaobmagaioblllkgaec` 已由用户在扩展页移除。

## 现在的做法

- 构建：照常 `pnpm build`，产物仍在 `.output/chrome-mv3`；构建门禁要求 manifest 带且只带 `config/extension-key.json` 里的公钥。日常更新照旧在扩展页点“重新加载”。
- 公钥与 ID：`config/extension-key.json`（可提交）；`tests/fixed-extension-id.test.ts` 校验两者一致。
- 私钥：`.keys/docreview-extension.pem`（`.gitignore` 已忽略，不进安装包）。日常“加载已解压”不需要它；只有将来打包 `.crx` 并保持同一 ID 时才用。丢失只影响打包，泄露则可能被人做出同 ID 的冒牌扩展——不要提交、不要外传。
- 自定义 OAuth 回调地址固定为 `https://eggpallcomdofimbkpkcfghieabkeold.chromiumapp.org/`。

## 在另一台电脑或换文件夹

1. 构建（或拷贝 `.output/chrome-mv3`）到任意文件夹，在 `chrome://extensions` 打开开发者模式，“加载已解压的扩展程序”选中它。ID 仍是上面这个。
2. 每个 Chrome 资料夹的设置与 Key 各自独立，首次需在设置页配置模型、填 Key 并允许对应网站。

## 本次迁移记录

- Agent 先从旧扩展读取非敏感设置（两个模型档案、启用 DeepSeek、思考档位 max、输出预算升级标记）并在新扩展写回；Key 未读取、未搬运，由用户在设置页重新填写。
- 用户移除旧扩展、从 `.output/chrome-mv3` 加载 2.1.46；DevTools MCP 确认新 ID 与版本，OA 门户页只有一个侧栏、控制台无 DocReview 错误。
- 回退：用 `.output/backups/chrome-mv3-2.1.45-before-fixed-id-20261002`（无 key 的旧构建）放回原文件夹加载即可恢复旧 ID，但旧扩展的设置与 Key 已随移除删除，需要重新配置。
