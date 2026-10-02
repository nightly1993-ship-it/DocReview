# Task Card：第二阶段 A——隔离非产品实验目录

- **状态**：已完成
- **日期**：2026-09-03
- **迁移前门禁**：`pnpm check` 通过；63 个测试文件、843 项测试

## 目标

把本机 Gateway Spike 与 OA/WPS 探针统一归入 `experiments/`，清除根目录的非产品代码噪音，同时保持正式扩展行为、测试覆盖和安全边界不变。

## 范围

- `gateway/` → `experiments/local-gateway/`；
- `probe-extension/` → `experiments/wps-probe/`；
- 根目录 `probe-extension.crx/.pem` → `experiments/wps-probe/.private/`，继续忽略并保持权限 `600`；
- 新增 `experiments/README.md`，明确两个实验项目的用途、运行边界和禁止事项；
- 同步测试 import、ESLint、构建隔离门禁、当前文档和实验代码内部路径说明；
- 允许只更新 `src/review/gateway-limits.ts` 中指向 Gateway 镜像常量的一处路径注释，不改代码逻辑。

## 非目标

- 不移动或重构 `src/`、`entrypoints/`、`tests/` 的目录结构；
- 不拆分 `src/review/`，不迁移 `src/testing/`；
- 不改变正式扩展逻辑、测试逻辑、Manifest、权限、网络目的地、依赖或日志；
- 不修改历史归档文件中的旧路径表述；
- 不运行探针、OA 保存/提交或真实网络调用；
- 不 commit 或 push。

## 允许修改

- `gateway/**`、`probe-extension/**` 及迁移后的 `experiments/**`；
- `.gitignore`、`eslint.config.js`、`scripts/verify-build.mjs`；
- `tests/gateway/**` 的 import 路径；
- `src/review/gateway-limits.ts` 的路径注释；
- `README.md`、`docs/architecture/overview.md`、`docs/contracts/M2-wps-read.md`、`docs/contracts/M3a-gateway.md`、`docs/evidence/poc.md`、`docs/project-log.md`、本 Task Card。

## 安全不变量

1. 正式构建不得包含 `experiments/` 下任何文件；
2. 探针权限和历史写测试不得进入正式扩展，也不得在本任务运行；
3. PEM 不读取内容、不提交，迁移后权限保持 `600`；
4. Gateway 仍为本机隔离 Spike，不成为产品安装前提或运行依赖；
5. 用户在备份后新增的产品代码原样保留。

## 验收标准

- 根目录不再存在 `gateway/`、`probe-extension/`、`probe-extension.crx/.pem`；
- `experiments/local-gateway/` 与 `experiments/wps-probe/` 内容完整；
- 当前非归档文档和代码注释不再引用旧路径；
- 产品代码内容除获准注释外与迁移前一致；
- `pnpm check` 通过，仍为 63 个测试文件、843 项测试；
- Manifest、权限、host、依赖和正式构建内容不变。

## 必须运行的测试

```bash
pnpm check
```

另运行 Markdown 本地链接检查、`git diff --check`、路径引用扫描和迁移前后文件内容哈希核对。

## 完成记录

- 2026-09-03 完成第二阶段 A；未开始第二阶段 B；
- 迁移前备份：`/Users/relaxing/DocReview-backups/DocReview-pre-phase2-2026-09-03-0850.tar.gz`；SHA-256 为 `b9af14a1c9f0940a7471ed726e1657b9f2a1f2c04de67adfe3d628083026757b`，校验通过；
- 主会话复跑 `pnpm check`：eslint、tsc、63 个测试文件/843 项测试及 WXT build 全部通过；正式产物 18 个文件且不含实验目录；
- `git diff --check`、Markdown 本地链接和当前路径引用检查通过；CRX/PEM 内容哈希不变、权限均为 `600` 且仍被 Git 忽略；
- Manifest、权限、host、依赖和产品逻辑未因本阶段改变；未运行探针、真实网络或 OA 操作，未 commit、push。
