# 泛微 OA 公文智能审校项目——GitHub 开源项目调研

> **历史归档**：仅保留完整调研证据。当前选型摘要见 `docs/research/open-source-summary.md`，当前范围与里程碑以根目录 `PROJECT.md` 为准。

- **调研日期**：2026-08-24
- **调研目标**：寻找可直接复用的 AI 核稿、中文审校、Chrome 扩展工程和交互 UI 项目。
- **结论摘要**：OA 已经内置 WPS WebOffice，并已暴露可用的 `WPSOpenApi`。本项目不建设、不引入、不初始化或替换 WPS SDK，只新增 AI 核稿能力。建议新建 WXT + React + TypeScript 扩展，直接调用页面现有 WPS 能力，由大模型统一完成首版核稿，并参考 `writing-polisher-extension` 和 Chrome 官方示例；`zhlint` 仅保留为后续确定性规则的可选方案。
- **后续决策**：本调研只提供选型证据；Provider/Gateway、返回 Schema 和版本范围以 `PROJECT.md` 2.0 及相关 ADR/Contract 为准

> **范围边界**：WPS 是现有宿主能力，不属于本项目交付内容。正式扩展只保留一个很薄的宿主连接层，用于读取正文、定位问题及执行人工确认后的替换。`wps-sdk-wrapper` 仅用于核对调用思路，不作为项目依赖。
>
> 注：Star、提交时间等数据为调研时快照，会随 GitHub 仓库变化。

---

## 一、推荐清单

### 1. `xordion/wps-sdk-wrapper`

- 地址：https://github.com/xordion/wps-sdk-wrapper
- 技术栈：TypeScript
- 许可证：MIT
- 调研时数据：2 Stars，0 Forks；版本 `0.3.1`
- 最近提交：2026-03-29
- 定位：WPS WebOffice SDK 的类型化工具封装

#### 有价值的能力

- `ActiveDocument.Range` 文本范围处理；
- 文本查找、定位、替换和插入；
- `highlightByRange`、`selectMatchRange`；
- 修订记录处理；
- 文本格式处理；
- React、Vue 和原生 JavaScript 均可使用。

#### 与本项目的匹配度

**仅作为现有 WPS 宿主接口的代码参考，不属于 AI 核稿功能，也不需要引入该包。**

其源码包含：

- `textPosToWpsPos`：文本偏移与 WPS 偏移的迭代校正；
- `getSelectionState`：读取当前选区；
- `navigateTopMatch`：查找并定位匹配项；
- `highlightByRange`：滚动到指定 Range；
- Range 文本写入、修订和格式相关辅助逻辑。

#### 不能直接照搬的部分

1. 项目默认负责初始化一个新的 WPS WebOffice 实例，需要 `appId`、`fileId` 和后端 token；而本项目是进入 OA 已经初始化好的 WPS 实例，不能使用其 `initWPS` 作为入口。
2. 部分源码使用 `ActiveDocument.Range.SetRange(...)`，而本项目已经实测通过的是 `ActiveDocument.Range(start, end)`；必须逐项进行兼容性测试。
3. 项目打包了 WPS SDK v2.0.6。即使仓库自身是 MIT，也不建议直接复制其中的 WPS 厂商 SDK；本项目应使用 OA 页面已加载的 `WPSOpenApi`，并遵守 WPS 自身许可条款。
4. 其替换辅助方法缺少本项目要求的“替换前原文校验、替换后验证、显式回滚”事务保护，不能原样用于正式替换。

#### 建议用法

- 不安装该 npm 包；
- 不调用其 `initWPS`，不增加 `appId`、`fileId` 或 WPS token；
- 不复制或打包其内置 WPS SDK；
- 仅在现有 `WPSOpenApi` 调用遇到兼容性问题时，参考其搜索、偏移、选区和高亮思路；
- 正式代码使用当前已实测的少量宿主调用封装，不扩展成新的 WPS 框架。

