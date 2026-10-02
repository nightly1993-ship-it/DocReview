# 接受修订按新鲜全文唯一定位

目标：同一核稿 session 下，接受按新鲜全文唯一定位该条原文，不因整篇读数差异报文档已变化。
范围：写前 session 门禁；唯一定位与 MAIN 复核保留。
非目标：不改 Range 校准、不持久化正文、不覆盖 current.md。
允许修改：src/review/core/write-transaction.ts、entrypoints/wps-reader.content.tsx、相关测试、M4 Contract、本卡。
安全不变量：session 必须一致；该条原文找不到或多处仍拒写；写后复读不变。
验收标准：换行/其他处改动但本条仍唯一时可写入；该条原文被改掉则找不到原文。
必须运行的测试：tests/review/core/write-transaction.test.ts、tests/entrypoints/reveal-accept.test.ts；pnpm build。
状态：本地完成，真实 OA 待用户重载扩展后点「接受」复核。
本地证据：write-transaction + reveal-accept 37/37；定向 lint 通过；已写出 `.output/chrome-mv3`。
