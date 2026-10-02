# 开源选型摘要

- **何时读取**：评估尚未批准的新依赖、替换既有技术选型或核对许可证时
- **不要读取**：按已批准的 WXT/React/TypeScript 基线搭建 M0，或普通功能实现
- **完整历史调研**：`docs/archive/GitHub开源项目调研-full.md`
- **当前权威**：产品范围看 `PROJECT.md`，架构看相关 ADR

## 已确认选型

| 领域 | 当前决定 | 原因 |
|---|---|---|
| 扩展框架 | WXT | 支持 MV3、TypeScript、React 和现代构建测试 |
| UI | React + Shadow DOM | 页面内长列表体验与样式隔离 |
| WPS | 只调用 OA 已有 `WPSOpenApi` | 不引入、初始化或打包第二套 WPS |
| 测试 | Vitest；真实 OA 人工验收 | 单元/契约测试不能替代宿主验收 |
| AI | 浏览器原生 Model Registry：Catalog → Provider Profile → API Adapter → Auth Driver（ADR-001） | 用户显式选择模型；Key/token 只存 `storage.local`；不嵌入第三方运行时 |

## 可参考但不直接采用

| 项目 | 允许用途 | 禁止/限制 |
|---|---|---|
| `writing-polisher-extension` | WXT/React 工程和交互参考 | DOM 编辑器假设不适用于 WPS Canvas；不要直接 fork 上线 |
| `wps-sdk-wrapper` | Range、定位和高亮思路参考 | 不安装、不调用 initWPS、不复制厂商 SDK |
| Chrome extension samples | MV3、scripting、Side Panel 标准写法 | OA/WPS 连接仍需自行实现 |
| `zhlint` | 以后确有确定性标点规则时评估 | V1.0 不引入 |
| `autocorrect` | `zhlint` 的成熟替代候选 | 不与 zhlint 同时维护 |
| `pycorrector` | 未来内部审校服务候选 | 不在 Chrome 扩展内直接运行 |
| Pi、CodexBar、Volcengine Ark CLI 等 | M6 认证与协议的参考实现 | 只做浏览器内有界改写，不导入其运行时；来源与许可见 `docs/third-party-notices.md` |

## 许可证与安全门禁

- 无明确许可证的仓库只允许阅读思路，不复制代码；
- 不打包第三方 WPS SDK；
- 新依赖必须说明必要性、许可证、包体积、权限、网络目的地和维护状态；
- 新依赖或技术替换会改变当前基线时，先更新 Task Card/ADR 并请求批准；
- 历史调研中的 Star、版本和更新时间只是 2026-08-24 快照，不作为当前事实。