**推荐等级：C+（宿主接口参考，不作为依赖）**

---

### 2. `zhlint-project/zhlint`

- 地址：https://github.com/zhlint-project/zhlint
- 技术栈：TypeScript / JavaScript
- 许可证：MIT
- 调研时数据：约 1,012 Stars，27 Forks
- npm 版本：`0.8.2`
- 定位：中文文本格式和标点规则检查器

#### 有价值的能力

- npm 包可直接在 JavaScript 项目使用；
- 提供独立浏览器构建；
- `run(text, options)` 返回结构化结果；
- 每条验证结果包含：
  - `message`
  - `index`
  - `length`
- 支持中文、英文混排间距；
- 支持全角、半角标点；
- 支持引号、括号、数字与单位等规则；
- 可配置忽略项和规则集。

返回的 `index + length` 与本项目 WPS `Range(start, end)` 天然匹配，可直接转换为问题项。

#### 局限

- 主要检查排版、标点和空格，不负责复杂语病与逻辑审校；
- 默认规则面向通用中文排版，不等于党政机关公文格式标准；
- 必须根据公司制度和公文规范关闭不合适的默认规则，不能直接对公文执行全量自动修复。

#### 建议用法

不作为首版必选依赖。只有后续发现某些硬性标点或全半角规则需要确定性执行，并经公文业务人员确认后，再作为可选规则引擎：

```ts
const result = run(documentText, {
  rules: {
    // 仅启用经公文业务人员确认的规则
  }
});
```

将 `validations` 转换成统一的 `ReviewIssue`，只展示建议，由用户确认后调用 WPS Range 替换。

**推荐等级：B（后续可选依赖，MVP 不引入）**

---

### 3. `gandli/writing-polisher-extension`

- 地址：https://github.com/gandli/writing-polisher-extension
- 技术栈：WXT、React、TypeScript、ONNX Runtime Web
- 许可证：MIT
- 调研时数据：新项目，0 Stars，0 Forks
- 最近提交：2026-08-22
- 定位：纯浏览器本地中文拼写纠错扩展

#### 有价值的能力

- 已具备 Manifest V3 扩展工程；
- 使用 WXT + React；
- 有 Popup、Options、Content Script；
- 有 Vitest 和 Playwright 测试结构；
- 提供错误高亮、建议弹窗和一键替换 UI；
- 通过 ONNX Runtime Web 尝试在浏览器本地运行中文纠错模型；
- MIT 许可证允许二次开发。

#### 与本项目不兼容的关键点

该项目只扫描：

- `input`
- `textarea`
- `[contenteditable="true"]`

并通过修改 DOM 文本节点实现高亮和替换。泛微 OA 中的 WPS 正文主要由 Canvas/SVG 渲染，不能使用该 DOM 方案。因此它无法直接处理本项目正文。

此外，该仓库非常新，调研时没有 Star 和 Fork。其 T5 ONNX 推理实现应在采用前单独验证：T5 是 encoder-decoder 生成模型，正式使用前必须确认模型输入、decoder 过程、长文本分块、模型体积、内存占用及推理结果，而不能只根据 README 假定可用。

#### 建议用法

可参考或复用：

- WXT 工程结构；
- React 设置页；
- 扩展构建、测试和发布脚本；
- 建议弹窗交互；
- ONNX Runtime Web 的加载框架。

必须替换：

- DOM 正文读取；
- DOM 文本高亮；
- DOM 直接替换；
- 普通 contenteditable 监听逻辑。

这些部分必须换成本项目的 `WPSOpenApi` 适配器。

**推荐等级：B+（适合作为扩展外壳和 UI 参考，不建议原样 fork 后直接上线）**

---

### 4. `huacnlee/autocorrect`

- 地址：https://github.com/huacnlee/autocorrect
- 技术栈：Rust、WebAssembly、多语言 SDK
- 许可证：MIT
- 调研时数据：约 1,626 Stars，65 Forks
- 最近提交：2026-06-23
- 定位：CJK 文案格式、间距、标点和词典检查

