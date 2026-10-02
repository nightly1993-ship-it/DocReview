# 侧栏默认格式检查，去掉关闭按钮

目标：
打开插件展开后默认停在「格式检查」标签；顶栏只保留全屏和收起，去掉关闭。

范围：
- `src/ui/Sidebar.tsx`
- `src/ui/sidebar.css`
- `src/ui/sidebar-layout.ts`（注释）
- `entrypoints/wps-reader.content.tsx`
- `tests/ui/sidebar-render.test.ts`
- `tests/ui/sidebar-review-render.test.ts`
- `docs/tasks/current.md`

非目标：不改折叠/全屏行为、不改核稿或套用逻辑、不新增权限。

安全不变量：收起只切 in-memory pane，不卸载扩展、不清除写锁。

验收标准：
- 展开后 `格式检查` `aria-selected="true"`，AI 核稿面板 hidden
- 无「关闭侧栏」按钮、无 `docreview-close`
- 仍有全屏和收起

必须运行的测试：
- `pnpm exec vitest run tests/ui/sidebar-render.test.ts tests/ui/sidebar-review-render.test.ts`
- `pnpm typecheck`
- `pnpm lint`

当前状态（2026-09-05）：实现完成。展开默认「格式检查」；顶栏只留全屏/收起。Host Gate：UI 26/26，typecheck/lint 通过。

主 Agent 复核（2026-09-05）：本轮确认工作区已有所需实现，未新增代码改动；默认标签为 layout，顶栏仅全屏/还原与收起，入口无 onClose/closeSidebar，收起只更新内存面板状态。重新运行指定 UI 测试 26/26、typecheck、lint、pnpm build（含 verify-build）均通过。构建产物：`.output/chrome-mv3`。本轮未新增权限、依赖、网络目的地或日志。

残余风险：尚未在真实 OA 页面进行视觉验收；需重新加载扩展并刷新 OA 页面后确认默认标签和顶栏按钮。
