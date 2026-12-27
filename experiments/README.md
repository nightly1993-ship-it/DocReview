# Experiments

本目录只保存与正式扩展隔离的实验项目，不是产品安装前提或运行依赖。

| 路径 | 用途 |
|---|---|
| `live-fixtures/` | 真机实测样本工具：生成虚构公文样本，经 DocReview 后台注入用户授权清空重建的测试公文；用法见其 README |
| `local-gateway/` | M3a 本机 Gateway Spike；默认 mock，live 会发起真实网络请求 |
| `wps-desktop-addin/` | 本机 WPS 桌面版 JS 加载项 PoC（侧栏、读写、DeepSeek 跨域）；只在合成文档上运行 |
| `wps-probe/unpacked/` | Chrome 唯一可选的探针加载目录；含宽泛权限和历史写测试 |
| `wps-probe/.private/` | 与 `unpacked/` 同级的本地打包/签名资产；不得加载、读取、提交或分发 |

边界：

- 正式代码不得导入本目录，正式构建不得包含其任何文件；
- 普通开发、整理或门禁任务不启动 Gateway，不运行 WPS 探针；
- Chrome 只加载 `wps-probe/unpacked/`；`wps-probe/` 父目录和同级 `.private/` 都不得作为扩展加载目录；
- `wps-probe/.private/` 已被 Git 忽略；PEM 不读取、不提交、不分发；
- 修正并重新批准前，不得在真实 OA 运行探针的“可逆替换测试”，不得执行 OA 保存、提交或流转。
