# 隔离的 OA/WPS 探针

此目录保存 M0 之前的历史探针，**不属于 DocReview 正式扩展构建**。

## Chrome 加载目录

使用“加载已解压的扩展程序”时，**只能选择 `experiments/wps-probe/unpacked/`**。不得选择父目录 `experiments/wps-probe/`，也不得加载或打开 `.private/`。

`unpacked/` 只包含 Manifest、HTML 和 JS；同级 `.private/` 只存放被忽略的本地打包/签名资产，不得读取、提交或分发 PEM。

安全提示：

- `unpacked/manifest.json` 保留 PoC 使用的 `<all_urls>`；该权限不得进入正式 Manifest；
- `unpacked/popup.js` 含 MAIN world、`allFrames` 的“可逆替换测试”和空正文恢复分支；
- 按 `PROJECT.md`，修正并重新批准前不得运行该写测试；
- 代理不得使用此探针执行 OA 保存、提交或正式流程流转。

## 字体通道普查

弹窗中的「字体通道普查」是一个只读诊断。它会在可访问 frame 中检查 WPS 工具栏 DOM 在选中段落前后的字体/字号变化、WPS API 家族（包括 `Find`、`Styles`、`Information` 等）、瞬态 Range 上的 Find 格式查询、被动 `postMessage` 的键名，以及疑似文档资源的 URL 线索。URL 只保留 origin、pathname 和参数名，不会 fetch；报告不输出正文、消息值或 URL 参数值。

它对文档的唯一副作用是调用 Range 的 `Select()` 以触发 WPS 自己的工具栏状态更新；不会写入字体或正文，不调用 Replace、Undo、Save、提交，也不加载第二套 WPS。现有「可逆替换测试」按钮仍然禁止在真实 OA 上运行。

## 分步 API 探测

「分步 API 探测」由弹窗逐步驱动（每步独立注入、10 秒超时，单步挂死不拖垮其余）。当前步骤集（P4）：sanity（生产已验证的属性读基线）、fontProp/pfProp/contentFontProp/paraFont（`Font`/`ParagraphFormat` **属性等待后的无偏形状描述**，含叶子级字段）、findClassify（`Find({Text})` 数组形结果分类 + 匹配元素上 `Font` 属性读取）、findFontDiff/findSizeDiff（字体/字号过滤差分，按返回 length 判定）。首步 sanity 超时会提示 WPS 引擎疑似卡死，需强制刷新公文页。Text 内容与 needle 不进报告。

## 段距签名

弹窗「段距签名」只读枚举 WPS frame 里 `Range.ParagraphFormat` 的键名和 `typeof`，并对白名单方法（`SetSpaceBefore`/`SetSpaceAfter`/`SpaceBefore`/`SpaceAfter` 等）做**无参**调用以抓桥签名。不调用 `CloseUp`/`OpenUp`/`Space1`/`Reset`，不写磅值，不保存。把报告里的 `keys`、`types`、`calls.error` 复制回来即可。

## 命令式 API 探测

弹窗中的「命令式 API 探测」用于验证 WPSOpenApi 是否把 `Font`、`ParagraphFormat`、`Find`、`Information` 等成员暴露为需要调用的函数。`Font()` 和 `ParagraphFormat()` 只做无参调用；不会向它们传入字体或段落属性值。探针会记录返回对象的有限键名和格式字段，以便识别实际调用约定。

探针会在 frame 内取正文前缀作为 `Find({Text})` 的 needle（needle 不写入报告），然后比较 `FontName`、必要时 `Font`/`Name` 两种别名对真实字体与不存在字体的命中差异。Find 从不接收 Replace/ReplaceWith 参数。`Text()`、`Start()`、`End()` 只记录类型和字符串长度，不记录正文；错误信息最多保留 200 个字符。该按钮还会在每个 frame 收集疑似文档资源的 origin、pathname 和参数名，不会 fetch 或记录参数值。

正式工程从仓库根目录使用 WXT 构建；不要将本目录复制进 `.output/`。

## 手动段距对照监测（2026-09-20）

`spacing-monitor.js` 为临时只观测脚本，不进入正式扩展包。先定位唯一测试文档WPS frame，再在该frame执行 `installSpacingMonitor`。包装现有消息发送/回调、WebSocket/XHR/MessagePort并保持原接收者、参数、返回值及异常；不主动调用编辑器命令、不重放报文、不保存公文。

记录只保留方法/事件名、字段类型、有界段距数值及二进制长度；正文、鉴权、URL及文档标识被过滤，原始消息不存储。心跳、选区及无可识别字段的通信只计数，不挤占命令记录；环形内存最多600条，10分钟自动恢复原函数并移除监听。`__docReviewSpacingMonitor.snapshot()` 返回过滤后记录；`.stop()` 返回记录并立即恢复。页面刷新会清除监测。

首轮观测收取了1010次事件，原600条环形区被大量通信占用，已查看记录中未识别出段距参数；输出截断，不能据此断言整轮没有段距命令。后续静态检查定位 `APP.view.uilManager.editHandler.paraFormat`，脚本现已针对 `setSpaceBefore/After` 及执行器中104/105格式命令进行观测，撤去无关的HTTP/分析上报入口包装。继承方法只在实例临时遮蔽，撤除后恢复原属性形状，不主动执行这些接口。

第二轮完整捕获用户手动清零的两次入口和两次格式命令，内部读回及用户保存后的DOCX对照吻合；监听已撤下。完整证据和指定范围接入的未解决边界见 `docs/research/wps-spacing-command-path.md`（仓库根目录）。正式扩展尚未接入此内部路径。

实验顺序：安装并确认→用户仅在WPS原生对话框清零一处段距（先不保存）→收取通信对照→用户保存刷新→通过DOCX核对持久化。捕获到的内部方法只是候选线索，不构成插件可直接调用或稳定落盘的证明。
