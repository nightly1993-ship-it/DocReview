# 稳定与体验第二批（⑥⑧⑪）

状态：已交付；扩展级与 OA 门户页真机核对完成，公文页功能待用户验收（2026-10-02）
来源：`docs/research/chrome-official-guidance-audit-20261002.md`「复核修订」中的第二批顺序；用户授权本轮全部本地操作且不在电脑前。

目标：
- ⑥ 声明 `minimum_chrome_version`，取值为实际所需下限并加构建门禁。
- ⑧ 扩展重载/更新/停用后，主动发现失效，移除旧侧栏，只保留静态、可关闭的“保存后刷新”提示。
- ⑪ 原创扩展图标 16/32/48/128，构建门禁校验 PNG 实际尺寸。

非目标：⑦撤销 origin、⑤按需加载、⑨长列表、①固定 ID；不改权限、依赖、核稿、写入与版式行为。

安全不变量：旧侧栏失效后不得保留任何可点击的核稿/接受/写入控件；提示不调用扩展 API、不接触公文或 WPS；不新增权限/依赖。

## 实现

- ⑥ `config/manifest.ts` 声明 `minimum_chrome_version: '111'`：静态 MAIN world 内容脚本需 Chrome 111；Vite 8 默认 JS 目标 `chrome111`（WXT 未覆盖）；`documentId` 相关 106、容器查询 105 均低于此值。`scripts/verify-build.mjs` 要求精确为 `"111"`。
- ⑧ `src/ui/reload-notice.ts`：闭合 Shadow Root 中的纯 DOM 提示（role=status，仅一个关闭按钮）。`wps-reader.content.tsx` 每 3 秒读取 `ctx.isInvalid`（WXT 只在读取时检测 `runtime.id`），页面重新可见时也检查；`disposePage` 移除侧栏后，仅当 `runtime.id` 已失效（而非同脚本新实例接管）时显示提示。
- ⑪ `public/icons/icon-{16,32,48,128}.png`（蓝底文档 + 绿色对勾，原创通用图形；16/32 为简化版）。`scripts/icon-size-gate.mjs` 校验图标集合与 PNG IHDR 尺寸。生成脚本保存在 `.output/claude-setup/generate-icons.py`（Pillow，不入产品依赖）。图标文件经交付通道写入时附带了 C2PA 内容凭据块（`caBX`，辅助块，不影响显示），每个约 5.7 kB。

## 验证

- 主 Agent：`pnpm check` 通过（lint、typecheck、108 文件 1719 项测试、build 与门禁）。构建 2.1.44，26 文件 913.78 kB；manifest 含 `minimum_chrome_version: "111"` 与 4 个图标。
- 旧构建备份：`.output/backups/chrome-mv3-2.1.43-before-hardening-r2-20261002`；新构建已写入 `.output/chrome-mv3`（与构建目录哈希一致）。
- 未完成：DevTools MCP 重载扩展时设备无响应（用户离开、Chrome 可能在等待连接授权或屏幕锁定），文件暂存也因设备登录过期被拒，因此未在真实 Chrome 中核对图标、失效提示和控制台。Chrome 里仍可能是 2.1.43，需用户重载扩展。
- 补充（用户回来点允许后）：DevTools MCP 重载扩展，`list_extensions` 为 2.1.44；后台核对 `minimum_chrome_version` 111、四个图标 HTTP 200 且解码尺寸 16/32/48/128、`storage.local.setAccessLevel` 成功。新开标签访问 OA 时连接超时（内网不可达），已关闭该标签；未触碰已打开的 test 公文页。
- 补充（OA 可达后）：电脑重启后 DocReview 未运行，用户在扩展页重新启用（ID 不变，存储中档案与凭据仍在）。新开 OA 门户标签：侧栏挂载、`data-docreview-wps-ready=1`、7 个 frame；控制台错误均为 OA 自身 socket.io CORS 与 404，无 DocReview 相关错误或 targetOrigin 不匹配。`reload_extension` 后同一标签侧栏移除、`#docreview-reload-notice` 出现（position fixed、z-index 2147483647、闭合 Shadow Root）。检查标签已关闭。
