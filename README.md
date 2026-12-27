# DocReview

面向泛微 OA 内嵌 WPS WebOffice 的浏览器扩展，提供 AI 核稿、多模型接入和公文版式检查/套用。当前产品范围、安全边界和里程碑以 [`PROJECT.md`](PROJECT.md) 为准。

## 当前试用

当前候选版本以 [`PROJECT.md`](PROJECT.md) 的“扩展候选版本”和 [`CHANGELOG.md`](CHANGELOG.md) 首条为准，真实场景验收尚未完成；待验收项见 [`docs/pilot/acceptance.md`](docs/pilot/acceptance.md) 与最近归档的任务卡（`docs/archive/tasks/`，活动任务时见 `docs/tasks/current.md`）。

- [迭代与验收入口](docs/pilot/README.md)
- [安装、更新和回退](docs/pilot/installation.md)
- [版本变化](CHANGELOG.md)
- `pnpm test:scenarios`：固定合成案例与关键入口/写入/版式回归，无模型或 OA 调用。

## 开发命令

环境要求：Node.js ≥ 22.13、pnpm 11.23。

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm check
```

- `pnpm dev`：启动 WXT 开发环境；
- `pnpm check`：依次执行 lint、typecheck、test、build 和 desktop:build；
- 正式构建输出位于 `.output/chrome-mv3/`。

## 目录

| 路径 | 职责 |
|---|---|
| `entrypoints/` | WXT Background、Popup、设置页（Options）和 Content Script 入口 |
| `src/document/` | 文档快照、规范化、指纹和会话 |
| `src/review/` | 核稿分域：`core/`、`gateway/`、`provider/`、`auth/`；根目录只留跨域接线与消息协议 |
| `src/layout/` | GB/T 9704 版式分类、解析、比对和报告 |
| `src/wps/` | WPS 读取、定向 one-shot 执行和 frame 协调 |
| `src/ui/` | 侧栏状态与展示组件 |
| `src/testing/` | 按 `review/` 和 `wps/` 隔离的自动化 Fake |
| `tests/` | 与产品分域对应的自动化测试和夹具 |
| `experiments/` | 不进入正式构建的本机 Gateway Spike 与 OA/WPS 探针 |
| `wps-desktop/` | WPS 桌面版 JS 加载项源码、脚本与同步基线（详见 [`wps-desktop/README.md`](wps-desktop/README.md)） |
| `docs/` | 架构、决策、合同、证据、任务和历史文档 |

实验项目的运行边界见 [`experiments/README.md`](experiments/README.md)。

## 文档入口

- [`PROJECT.md`](PROJECT.md)：当前产品事实和安全边界；
- [`AGENTS.md`](AGENTS.md)：Agent 读取路由和工作规则；
- [`docs/README.md`](docs/README.md)：文档分类与导航；
- [`docs/tasks/README.md`](docs/tasks/README.md)：当前 Task Card 与历史任务入口。

不得把探针当作正式扩展运行，也不得执行其中尚未修正的可逆写测试。
