# DeepSeek Flash核稿兼容

目标：解决当前deepseek-flash/max核稿无进度并最终content-not-json。
范围：DeepSeek流式进度、官方参数布局、完成原因识别；当前用户档案输出预算16K→128K（不换模型/思考档位）；受控真实调用及回归构建；DeepSeek→GLM→DeepSeek 与在途请求隔离验证。
非目标：更换供应商、自动重试、接受截断结果、改提示词/写入门禁、持久化正文。
安全不变量：仅当前官方DeepSeek既有端点/凭据；凭据留在扩展后台；完整响应与Schema通过才能成功；诊断只含固定状态/数值。
验收标准：流式思考/答案阶段可见、length明确失败且不当JSON错误；当前模型真实调用能返回合法核稿结构。
必须运行的测试：provider/API/UI定向、pnpm check。
状态：本地实现、构建及真实 Provider 调用完成；完整侧栏流程待用户重载。当前2.1.30实际已于约72秒收到响应，content-not-json；旧原始输出未保留，不能直接认定该次截断。官方2026-09-22文档确认reasoning_effort在顶层，max默认128K；/models实际200含deepseek-flash、deepseek-v4-pro。


## 交付证据（2026-09-22，2.1.31）

- 修正 thinking.type/顶层 reasoning_effort；官方 DeepSeek 复用有界 SSE，GLM 保留既有参数，Agent Plan 等兼容端点不自动改变流式协议。
- finish_reason=length 单独提示；其他非 stop 结束也不接受部分结果。诊断不含回答原文片段。不自动重试/换模型。
- 本机当前 preset-deepseek 输出预算从16384改为131072，模型 deepseek-flash 与 max 档位不变；GLM档案未修改，不新增默认值迁移。
- 候选代码在当前2.1.30扩展后台经真实 transport/reviewer 调用 DeepSeek：当前5062字全文，首次数据200ms，开始答案179288ms，完成/结构校验187983ms，48条建议，finish=stop，completionTokens=49878、reasoningTokens=46565，实时复读正文一致。只记录有限元数据，没有保存正文/原始响应或写OA。
- 同一候选代码真实调用既有GLM档案：glm-5.3-flash/max、maxTokens131072，合成短文，首次数据3336ms、开始答案51501ms、完成结构校验54115ms，1条建议、servedModel正确。主动档案仍preset-deepseek。此前一次调试回执收集器误取result.response而非result.value导致local-probe-failed，修正收集器后独立调用成功；这不是产品错误。
- 自动化覆盖 DeepSeek→GLM→DeepSeek、不同输出预算与各自思考参数、凭据隔离及旧请求晚返回；强制截断/异常结束不接受且不重试。
- pnpm check通过：lint、typecheck、88文件1445项、pnpm build和MV3校验。pnpm test:scenarios通过14文件328项。最后增强切换测试使用不同预算，定向provider测试通过。
- 构建18文件782.73kB，manifest=2.1.31。当前页面仍2.1.30；真实Provider调用是候选代码验证，不能替代重载后的完整侧栏验收。
- Modern Web Guidance按授权固定版本检索，未找到适用的fetch/SSE指南，不套用无关端侧AI方案。正式实现无新依赖、权限、数据目的地。
- 已对照本轮前临时快照审阅三处生产代码差异，其他累计未提交改动保留；没有commit/push。

下一步：用户在扩展管理页重新加载DocReview，刷新公文页并重新打开正文，复核DeepSeek及切回GLM的完整核稿；扩展重载按项目要求由用户点击。
