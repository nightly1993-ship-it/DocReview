# WPS WebOffice JSAPI 官方参考

- **用途**：查询 WPS API 对象、方法、参数和枚举；项目在 WPS/OA 读写问题上卡住时优先查看；
- **核对日期**：2026-09-01；
- **边界**：官方文档只提供候选设计依据，不证明当前 OA/WPS 部署已经实现或能稳定落盘。

## 主入口

- [在线预览编辑客户端 API 概述](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/summary)
- [客户端 API 总览](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/overview)
- [文档实例与 Application 入口](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/web/instance)
- [旧版 WebOffice JSAPI 总览](https://solution.wps.cn/docs/client/api/summary.html)
- [官方在线示例](https://solution.wps.cn/examples)

优先使用 `open.wps.cn` 的在线预览编辑文档；旧版 `solution.wps.cn` 用于核对现有项目历史引用和旧部署差异。

## 当前项目常用 Word 对象

- [Range：文本区域、Text、Font、ParagraphFormat、Information](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/Range)
- [Font：字体、字号、粗体等](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/Font)
- [ParagraphFormat：首行缩进、固定行距、对齐](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/ParagraphFormat)
- [Sections：节、PageSetup、页眉和页脚入口](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/Sections)
- [Tables：表格集合、范围、行列和单元格入口](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/Tables)
- [Revisions：修订集合与显示/接受/拒绝操作](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Word/Revisions)

`ActiveDocument`、Selection、Paragraphs、DocumentFields、公文域、HeadersFooters、Fields、ContentControls、Bookmarks 等入口统一从“客户端 API 总览”继续进入，避免在本项目复制整份官方目录。

## 枚举与补充对象

- [Word 枚举：WdAlignmentMode、WdLineSpacingUnit、WdAutoFitBehavior 等](https://open.wps.cn/documents/app-integration-dev/docs-center/online-preview-edit/client/Enum/Word)
- [WPS 365：PageSetup 对象补充参考](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/wps/PageSetup/obj)
- [WPS 365：Table.AutoFitBehavior 方法](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/wps/Table/member/AutoFitBehavior)
- [WPS 365：WdAutoFitBehavior 枚举](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/wps/enum/WdAutoFitBehavior)

`wps365/client/wpsoffice/jsapi` 页面是同一官方平台的补充字典，但不等同于 OA 内嵌 WebOffice 的运行时保证；采用前必须检查当前对象树、Contract、自动化和真实 OA 证据。

## 使用顺序

1. 在本目录定位官方对象、方法和枚举；
2. 查看当前任务相关 Contract，确认项目实际允许的调用面和失败语义；
3. 对照相关代码与测试，确认参数形态、限额和保护条件；
4. 只有 `docs/evidence/poc.md` 记录或用户真实 OA 验收过的行为，才能称为“已验证”；
5. 官方文档与真实 OA 不一致时停止扩大能力，并记录证据或更新相关 ADR/Contract。

不要为本项目读取接入控制台、AppID/Secret、服务端回调、计费或格式转换章节；当前 OA 是既有接入方，这些内容不属于扩展运行路径。
