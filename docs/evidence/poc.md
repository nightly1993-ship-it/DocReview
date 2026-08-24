# WPS PoC 证据摘要

- **何时读取**：需要声称 WPS/OA 某能力“已验证”、设计 WPS Adapter、准备真实 OA 验收时
- **不要读取**：普通 UI、Domain、Gateway 或纯单元测试任务
- **验证日期**：2026-08-24
- **完整历史报告**：`docs/archive/项目可行性验证报告-full.md`

## 已验证事实

验证环境：泛微 OA 内嵌 WPS WebOffice、Chrome Manifest V3 探针、正文为 `test` 的单段短文档。

1. 扩展可在当次 OA 页面执行脚本并访问多层 frame；当次观察到 22 个可访问 frame。
2. 可在 WPS frame 的 MAIN world 访问现有 `window.WPSOpenApi`。
3. 以下路径返回 `test\r`：

```js
const documentProxy = await WPSOpenApi.Application.ActiveDocument;
const content = await documentProxy.Content;
const text = await content.Text;
```

4. `documentProxy.Range(0, 4).Text` 返回 `test`。
5. 有一次成功记录：`test\r → testX\r → test\r`，最终与初始正文一致。
6. 通用 `Undo()` 曾将 `testX\r` 回退为仅 `\r`，证明它可能撤销过多，不能作为系统恢复保证。
7. 当次调用未加载第二套 WPS、未修改 Canvas/SVG、未覆盖 WPS 全局对象或原型。

这些证据只证明**当前环境、单段短样本上的 API 路径**，不证明生产稳定性。

## 未验证

- 中文多段、重复文本、表格、分页符和长文档偏移；
- `Range.Select()`、滚动和视觉高亮；
- 正式 Shadow DOM 侧栏的焦点、快捷键和长期运行；
- iframe reload、活动文档切换、只读/锁定/协作状态；
- OA 保存、暂存、刷新和重开生命周期；
- PageSetup、Font、ParagraphFormat 的完整读写与恢复；
- 真实模型、Gateway、数据策略、质量、耗时和成本；
- 任何成功率或 99% 指标。

## 当前探针风险

`manifest.json` 和 `probe-extension/` 仅为 PoC，不是正式扩展：

- Manifest 仍含 `<all_urls>` 和 `clipboardWrite`；
- `reversibleWpsReplaceFrame()` 的空正文分支会向仅含 `\r` 的文档写入 `test`，但不恢复原空正文；
- 写测试入口使用 `allFrames: true`；
- 因此探针不能整体称为“只读”或正式安全事务。

**修正前不得再次运行“可逆替换测试”，不得把该写入代码复制到正式实现。**

## 对正式实现的约束

- 动态识别当前文档，不写死 frameId/documentId/会话 URL；
- 模型位置不得授权 WPS Range；
- 写入只定向一个文档，禁止 `allFrames`；
- 写前复核、写后复读；不确定即 `uncertain`；
- 显式受保护恢复，不依赖通用 Undo；
- 复杂场景必须通过新的测试矩阵后才能标记为支持。
