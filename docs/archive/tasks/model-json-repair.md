# 核稿 JSON 含未转义引号时误报格式异常

目标：模型已给出完整 issues JSON，但字符串内未转义引号/换行时，能解析为核稿结果，不再 content-not-json。
范围：parseModelJson 增加确定性、不改变语义的字符串修复；全协议复用。
非目标：不放宽 Schema、不新增依赖、不持久化模型原文、不覆盖 current.md。
允许修改：src/review/provider/api-adapters.ts、相关测试、本卡。
安全不变量：无法修复则仍失败关闭；不执行模型文本；不把 OA/fingerprint 外发。
验收标准：含 `"("` 类未转义引号与字符串内换行的合成 JSON 可解析；纯散文仍失败；合法 JSON 不变。
必须运行的测试：tests/review/provider/api-adapters.test.ts、tests/review/provider/deepseek-adapter.test.ts；pnpm build。
状态：本地完成，真实 OA 待用户重载扩展后重新核稿复核。
本地证据：api-adapters + deepseek-adapter 47/47；typecheck/定向 lint 通过；已写出 `.output/chrome-mv3`。无法修复的输出仍失败关闭。
