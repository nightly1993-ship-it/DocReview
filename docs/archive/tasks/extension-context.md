# 扩展重载后的页面上下文失效
目标：捕获核稿进度端口创建时的上下文失效，终止旧页回调并清理监听器/端口。
范围：Content Script 生命周期与入口回归，不修改 MAIN 写入协议或自动重试。
安全不变量：迟到回执不可恢复旧状态；不重放核稿/写入；不保存/提交 OA。
验收：connect 同步异常不成为未处理 Promise；失效后旧回调无请求；进度端口与监听器清理；原核稿/定位/接受流程通过。
必须运行：定向入口测试、pnpm test:scenarios、pnpm check。
状态：本地完成，真实复核交回 current.md 的 A17；截图证明上下文失效，具体操作路径待复核。

证据：先运行新增 3 个失败回归，修复并补充设置读取期间失效测试；入口 17 项通过。pnpm test:scenarios 172/172；pnpm check 73 文件 1108/1108、lint/typecheck/build 通过。
已审查与 /tmp/docreview-context-before 的入口/测试差异及 git diff --check。2.1.4 zip 的 18 文件逐字节核对，摘要见 CHANGELOG.md；没有操控真实 OA 或替用户重载扩展。
