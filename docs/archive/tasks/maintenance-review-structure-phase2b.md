# Task Card：第二阶段 B——Review 与测试代码分域

- **状态**：已完成
- **日期**：2026-09-03
- **整理前门禁**：`pnpm check` 通过；63 个测试文件、843 项测试
- **整理前备份**：`/Users/relaxing/DocReview-backups/DocReview-pre-phase2b-2026-09-03-0908.tar.gz`
- **备份 SHA-256**：`80fb3bb8c59aea96ae8fd404ee223bebb88ce232d37e8154b04c66e59f5f89bb`

## 目标

把过度拥挤的 `src/review/` 按职责分为核心核稿、Gateway、Provider 和认证四个子域，并让 `src/testing/` 与 `tests/review/` 对应分组；仅调整文件位置和 import，不改变任何运行行为。

## 范围

### `src/review/`

- `core/`：`chat`、本地定位、规则目录、核稿状态/UI 映射和文本事务；
- `gateway/`：Gateway contract、错误、上限、响应 Schema 和客户端；
- `provider/`：API adapter、模型目录/发现、Provider profile/store/lock、Key、思考级别和设置字段；
- `auth/`：Device Auth、OAuth、刷新和禁止重定向的网络封装；
- 根目录仅保留跨域接线 `background-handler.ts` 与消息协议 `messages.ts`。

### 测试代码

- `src/testing/review/`：Gateway/核稿 Fake；
- `src/testing/wps/`：WPS Fake；
- `tests/review/{core,gateway,provider,auth}/` 与源码分组保持一致；`background-handler.test.ts`、`messages.test.ts` 留在 `tests/review/` 根目录。

### 同步项

- 更新 `entrypoints/`、`src/`、`tests/` 中受影响的相对 import；
- 更新当前架构、导航、Contract 和项目日志中的现行路径；
- 不修改 `docs/archive/` 中的历史路径。

## 非目标

- 不重命名模块文件、导出符号、消息类型或存储键；
- 不新增 barrel/index 文件或兼容 re-export；
- 不拆分大文件，不整理函数内容，不改变代码格式以外的实现；
- 不改变产品逻辑、测试断言、Manifest、权限、host、网络目的地、依赖、日志或构建配置；
- 不修改 `src/layout/`、`src/wps/`、`src/ui/` 等其他模块结构；
- 不运行 Gateway、WPS 探针、真实网络或 OA 操作；
- 不 commit 或 push。

## 允许修改

- `src/review/**`、`src/testing/**`、`tests/review/**`；
- 仅为更新 import：`entrypoints/**`、其他受影响的 `src/**` 与 `tests/**`；
- `README.md`、`docs/architecture/overview.md`、`docs/contracts/M1-review.md`、`docs/project-log.md`、本 Task Card。

## 安全不变量

1. 所有模块内容和导出保持不变，除相对 import 与路径注释外不得出现语义修改；
2. 正式产品代码不得依赖 `src/testing/`，Fake 不得进入正式构建；
3. Provider、认证、凭据存储和敏感 POST 行为保持不变；
4. 文本写入、WPS MAIN、session/fingerprint 和 mutation slot 行为保持不变；
5. 用户已有未提交修改必须原样保留。

## 验收标准

- `src/review/`、`src/testing/` 和 `tests/review/` 符合上述职责分组；
- 不存在指向旧位置的有效 import 或当前文档路径；
- 与整理前备份相比，迁移模块除 import/路径说明外无语义差异；
- `pnpm check` 通过，仍为 63 个测试文件、843 项测试；
- Manifest、权限、host、依赖和正式构建文件集合不变；
- `git diff --check`、Markdown 本地链接和路径引用检查通过。

## 必须运行的测试

```bash
pnpm check
```

## 完成记录

- 2026-09-03 完成第二阶段 B；四个源码子域、两个 Fake 子域及镜像测试目录均按计划落位；
- 主会话对照整理前备份检查 142 个 TS/TSX 文件，其中 60 个文件迁移；统一静态/动态 import 解析目标后内容完全一致；
- 主会话复跑 `pnpm check`：eslint、tsc、63 个测试文件/843 项测试及 WXT build 全部通过；正式产物仍为 18 个文件；
- Manifest、权限、host、依赖、WXT 与构建隔离脚本未改变；旧路径、产品依赖 Fake、Markdown 本地链接及 `git diff --check` 检查通过；
- 未运行 Gateway、真实网络、WPS 探针或 OA 操作，未 commit、push。
