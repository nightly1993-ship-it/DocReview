# 自动编号只读探测

目标：在真实 OA 探测 Paragraph.Range.ListFormat.ListString 能否读到「（一）」等段首自动编号。
范围：独立 one-shot 只读；侧栏显示扫描段数、有编号段数和最多 8 个短样例；不送模型、不写入。
非目标：不把编号并入核稿正文、不改写入、不覆盖 current.md。读不到则停。
允许修改：one-shot、Background 消息、Content Script、Sidebar、相关测试、本卡。
安全不变量：只读；样例≤16字且无 CR/LF；不持久化正文；单 frame MAIN。
验收标准：合成宿主能返回样例/api-unsupported；用户重载后看侧栏是否出现「（一）」。
必须运行的测试：one-shot 与消息解析定向测试；pnpm build。
状态：本地完成，真实 OA 待用户看侧栏探测结果。
本地证据：one-shot/messages/handler 104/104；tsc/eslint 通过；已写出 `.output/chrome-mv3`。
