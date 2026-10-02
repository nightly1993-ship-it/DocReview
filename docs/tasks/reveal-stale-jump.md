# 只读跳转不再因全文指纹误报文档变化

目标：用户未改正文时，「查看原文」不再因两次 raw 全文不完全一致而提示文档已变化。
范围：只读跳转在新鲜复读后按原文片段定位；session/代次守卫保留。
非目标：不放宽接受/写入 fingerprint；不改 Range 校准、不持久化正文、不覆盖 current.md 试用卡。
允许修改：entrypoints/wps-reader.content.tsx、tests/entrypoints/reveal-accept.test.ts、docs/contracts/M4-text-write.md、本卡。
安全不变量：接受仍须新鲜复读 + fingerprint/session + 唯一定位；跳转失败不锁写；不新增权限/供应商。
验收标准：全文 raw 有换行或额外文字但片段仍在时可发出跳转；片段消失则提示找不到原文，不说文档已变化；接受在全文变化时仍拒写。
必须运行的测试：tests/entrypoints/reveal-accept.test.ts；pnpm build（供用户重载扩展验收）。
状态：本地完成，真实 OA 待用户重载扩展后点「查看原文」复核。
本地证据：reveal-accept 23/23；已写出 `.output/chrome-mv3`。未放宽接受指纹。
