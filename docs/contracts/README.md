# Contracts 导航

Contract 只定义代码级类型、状态机、消息、错误和安全协议；产品范围与权限以根目录 `PROJECT.md` 为准。

| 文件 | 当前职责 |
|---|---|
| `M1-review.md` | Review Schema、限制和错误枚举 |
| `M2-wps-read.md` | WPS 读取消息与聚合边界 |
| `M3a-gateway.md` | 隔离的本机 Gateway Spike；非产品路径 |
| `M3b-review-product.md` | 只读核稿接线（历史里程碑）：消息与 Key 存储仍在使用；Provider、模型和权限以 M6 为准 |
| `M4-text-write.md` | 单条安全文本接受事务 |
| `M6-model-registry.md` | Provider、认证、模型、网络和存储 |
| `M7-format-readonly.md` | OA 已保存 docx 版式检测 |
| `M8-format-apply.md` | M8R/M9 当前版式套用协议 |

已完成 Task Card 位于 `docs/archive/tasks/`；其历史状态不能覆盖现行 Contract。
