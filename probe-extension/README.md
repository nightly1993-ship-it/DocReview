# 隔离的 OA/WPS 探针

此目录保存 M0 之前的历史探针，**不属于 DocReview 正式扩展构建**。

安全提示：

- `manifest.json` 保留 PoC 使用的 `<all_urls>`；该权限不得进入正式 Manifest；
- `popup.js` 含 MAIN world、`allFrames` 的“可逆替换测试”和空正文恢复分支；
- 按 `PROJECT.md`，修正并重新批准前不得运行该写测试；
- 代理不得使用此探针执行 OA 保存、提交或正式流程流转。

正式工程从仓库根目录使用 WXT 构建；不要将本目录复制进 `.output/`。
