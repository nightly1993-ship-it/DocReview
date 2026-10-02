# Task Card：M0 工程基线

> 历史记录：本卡保留任务当时结论，当前事实以 `PROJECT.md` 和现行 Contract 为准。

- **状态**：已完成
- **日期**：2026-08-24
- **依据**：`PROJECT.md` 2.1、`docs/architecture/overview.md`

## 目标

建立可重复安装、检查和构建的 WXT + React + TypeScript 正式扩展工程，并将现有 OA/WPS 探针与正式产物隔离。

## 范围

- 初始化 Git，默认分支为 `main`；
- 将现有根目录探针 Manifest 移入 `probe-extension/`，探针不参与正式构建；
- 建立 WXT + React + TypeScript 最小工程；
- 配置 ESLint、TypeScript、Vitest 与 WXT build；
- 建立最小权限正式 Manifest 和基础目录；
- 增加自动化门禁，防止正式 Manifest 意外加入权限或 `host_permissions`。

## 非目标

- 不实现 Domain、Schema、Session、WPS Adapter、Gateway、DeepSeek 或写事务；
- 不接入 OA/WPS 域名；
- 不新增 content script、MAIN world executor 或任何网络请求；
- 不运行、修复或改变探针的“可逆替换测试”；
- 不执行 OA 保存、提交或流程流转。

## 允许修改

- 根目录 Git、Node/pnpm、WXT、TypeScript、ESLint、Vitest 配置及锁文件；
- `entrypoints/`、`src/`、`tests/` 中的 M0 工程基线文件；
- `probe-extension/manifest.json` 与探针隔离说明（不改变探针读写逻辑）；
- 本 Task Card。

## 安全不变量

- 正式 Manifest 不含 `host_permissions`，不申请 Chrome extension permissions；
- PoC 的 `<all_urls>` 只存在于隔离的 `probe-extension/manifest.json`；
- 正式构建不打包 `probe-extension/`；
- 不引入供应商、网络目的地、WPS SDK、长期凭据或正文持久化；
- 探针写测试保持禁用运行状态：本任务不得执行。

## 依赖说明

| 依赖 | 类型与必要性 | 许可证/体积说明 | 权限、网络与维护 |
|---|---|---|---|
| WXT、`@wxt-dev/module-react` | 已批准的扩展工程基线；仅开发/构建 | MIT；模块本身较小，构建依赖仅留在开发环境 | 不增加运行时权限或网络目的地；使用当前维护版本 |
| React、React DOM | 已批准的 UI 基线；正式运行依赖 | MIT；最终包体以构建结果为准 | 不增加扩展权限或网络目的地；使用同版本 |
| TypeScript | 已批准的类型基线；仅开发 | Apache-2.0 | 不进入运行时权限面；锁定与 lint 工具兼容版本 |
| Vitest | 已批准的测试基线；仅开发 | MIT | 不进入正式扩展；使用 Node 环境测试 |
| ESLint、typescript-eslint | 满足 M0 lint 门禁；仅开发 | MIT；不进入正式扩展 | 不增加权限或网络目的地；锁定相互兼容版本 |
| React 类型声明 | React/TypeScript 编译所需；仅开发 | MIT | 仅静态类型，无运行时能力 |

## 验收标准

- 用户确认目标 OA/WPS 精确域名；任何 `host_permissions` 变更另行明确批准；
- `pnpm install --frozen-lockfile` 可重建依赖；
- `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过；
- Vitest 自动验证正式 Manifest 未声明权限与 `host_permissions`；
- Chromium 构建产物为 MV3，且不包含 `probe-extension/`；
- Git 可显示完整 M0 修改集合；
- 未加入未批准权限、供应商、网络目的地或运行时日志。

## 必须运行的测试

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

构建后还必须人工检查 `.output/chrome-mv3/manifest.json` 和正式产物文件列表。

## 目标环境确认

2026-08-24 在正式办公 OA 的 `test` 测试文档中，仅检查 iframe 地址，不读取业务正文：

- OA Origin：`http://192.168.1.2:8089`；
- WPS WebOffice Origin：`http://192.168.1.7:8089`；
- 页面还包含 `http://192.168.1.166:8080` 的聊天服务，但它与 DocReview 核稿无关，不得加入目标地址或权限。

M0 只记录目标地址，正式 Manifest 继续保持零权限。未来首次申请 `host_permissions` 时必须另行获得用户明确批准。

## 残余风险

浏览器同时打开多个正式公文标签时，自动化切换曾短暂落到非测试标签；未执行页面内点击、修改、保存或提交，发现后立即返回 `test`。以后进行真实 OA 检查时，应使用只保留测试文档或副本的独立浏览器窗口。
