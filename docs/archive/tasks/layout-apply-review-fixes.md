# 审查修复：版式失败关闭、主送窗口、限长与构建门禁

目标：
落实已确认的 8 条审查修订：版式结果不明锁死、空格守卫失败关闭、主送识别窗口、冒号正文不再整段跳过、删空格后重新定位、Item 抛错计 miss、网络/docx 流式限长、构建校验绑定 world 与 js。

范围：
- `entrypoints/wps-reader.content.tsx`
- `src/wps/one-shot-layout-apply.ts`
- `src/review/auth/redirect-locked-fetch.ts`
- `src/layout/docx-format-source.ts`
- `src/layout/apply-lock.ts`
- `scripts/verify-build.mjs`
- `scripts/content-script-gate.mjs`
- 对应测试
- `docs/contracts/M8-format-apply.md`
- `docs/tasks/current.md`

当前状态（2026-09-04）：实现完成；Host Gate 通过。待用户真机验收主送窗口、冒号正文、删空格后样式。

归档：2026-09-04。后续侧栏默认标签与关闭按钮见新的 `docs/tasks/current.md`。
