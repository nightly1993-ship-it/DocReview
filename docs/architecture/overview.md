# Architecture Overview

本文档只描述稳定模块边界、依赖方向和数据流，不记录版本进度或临时任务状态。当前产品能力以根目录 `PROJECT.md` 为准。

## 运行结构

```text
Popup / Options / Shadow DOM Sidebar
├── 核稿与对话 UI
├── Provider / Model 配置 UI
├── 文本 Accept
└── 版式检查与套用
          │
          ▼
MV3 Background
├── Review / Chat 协调
├── Model Registry
│   ├── Catalog / Provider Profile
│   ├── API Adapters
│   ├── Auth Drivers / Credential
│   └── exact-origin + redirect-locked fetch
├── 定向文本 one-shot MAIN
└── 定向版式 one-shot MAIN
          │
          ▼
唯一 OA/WPS 文档 frame
```

## 代码目录职责

| 路径 | 职责 |
|---|---|
| `entrypoints/` | WXT 入口和浏览器运行时接线 |
| `src/document/` | 正文规范化、指纹和文档会话 |
| `src/review/` | 跨域 Background 协调与消息协议 |
| `src/review/core/` | 核稿、对话、本地定位、规则目录和文本事务 |
| `src/review/gateway/` | Gateway DTO、上限、Schema、错误和客户端 |
| `src/review/provider/` | 模型目录、Provider Profile/Store、API Adapter 和思考级别 |
| `src/review/auth/` | Device Auth、OAuth、刷新和禁止重定向的请求封装 |
| `src/layout/` | 版式模板、比对、报告、套用锁定判断；已保存 docx 只留给核稿编号回退（2.1.60） |
| `src/wps/` | frame 注册、读取协议和定向 one-shot 执行 |
| `src/ui/` | 侧栏状态、布局和展示 |
| `src/testing/review/` | 仅供自动化使用的 Gateway/核稿 Fake |
| `src/testing/wps/` | 仅供自动化使用的 WPS Fake |
| `tests/review/{core,gateway,provider,auth}/` | 与 Review 源码分域对应的测试 |
| `experiments/local-gateway/` | M3a 本机 Gateway Spike；不属于正式扩展路径 |
| `experiments/wps-probe/` | OA/WPS 探针；不属于正式扩展路径 |

实验目录只由定向测试或人工诊断使用，正式产品不得依赖。Review 根目录不再放置单一子域的实现；跨域依赖应指向明确子域，不新增 barrel 或兼容转发。

## WPS 桌面版

`wps-desktop/` 是本机 WPS JS 加载项，与 Chrome 扩展同仓库、分开构建（检查构建 `.output/wps-desktop-check`，发布构建 `.output/wps-desktop`）。依赖规则：

- 桌面版只能引用不含扩展 API 的共享模块（如 `src/document/`、`src/review/core/`），不得引用 `src/wps/`、`entrypoints/`、WXT，也不得间接用到 `browser`/`chrome`；
- 扩展代码不得引用 `wps-desktop/`；
- 由 `eslint.config.js` 的引用限制与 `tests/wps-desktop/boundary.test.ts`（追踪完整引用链）检查。共享模块需要宿主能力时拆出纯逻辑、两边分别注入，不复制代码。

移植阶段与模块映射见 `wps-desktop/PLAN.md`。

## 稳定依赖方向

- UI/入口负责用户意图和展示，不直接授权模型位置或 WPS Range；
- Review/Chat 只调用 Registry 当前模型，不包含厂家业务分支；
- Catalog 只描述能力，API Adapter 只负责协议，Auth Driver 只负责凭据；
- Layout 不调用模型；模型层不读取 OA/WPS 会话标识；
- WPS MAIN 只接受 Background 对唯一 frame 的一次性、白名单化操作；
- Background 不持久化正文、对话、版式快照或写事务，也不在重启后重放写入；
- 产品代码不依赖 `experiments/` 或 `src/testing/` Fake。

## 模型数据流

```text
Model Catalog
→ Provider Profile
→ bound Credential
→ API Adapter / Auth headers
→ exact-origin permission check
→ redirect:error POST
→ unknown response / SSE parser
→ Review Schema 或 bounded chat text
```

Profile 与凭据分离；Device pending 只在 `storage.session`，长期 token/key 只在 `storage.local`。Provider 失败不得静默换家。

## WPS 数据流

### 文本核稿与接受

```text
WPS 正文 → 本地快照/指纹 → 模型建议
→ 用户接受 → 本地 Resolver → 写前复核
→ 单 frame one-shot MAIN → 写后复读
```

### 版式检查与套用

```text
检查：当前编辑器有效格式与 PageSetup（单 frame one-shot MAIN 只读）→ GB/T 9704 报告
套用：用户点击 → 单 frame one-shot MAIN（结构识别与写入在注入函数内）→ 自动只读复核
```

2.1.60 起格式检查与套用复核只依据当前编辑器，不再读取已保存 docx。文本与版式 transaction 相互独立；保存由用户决定。
