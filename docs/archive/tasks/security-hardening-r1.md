# 安全与稳定加固第一批（②③④⑩）

状态：已交付，待用户在测试公文验收（2026-10-02）
来源：`docs/research/chrome-official-guidance-audit-20261002.md` 及其「复核修订」；用户已批准实施并授权本轮所需本地操作。

目标：
- ② `storage.local` 仅对扩展可信上下文开放；内容脚本不再读取存储。
- ③ 后台消息与进度端口按“消息类型 → 允许上下文”白名单校验发送方。
- ④ 子 frame 登记重试收敛：顶层源不符不登记；快速窗口后退避到慢速；页面隐藏暂停、可见恢复。
- ⑩ 核稿进度（端口与 `tabs.sendMessage` 回退）都绑定原 `documentId`，原文档不存在时丢弃。

范围：`entrypoints/background.ts`、`entrypoints/wps-reader*.ts(x)`、`src/review/`（发送方策略、存储访问级别、进度通知签名）、`src/wps/announce-handshake.ts`、构建门禁、相关测试，M2 合同中 announce 重试条款。

非目标：①固定扩展 ID、⑤侧栏按需加载、⑥最低版本、⑦撤销 origin、⑧重载提示、⑨长列表、⑪图标；不改权限、依赖、供应商、写入/回滚行为。

允许修改：上述文件及对应测试、`docs/contracts/M2-wps-read.md`、`CHANGELOG.md`、`docs/tasks/current.md`、版本号。

安全不变量：不新增 permission/host/依赖；不改变 WPS 写入、确认、回滚语义；被拒绝的发送方失败关闭，不执行任何特权动作；不记录正文或凭据。

验收标准：
- 内容脚本构建产物不含 `storage.local/session/sync` 访问（构建门禁）。
- 设置类消息只接受扩展 popup/options 精确 URL；页面类消息只接受 OA 源顶层 frame 且带 `documentId`；其他一律 `payload-invalid`。
- 进度端口按 `documentId` 登记；无 `documentId` 不发送进度。
- 顶层非 OA 源时子 frame 不发 announce；重试间隔有界递增，隐藏时停止。
- `pnpm check` 全部通过；构建 2.1.43。

必须运行的测试：`pnpm check`（lint、typecheck、全量测试、build 与门禁）。

## 交付记录

- 新增 `src/review/sender-policy.ts`、`src/review/provider/storage-access.ts`、`scripts/content-storage-gate.mjs`；修改后台、两个内容脚本入口、`background-handler` 进度签名、`announce-handshake`、`thinking`、构建门禁与 ESLint（`.claude/**/*.mjs` 按 Node 脚本检查）。
- M2 合同 announce 重试条款已同步。
- 主 Agent 验证：`pnpm check` 通过（lint、typecheck、107 文件 1711 项测试、build 与门禁）；之后仅调整 `onConnect` 拒绝未知端口名，定向测试、typecheck、lint、build 再次通过。构建 2.1.43，22 文件 876.85 kB；内容脚本产物无存储访问。
- 旧构建备份：`.output/backups/chrome-mv3-2.1.42-before-hardening-r1-20261002`。
- DevTools MCP 只读核对：用户已授权后由 Agent 重载扩展，`list_extensions` 显示 DocReview 2.1.43 已启用；后台 `storage.local.setAccessLevel` 在 Chrome 154 可用且调用成功。未刷新公文页、未核稿、未写入或保存。
