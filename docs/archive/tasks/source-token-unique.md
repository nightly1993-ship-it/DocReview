# 短编号套在长编号内时唯一定位

目标：ZW-ZN-BF- 套在 SZW-ZN-BF- 内时按完整标识符只算一处，可跳转/接受；两处完整相同仍需手动。
范围：定位计数、核稿卡片、接受 resolve、只读跳转；单处命中后扩展上下文至 substring 唯一，供 MAIN 复核。
非目标：不让用户点选第 N 处、不一次改所有相同处、不覆盖 current.md。
允许修改：src/review/core/source-locate.ts（新）、local-resolver、paragraph-review、source-diagnostic、write-transaction、wps-reader accept 建议文本、相关测试、M4、本卡。
安全不变量：多处完整相同不猜测；MAIN 仍要求写入上下文 substring 唯一并 Range 复核；不持久化正文。
验收标准：封面 SZW + 表 ZW 可唯一定位表内；banana/ana、两处相同中文仍 ambiguous；已有唯一匹配不变。
必须运行的测试：source-locate、local-resolver、source-diagnostic、paragraph-review、write-transaction、reveal-accept；pnpm test:scenarios；pnpm build。
状态：本地完成，真实 OA 待用户重载后对封面/表格编号复核。
本地证据：定向 79/79，场景 192/192；eslint 通过；已写出 `.output/chrome-mv3`。