#### 有价值的能力

- 项目成熟度较高；
- 支持浏览器 WebAssembly 和 npm 包；
- 支持 lint 和结构化输出；
- 支持自定义词典与规则；
- 性能较高，可离线运行；
- 可用于中文与英文混排、标点和公司专有名词标准化。

#### 与 `zhlint` 的选择

两者功能部分重叠：

- `zhlint` 是纯 TypeScript，结构化结果明确包含 `index` 和 `length`，第一版接入更简单；
- `autocorrect` 更成熟、性能更强、支持 WebAssembly 和多语言 SDK，适合后续作为替代或补充。

首版不引入二者，由大模型统一核稿。以后确有确定性规则需求时，只评估并选择其中一个，避免同时维护两个相似规则引擎。

**推荐等级：B+（成熟备选规则引擎）**

---

### 5. `shibing624/pycorrector`

- 地址：https://github.com/shibing624/pycorrector
- 技术栈：Python、KenLM、MacBERT、T5、Qwen 等
- 许可证：Apache-2.0
- 调研时数据：约 6,514 Stars，1,161 Forks
- 最近提交：2026-07-25
- 定位：中文拼写与语法纠错工具包

#### 有价值的能力

- 中文纠错领域较成熟的开源项目；
- 支持错字、多字、少字、词序和部分语法问题；
- 支持自定义混淆词典和专名词典；
- 提供多个统计模型和深度学习模型选项；
- 可以部署为内部 Python 审校服务。

#### 局限

- 不能直接运行在 Chrome 扩展主线程；
- 模型文件和运行资源较大；
- 深度模型需要服务端或较强本地硬件；
- 纠错输出仍需转换为原文位置和结构化问题；
- 模型建议可能误报，不能绕过人工确认。

#### 建议用法

如果后续决定部署内部审校服务，可把 `pycorrector` 作为错别字/漏字专项引擎，与外部大模型并行：

```text
扩展读取正文
→ 内部审校 API
→ pycorrector + 公司词典
→ 返回原文、建议、位置、置信度
→ 扩展中人工确认
```

如果首版直接使用外部大模型，则暂时不引入，避免增加后端和模型运维复杂度。

**推荐等级：B（可选后端能力）**

---

## 二、仅建议参考、不建议直接复制的项目

### 6. `yimeixiaobai/wps-claudecode`

- 地址：https://github.com/yimeixiaobai/wps-claudecode
- 技术栈：Manifest V3、JavaScript、Node.js Bridge
- 调研时数据：3 Stars，0 Forks
- 最近提交：2026-06-05
- 根仓库许可证：**未声明**

#### 可参考内容

- Content Script 与 MAIN world 桥接；
- `all_frames` 注入；
- 页面内浮动面板；
- `postMessage` 通信；
- 本地 Bridge 的健康检查、任务启动、轮询、中止和流式状态 UI；
- 每个文档隔离会话。

#### 不宜直接使用的原因

- 面向 WPS 365 智能文档的 ProseMirror 编辑器，不是本项目当前的 WPS WebOffice Canvas 文档模型；
- 使用 Claude Code CLI 和本地 Node Bridge，业务方案不同；
- README 明确提示会使用 `--dangerously-skip-permissions`，不适合企业公文生产环境；
- 没有明确开源许可证，法律上只能阅读和参考，不能默认复制代码。

**推荐等级：C+（架构参考）**

---

### 7. `dnhyxc/WPS_OA_Assistant`

- 地址：https://github.com/dnhyxc/WPS_OA_Assistant
- 技术栈：JavaScript、WPS 桌面加载项、Node.js
- 调研时数据：5 Stars，7 Forks
- 最近提交：2022-06-06
- 根仓库许可证：未明确声明

