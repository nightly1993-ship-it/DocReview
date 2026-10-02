# 八项优化交付与验证（2.1.41）

## 已实现

1. **核稿用量诊断**：展示请求预算、输入/输出/思考 tokens、结束原因；DeepSeek 最后一个空 choices SSE 用量块也保留。截断不接受不完整建议，诊断可复制，缺失用量保持未知。
2. **型号能力界面**：依据实际 API、适配器映射和目录型号限制展示有效档位、流式状态、JSON 请求方式、输出上限。保留原偏好，不悄悄换供应商或型号；未知服务不承诺支持。
3. **版式明细与定位**：每项展开最多30段，异常优先，实际/目标/状态分列；复用安全只读定位，重复或变化时拒绝跳转。空段选中相邻文字；超长定位上下文不提供按钮。同段多个格式问题共享一份定位摘录，避免重复传输。
4. **真实 Chrome 回归**：新脚本使用临时浏览器配置、实际扩展构建和工具栏弹窗；11个图标加载检测、Kimi白底深色像素检测、完整页窄屏及内容缩放验证、搜索/设置切换；全部网络请求阻断，不使用实际凭据。
5. **独立完整设置页**：`options.html` 宽屏双列、窄屏单列；640px快捷弹窗只保留常用切换及打开设置。浏览目录不再挤占工具栏弹窗。
6. **动态目录**：同源游标分页、去重、上限、时间、动态型号搜索；每页复查当前凭据，重复游标失败关闭。兼容旧名提示继续保留。
7. **自适应复查**：3/6/12/20秒稳定退避，面板/页面不可见时暂停，套用后立即复核。静止60秒模拟从固定20次降为5次；这是调度测试，不是公文处理耗时提升比例。
8. **合成核稿评测**：12个样例、9处参考修正，覆盖错字/漏字/重复/标点/表格/长文/重复原文/正常文本/空段/自动编号正文。工具输出 precision、recall、缺失原文数、唯一来源率、失败数、中位/P95耗时、平均输出token数。仅离线评分，不自动调用模型。

## 验证证据

- 隔离 Chrome 工具栏真实弹窗：innerWidth/clientWidth/scrollWidth 均640，无横向溢出。
- 完整设置页：1280、800、480、320像素宽无溢出；1280宽下CSS内容缩放1/1.25/1.5/2无溢出。这里验证内容缩放，不冒称所有系统DPI/浏览器缩放组合已验证。
- 11个图片均解码成功，Kimi 32×32 白底渲染有226个深色像素；截图已目视核对。产物位于 `.output/ui-regression/`。
- 评测参考答案自检：12样例，9个参考建议全匹配，precision/recall/唯一定位率为1；该结果只验证评分器，不代表任何模型的准确率。
- 对已打开的 `test` 页进行了只读框架检查；浏览器重连后未找到唯一批准WPS frame，未执行正文/格式写入，未挂接未经核实的原生事件。
- 真实WPS提速、版式明细定位和供应商返回用量仍需在重载后的测试文档中验收；接口不提供用量会显示“接口未提供”。本轮没有进行新的付费模型请求。

最终 lint/typecheck、99文件1652项测试、构建和差异检查通过。构建2.1.41共22文件867.10kB。权限和生产依赖不变。

## 运行

先 `pnpm build`；UI测试使用已存在的开发运行时：

```sh
DOCREVIEW_PLAYWRIGHT_PATH=/absolute/path/to/playwright pnpm test:ui
pnpm eval:review --self-check
pnpm eval:review /absolute/path/to/synthetic-responses.json
```

评分文件为数组：`[{"caseId":"typo","ok":true,"issues":[{"originalText":"按排","suggestedText":"安排"}],"elapsedMs":1000,"outputTokens":80}]`。仅使用 `tests/fixtures/review-benchmark.json` 的合成样例；支持模型扩展到句子的引用，但只能与已标注修正完全等价时计为命中。未标注的合理建议仍需人工复核，不能据此小样本给模型下总排名结论。工具不保存响应，仅输出汇总指标。

## 官方依据

- [Chrome完整设置页](https://developer.chrome.com/docs/extensions/develop/ui/options-page)
- [DeepSeek返回用量与流式末块](https://api-docs.deepseek.com/api/create-chat-completion/)
- [Claude模型目录与分页](https://platform.claude.com/docs/en/api/models/list)
- [Gemini模型目录与分页](https://ai.google.dev/api/models)

此前使用项目锁定版 Modern Web Guidance 检索后台与前台调度，未把不适用的前台计时API强行接入。保留已有 Page Visibility 生命周期并补隐藏状态清理。
