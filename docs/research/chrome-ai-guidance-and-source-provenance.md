# Chrome 官方开发指南评估与 test 建议溯源

日期：2026-09-11。范围：只读代码排查及官方资料评估，未安装工具、改权限、调用模型或操作真实公文。

## 本次现象能证明什么

用户截图显示批量已确认 13/14 处、1 处未完成、4 处手动；最后一张卡的模型原文为 `test`、建议删除、说明称“正文末尾残留测试文字”。用户确认可见正文没有这段文字。未取得本次核稿请求的正文快照、新鲜读取结果或页面实际运行的数字版本。

- `originalText` 和“末尾残留”的说明来自模型，不能证明正文真的含有它，更不能凭说明自动删文。
- 当前 `organizeParagraphReview` 在初次呈现时验证原文唯一匹配；零匹配转为手动卡。因此，若截图运行当前实现且卡片最初可接受，说明初次读取快照中有匹配；它不等于当前可见正文中有匹配。读取范围、旧页版本、其他修订影响等仍需实际证据区分，不能直接归因于模型幻觉。
- 当前正式源码没有硬编码插入 `test` 的逻辑。旧隔离探针含测试写入，但正式构建校验排除 experiments；没有证据证明本次运行了探针，不应将旧实验代码当成本次原因。
- 确定的状态处理缺口：`runAcceptIssue` 新鲜定位失败只设置全局失败提示，没有更新该卡的可写状态，因此卡片仍显示“接受”，一键接受数量仍计入它。这不意味着再次点击就能定位成功。

代码依据：`src/review/core/paragraph-review.ts` 的初次定位分支；`entrypoints/wps-reader.content.tsx` 的写前 resolveIssues 失败分支；`src/review/core/review-ui.ts` 的 batchAcceptCandidates；`scripts/verify-build.mjs` 的实验目录排除检查。

## 建议实施顺序

| 优先级 | 工作 | 对当前问题的价值 |
|---|---|---|
| P0 | 建议来源与失效状态 | 区分“初次无匹配”“初次匹配、现在失效”“多处匹配”；失效卡退出可写集合，保留原因供核对，避免反复点同一失败项。 |
| P0 | 接入 Chrome DevTools MCP 的真实扩展调试 | 确认页面/扩展版本，检查侧栏、Service Worker、消息和控制台；定向复现连续写入及失效流程。真实 WPS 语义仍须通过已有门禁及用户保存后验收。 |
| P1 | 引入官方 chrome-extensions / modern-web-guidance 技能 | 在相关任务按需读取现代 API、MV3 生命周期、性能与无障碍知识；遵循现有 AGENTS/Contract，不照搬新发布流程或扩大权限。 |
| P1 | 核稿耗时与界面性能分开测量 | 内存记录请求开始、首数据、最终答案、解析/定位耗时等数字；用性能工具分析思考预览更新、长建议列表及拖宽布局，避免把模型推理慢误判为前端慢。 |
| P2 | 准备发行元数据 | 未来确定分发方式后维护 CHROMEWEBSTORE.md、权限理由和正文/Key/诊断数据处理说明；当前内测不需要为此发布到商店。 |

来源诊断建议只保留当前页面内存中的初始匹配次数、位置/距末尾长度、当前匹配次数、建议编号、运行版本及阶段；默认不记录正文/模型原始输出，不将 OA URL 或标识发送到外部服务。先复核实际读取通道，再决定是否过滤任何内容；不能按 `test` 这个词黑名单过滤，否则可能漏掉真实残留文字。

建议回归包括：模型捏造不存在的原文、初次匹配后被前条修订消除、两种读取结果不一致、失效项不再计入批量、真实存在的 `test` 仍能被正确处理。提示词只能降低误报，不能替代本地来源验证。

## 官方文档与本项目的关系

所给文章的重点是让编码智能体开发和调试扩展，不是一个能直接加速 GLM 核稿的运行时 API。

- 官方建议用 Modern Web Guidance CLI 选择 chrome-extensions 与 modern-web-guidance 技能。
- 官方说明 Chrome DevTools 扩展工具可安装/列出/重载扩展、触发操作并检查 popup、侧栏、Service Worker；扩展工具需启用 `--categoryExtensions`，连接已有浏览器建议 `--autoConnect`，浏览器侧仍须允许远程调试。
- 当前会话未暴露 Chrome DevTools MCP 工具，尚未实际接入。新增工具/远程调试权限须单独落实，现有模型供应商、WPS 写入门禁和保存边界不因此变化。
- 上游 README 说明默认收集使用统计，性能工具可能向 CrUX 查询 URL。面向内网 OA 的接入方案应使用 `--no-usage-statistics` 和 `--no-performance-crux`，并限定测试文档；这里未执行安装。
- 浏览器内置 AI 是后续可选评估项，不能根据此文认定它适合中文公文核稿或能替代当前模型。当前更高收益是可观测的真实回归，而非改供应商或重写现有侧栏。

## 资料

读取日期均为 2026-09-11；官方文章显示最后更新 2026-05-19。

1. [使用编码智能体构建扩展程序](https://developer.chrome.com/docs/extensions/ai/build-with-ai?hl=zh-CN#modern_web_guidance)
2. [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance?hl=zh-CN)
3. [Chrome DevTools MCP 官方 README](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/README.md)

本文是诊断与实施建议，不是已完成的修复或真实环境验证记录。


## 2026-09-12：旧核稿快照入口修复（2.1.16）

用户补充可见末尾没有test；此前2.1.14诊断第7条初次匹配1、最新0，说明该次核稿快照曾有匹配，不能把截图中的模型说明当作当前可见正文证据。无法单凭这些数值还原test最初从何而来。

本次核对正式读取链为WPSOpenApi.Application.ActiveDocument.Content.Text，经EOL归一化进入请求，无test追加或测试样本回退。发现确定缺口：startReview取session.snapshot作为正文，loadReviewNumbering在正文不同/无法对应时只放弃编号，仍能继续发送旧快照。

2.1.16在核稿开始复读并刷新同会话快照、发送前再次校验；模型返回后的新鲜正文不一致则stale、不呈现旧建议。复读失败终止，未回退缓存；没有test关键词过滤或真实OA删除。复制诊断增加初始位置数值，保留进一步定位依据。

现场Chrome只读连接等待45秒超时，没有取得实际WPS读数；不能声称已经确认隐藏修订、缓存或其他内容来源中的某一种就是本次test的最初来源。4个新增合成入口回归、全量1321项和场景328项及构建通过，真实结果转A27。