可参考 WPS 的书签、Range、修订、模板套红、字段填充和任务窗格概念。但该项目面向本地 WPS 客户端加载项，不是浏览器中的 WPS WebOffice，部署方式和 API 环境均不同，不能作为当前扩展底座。

**推荐等级：C（业务和 WPS 概念参考）**

---

### 8. `herman-hang/wps`

- 地址：https://github.com/herman-hang/wps
- 技术栈：JavaScript、WPS 桌面加载项
- 调研时数据：11 Stars，3 Forks
- 最近提交：2022-11-09
- 根仓库许可证：未明确声明

适合了解网页如何唤起桌面 WPS、token 传递、文件打开与保存。与当前 WebOffice iframe 场景不同，不建议复用。

**推荐等级：C（桌面 WPS 参考）**

---

### 9. `languagetool-org/languagetool-browser-addon`

- 地址：https://github.com/languagetool-org/languagetool-browser-addon
- 调研时数据：142 Stars，56 Forks
- 状态：README 明确标注 **OUTDATED**

该仓库是旧版浏览器扩展，官方说明新版已完全重写并采用新许可证，新版生产扩展源码不在该仓库中。因此不建议将旧代码作为项目底座；最多参考旧版交互思想。

**推荐等级：D（不建议采用）**

---

## 三、扩展框架和官方示例

### 10. `wxt-dev/wxt`

- 地址：https://github.com/wxt-dev/wxt
- 许可证：MIT
- 调研时数据：约 10,391 Stars
- 最近推送：2026-08-22

WXT 是较成熟的现代浏览器扩展框架，支持：

- Manifest V3；
- TypeScript；
- React/Vue/Svelte；
- Content Script、Background、Popup、Options 和 Side Panel 入口；
- Chrome/Edge 等多浏览器构建；
- 开发热更新和打包。

**建议作为本项目正式工程底座。**

### 11. `GoogleChrome/chrome-extensions-samples`

- 地址：https://github.com/GoogleChrome/chrome-extensions-samples
- 许可证：Apache-2.0
- 调研时数据：约 17,734 Stars
- 最近推送：2026-08-21

重点参考：

- `functional-samples/cookbook.sidepanel-open`
- `functional-samples/cookbook.sidepanel-site-specific`
- `chrome.scripting` 与 Manifest V3 示例

该项目是 Chrome 官方示例，可用于确认 Side Panel、权限和 Service Worker 的标准写法。具体 OA 注入和 WPS API 仍需自行实现。

---

## 四、可复用性对比

| 项目 | 可直接作为依赖 | 可作为扩展底座 | WPS WebOffice 相关 | 中文审校能力 | 许可证清晰 | 建议 |
|---|---:|---:|---:|---:|---:|---|
| `zhlint` | 可选 | 否 | 否 | 格式/标点 | 是，MIT | 后续按需采用，MVP 不引入 |
| `autocorrect` | 是 | 否 | 否 | 格式/标点/词典 | 是，MIT | 成熟备选 |
| `wps-sdk-wrapper` | 否 | 否 | 是 | 否 | 是，MIT | 仅在排查宿主 API 时参考，不引入 |
| `writing-polisher-extension` | 部分 | 可以参考 | 否 | 本地拼写模型 | 是，MIT | 复用工程/UI，替换 DOM 适配层 |
| `pycorrector` | 后端可用 | 否 | 否 | 错字/语法 | 是，Apache-2.0 | 可选内部服务 |
| `wps-claudecode` | 不建议 | 不建议 | 不同 WPS 编辑器 | Claude 助手 | 否 | 仅参考桥接/面板 |
| `WPS_OA_Assistant` | 否 | 否 | 桌面 WPS | 否 | 根仓库不清晰 | 仅参考 WPS 概念 |
| Chrome 官方 Samples | 示例代码 | 否 | 否 | 否 | 是，Apache-2.0 | 参考 Side Panel/MV3 |

## 五、推荐开发组合

