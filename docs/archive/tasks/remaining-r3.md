# 剩余优化项（⑦⑨⑤①）

状态：已交付 2.1.45；① 已准备，切换待用户安排（2026-10-02）
来源：`docs/research/chrome-official-guidance-audit-20261002.md` 复核修订；用户要求“开始剩余所有待优化项”并授权本地操作。

非目标：不新增权限/依赖/供应商；不改核稿、写入、确认、回滚、版式行为；不导出或搬运任何 Key。

## ⑦ 回收不再使用的可选 origin

- `src/review/provider/origin-pruning.ts`：所需 origin = 全部已存档案的 API、OAuth authorize/token、Device Code、模型目录 URL 的并集；只撤销 exact 单 origin（不碰固定 hosts 与 `https://*/*` 等通配授权）。档案存储读不全（原始条数 ≠ 解析条数）、存在 Device Code pending 或 OAuth 授权进行中时整轮跳过；`permissions.onAdded` 记录的 10 分钟内新授权受保护（覆盖“先授权后保存”与保存失败）。
- 后台在档案变更后 2 秒去抖执行，扩展更新时补跑一次；Popup 申请权限改用同一 URL 集合（与原集合同源，申请范围不变）。
- 测试：纯函数与去抖接线（含 pending/新授权保护）。未在 Popup 增加权限状态展示（原本无此界面）。

## ⑨ 长列表延迟渲染

- `src/ui/sidebar.css`：`.docreview-issue-list > .docreview-issue:nth-child(n + 3):not(.docreview-issue-collapsed)` 使用 `content-visibility: auto` + `contain-intrinsic-size: auto none auto 480px`；前两张卡片保持即时渲染。
- 实测（云端 Chromium 140 合成页，100 张卡，420px 宽，4x CPU）：首次展开 1098→128 ms，布局 954→42 ms；上方卡片接受/忽略 73→37 ms；滚动每步约 17 ms 不变；往返滚动无跳动，`scrollIntoView` 到第 90 张精确可见。测量脚本：`.output/claude-setup/sidebar-bench/`。

## ⑤ 侧栏按需加载（测量后不实施）

- DevTools MCP 在真实 Chrome 154 新开 OA 门户标签录制：DocReview 主线程 26 ms（1x）、92 ms（4x CPU）；同页其他扩展 164–1156 ms。
- 结论：轻量入口 + 后台按需注入需改动入口、注入路径、合同与门禁，收益每页不足 0.1 秒，暂不实施；若后续低配电脑反馈明显卡顿再议。

## ① 固定扩展 ID（已准备，未切换）

- 新密钥对：公钥与 ID（`eggpallcomdofimbkpkcfghieabkeold`）在 `config/extension-key.json`，私钥在 `.keys/docreview-extension.pem`（`.gitignore` 忽略）。`pnpm build:fixed-id` 输出到 `.output/chrome-mv3-fixed-id/`；门禁要求固定 ID 构建只带该公钥、普通构建不带 key；测试校验 ID 与公钥一致。
- 迁移与回退：`docs/pilot/fixed-id-migration.md`。切换会让新扩展从空设置开始，需用户重新填 Key/登录，故未代为执行。

## 验证

- `pnpm check` 通过：111 文件 1736 项测试、lint、typecheck、build 与门禁；`pnpm build:fixed-id` 与门禁通过。普通构建 26 文件 917.17 kB。
- 旧构建备份 `.output/backups/chrome-mv3-2.1.44-before-r3-20261002`；固定 ID 构建已放在 `.output/chrome-mv3-fixed-id`（未加载）。
- 真机：DevTools MCP 重载后 Chrome 为 2.1.45，无 manifest key；更新时补跑的回收未动固定 hosts（授权仍为 DeepSeek 与两个内网地址）；新开 OA 门户标签侧栏与 MAIN 脚本正常，控制台无 DocReview 错误；检查标签已关闭。
- 发现：已存的 GLM Coding Plan 档案当前没有 `open.bigmodel.cn` 授权（当前启用的是 DeepSeek）；切换到 GLM 时设置页会重新申请。

## 后续：① 已执行（2.1.46）

用户要求切换并替换旧扩展。改为所有构建默认带固定公钥（取消 `build:fixed-id` 与独立输出目录），门禁要求公钥一致；迁移过程与回退见 `docs/pilot/fixed-id-migration.md`。
