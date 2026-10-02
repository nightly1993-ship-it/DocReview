# AI 核稿跳转与接受冲突

目标：解决点击跳转后接受失败的已确认并发缺口，区分读取失败与正文变化。

范围：侧栏跳转、文本接受、版式套用共用页面操作槽；复读回调不得互相覆盖；跳转迟到结果不得污染新会话；交互反馈与回归测试。

非目标：不改 WPS Text/Selection API、坐标校准、容忍定位、文本写入/恢复协议；不绕过 session/fingerprint/唯一定位；不操作真实 OA 保存或提交。

允许修改：entrypoints/wps-reader.content.tsx、src/ui/Sidebar.tsx、相关 tests、M4 Contract 定位交互说明、问题研究记录、本卡。

安全不变量：只有可信接受事件可写；每次接受新鲜复读与严格定位；跳转失败不设 uncertain；写入期间不允许跳转；不新增依赖、权限或外部数据目的地。

验收：延迟跳转复读及 MAIN 返回期间，接受/另一跳转/版式套用不派发；跳转结束后接受可验证成功并连续处理；真实正文变化仍拒写；旧跳转返回丢弃；读取失败提示不误称正文变化。

必须运行的测试：新增 coordinator 并发回归、侧栏渲染、WPS reveal/write、review/core；pnpm typecheck；定向 eslint；pnpm build。

状态：本地修复完成，真实 OA 待用户验收。121 项相关测试、typecheck、定向 ESLint、build/MV3 门禁通过；本轮实际差异已审查。现有 current.md 与本项主题不同，保留原卡。研究与验收步骤见 docs/research/reveal-accept-conflict.md。