不建议完整 fork 任一现有业务项目。推荐组合如下：

```text
WXT + React + TypeScript
├── 扩展工程与构建：WXT
├── 页面 UI：自研 Shadow DOM 侧栏或 Chrome Side Panel
├── 宿主连接：薄封装调用 OA 已有 WPSOpenApi
├── AI 核稿主流程：结构化大模型输出 + 人工确认
├── AI 核稿：首版由大模型统一完成
├── 可选增强：后续按需选择 zhlint 或 pycorrector
├── 交互参考：writing-polisher-extension
└── MV3/Side Panel 标准写法：Chrome 官方 Samples
```

### 为什么不建议直接 fork `writing-polisher-extension`

虽然它是最接近“中文纠错 Chrome 扩展”的项目，但其核心假设是普通 DOM 编辑器，不能读取 OA 已有的 WPS 正文。直接 fork 后仍需替换正文连接层，且还会继承一个尚未充分验证的 ONNX T5 推理实现。

更稳妥的方案是：

1. 用 WXT 创建干净工程；
2. 将现有探针中已经实测通过的 WPS 调用整理成薄宿主连接层，不增加任何 WPS SDK；
3. 重点开发 AI 核稿任务、结构化问题、依据展示和人工确认 UI；
4. 接入结构化大模型审校；
5. 本地规则引擎暂不纳入 MVP，后续仅按明确硬规则需求增加；
6. 所有修改统一通过 OA 已有 WPS 能力执行受保护的 Range 替换。

## 六、建议的第一阶段技术选型

| 层次 | 建议选择 |
|---|---|
| 扩展框架 | WXT |
| 前端 | React + TypeScript |
| 状态管理 | 第一版使用 React Context/Zustand，避免过度设计 |
| 页面隔离 | Shadow DOM 注入侧栏；必要时补充 Chrome Side Panel |
| OA/WPS 宿主连接 | `chrome.scripting` MAIN world + 薄消息桥，直接调用页面已有 `WPSOpenApi` |
| WPS 依赖 | 不新增 WPS SDK、框架、账号或初始化流程 |
| 格式/标点规则 | MVP 由大模型统一核稿；`zhlint` 仅作为后续可选项 |
| AI 接入 | 通过后台服务调用 OpenAI 兼容接口，扩展中不保存服务商密钥 |
| 返回格式 | 强制结构化 JSON：类型、原文、建议、依据、start、end、上下文、置信度 |
| 测试 | Vitest + Playwright + 固定 OA/WPS 测试文档 |

## 七、最终结论

### 可以直接使用的部分

1. **WXT**：作为正式扩展工程框架；
2. **Chrome 官方 Samples**：复用 Manifest V3 和 Side Panel 标准模式；
3. **zhlint**：以后若需要确定性标点规则，可按需采用；
4. **pycorrector**：如果决定建设内部中文纠错服务，可直接采用；
5. **autocorrect**：作为后续高性能本地规则引擎备选。

### 可以参考或部分复用的部分

1. **writing-polisher-extension**：WXT + React 工程、建议弹窗、Options 和测试结构；
2. **wps-claudecode**：跨 world 桥接、页面面板和长任务状态管理思想；
3. **wps-sdk-wrapper**：仅在现有 WPSOpenApi 出现定位或高亮兼容问题时查阅，不引入项目。

### 不存在的现成答案

没有发现一个许可证清晰、维护成熟且能够直接添加到泛微 OA 的 AI 公文核稿扩展。现有 WPS 能力已经满足正文读写要求，开发重点应放在 AI 核稿流程、规则体系、结构化问题、依据展示、人工确认和安全替换，而不是重复建设 WPS。

**推荐下一步：创建正式 WXT + React + TypeScript 工程骨架，接入现有 WPSOpenApi 薄宿主连接，并优先实现“读取正文 → AI 核稿 → 问题列表 → 人工确认”主流程。**
