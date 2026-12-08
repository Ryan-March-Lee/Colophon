# Colophon · 界面组件与状态清单

对应 `gewu-flows.html` 的 12 个屏。只列组件、状态和数据动作，不列视觉细节。

---

## 0. 全局框架

**AppShell**：TopBar + 左栏 + 列表 + 详情；Toast、Modal、Drawer 挂在最外层。启动时可在现有工作区前插入 `SearchEntry`，激活期间隐藏首页与顶栏中间搜索框、禁用导出。

| 断点 | 布局 |
|---|---|
| ≥ 961 | 工作区主栅格 `258px minmax(0, 1fr)`；详情以覆盖层显示，宽度 `clamp(350px, 30vw, 440px)` |
| ≤ 960 | 左栏改为抽屉，列表占满主区；打开的详情全屏覆盖，带返回 |
| ≤ 480 | 顶栏改为两行，搜索字段独占第二行 |

其他旧设计断点不作为当前布局依据。

**全局状态（任何屏都可能遇到）**

- 首次启动：选择书库根目录。
- 空库：起点页只显示导入引导，不显示标签表单。
- 索引中：可读、可打标，AI 入口显示「索引中」。
- 文件缺失：条目卡片标记，详情给「重新定位」。
- 无 AI Key：AI 面板给设置入口，不报错。
- 模型失败 / 超时：保留问题，可重试。
- 磁盘满 / 无权限：阻断写入，明确说明原因。
- 离线：本地功能全部可用，AI 标记不可用。

---

## 1. 共享组件

| 组件 | 用在哪 | 必须处理的状态 |
|---|---|---|
| `TopBar` | 全局 | 搜索聚焦 / 导入中 / 索引中 |
| `SearchField` | 起点页检索字段、首页顶栏 | 空、输入中、无结果、快捷键 `/`、窄屏紧凑布局；提交按钮不属于字段外壳 |
| `SearchEntry` | 启动入口 | 连接失败、空库导入、待整理、检索表单；转场中 |
| `EntryKeywordInput` | 检索起点页（`SearchField` 适配） | 空、输入中、IME 组合态、双空禁用提交、Enter 提交 |
| `EntryTagPicker` | 检索起点页（页面适配层） | 按名称筛选、已选托盘、0 计数、渲染上限 / 显示更多、无匹配；使用绝对计数 |
| `TagOption` | 起点页分组、工作区分组 | 未选、包含、排除、0 计数禁用、悬停；页面适配层提供计数与动作 |
| `GroupCard` | 起点页分组、工作区侧栏 | `wide` / `compact`、空组、展开 / 收起、未分组、稳定分组 ID；工作区默认每卡 4 项 |
| `TagChip` | 起点页已选托盘 | 包含 / 排除、可移除、悬停定义、稳定标签 ID |
| `SharedTransitionLayer` | 起点页到工作区交接 | 字段、分组与已选标签配对；取消、异常、重复提交、reduced-motion 与覆盖层清理 |
| `FacetGroup` | 左栏 | 展开、折叠、已选 N、全部 0 |
| `FacetRow` | 左栏 | 未选、已选、计数 0 禁用、悬停 |
| `YearHistogram` | 左栏 | 未选、已选、0 篇、悬停计数 |
| `SelectedChips` | 列表顶 | 无筛选、有筛选、清除全部 |
| `PaperCard` | 列表 | 默认、选中、悬停、无标签、文件缺失 |
| `StatusPill` | 详情 / 阅读器侧栏 | 待补全、未打标、已打标（待补全优先）；列表行尾只在待补全时显示，其余靠行内标签区分 |
| `TagChip` | 全局 | 默认、可删、可筛选、悬停读一句话定义 |
| `TagDefinitionEditor` | 标签库 | 空、输入中、保存失败 |
| `PdfViewer` | 阅读 | 加载、渲染、无文本层、文件缺失、缩放、旋转 |
| `PageNav` | 阅读 | 首页 / 中间 / 末页、跳页、记住位置 |
| `MetaBar` | 详情 | 完整、待补全、抓取中、抓取失败、DOI 冲突 |
| `MetaEditor` | 补全弹层 | 空字段、保存中、保存失败、DOI 重复 |
| `SideSheet` | 打标 / 详情 | 打开、收起、窄屏全屏、不锁滚动 |
| `TagEditor` | 阅读（仅右侧栏） | 空、输入、补全、新建、重复、保存中 |
| `TagSuggestCard` | 阅读（仅右侧栏） | 生成中、待采纳、已采纳、已忽略、失败 |
| `ScopeBar` | AI | 筛选范围 N、全库、0 篇、已扩范围 |
| `ChatComposer` | AI | 可用、0 篇禁用、发送中、无 Key |
| `MessageList` | AI | 空、生成中、完成、错误、无引用 |
| `CitationChip` | AI | 可跳转、未定位、页码缺失 |
| `EvidenceCard` | AI / 阅读 | 段落预览、跳转、定位失败 |
| `SavedViewMenu` | 左栏 / 列表 | 保存、重命名、删除、脏状态 |
| `ConfirmDialog` | 全局 | 合并、删除、扩范围、清空 |
| `Toast` | 全局 | 成功、警告、错误、可撤销 |
| `MissingFileBanner` | 详情 | 丢失、重定位中、已恢复 |

---

## 2. 逐屏清单

### 检索起点

每次新的软件进程首次进入时显示；提交检索或明确进入整理后消费本次启动资格。直接访问 `#organize` 深链跳过，同进程刷新不重复显示已消费的起点页。

| 屏 / 状态 | 主要组件 | 必须状态 | 数据 / 动作 |
|---|---|---|---|
| 检索表单 | `EntryHeading`、`EntryKeywordInput`、`EntryTagPicker`、`SelectedTagTray`、`SubmitButton`、`EntryTagStatus` | 双空禁用、仅关键词、仅标签、关键词 + 标签、标签筛选无匹配、显示更多、转场中 | 草稿只保留有效标签 id；多标签固定 AND；提交强制 `tagged` 并清旧条件，渲染首页后转场 |
| 连接失败 | `EntryHeading`、`RetryButton` | 连接失败、重新连接中 | 重试启动加载；不得误判为空库；已消费启动资格时，重连成功聚焦首页结果标题 |
| 空库导入 | `EntryHeading`、`ImportButton` | 空库、导入弹窗打开、导入成功、取消导入 | 打开现有导入弹窗；关闭返回起点页；成功后刷新状态，不自动进首页 |
| 待整理 | `EntryHeading`、`OrganizeButton` | 有文献但已打标 0 篇、进入整理中 | 消费 startupId，进入现有整理工作区并聚焦整理标题 |

起点页标签显示已打标绝对计数，不使用 `/api/tags` 的全库 count。激活期间隐藏首页和顶栏搜索框、禁用导出；转场时两个区域均 `inert`，防止重复提交。

转场在真实 DOM 上分块编排，不用 View Transition 快照：起点页在退场全程不透明；首页入场动画在硬切前开始、320ms 内完成，因此不会出现两页正文交叉淡入的重影。退场时标题与说明先淡出、检索按钮独立左移淡出；`data-shared="search-field"` 字段外壳、可见 `GroupCard` 和已选 `TagChip` 通过非交互覆盖层移动到工作区，字段不含提交按钮。字段按实测矩形改变宽高而不缩放文字，并插值字号、内边距与圆角，快捷键提示交叉淡化，长关键词保留横向滚动位置；分组只移动外框，内部文字单独淡入淡出；已选标签在包含/排除状态间交叉淡化，目标计数不提前出现。配对只使用稳定 ID：常规分组最多 6 个（未分组可额外 1 个），已选标签最多 8 个，滚动区域外或无效目标直接跳过；窄屏侧栏为抽屉时分组改为淡出/淡入。共享元素动画 280ms 落地，两份真实字段在动画期间隐藏，随后恢复顶栏字段并聚焦结果标题；侧栏与文献列表在硬切前后继续入场。`prefers-reduced-motion: reduce` 直接切换，不创建动画或覆盖层。完成、取消、异常与重复提交均恢复 `inert`、可见性、焦点并清理覆盖层。详见 [`search-to-workspace-refactor-plan.md`](search-to-workspace-refactor-plan.md#3-建立共享元素转场层先完成搜索框交接)。

### 导入

| 屏 | 主要组件 | 必须状态 | 数据 / 动作 |
|---|---|---|---|
| 1 投放 | `DropZone`、`FilePicker`、`DoiInput`、`TypeHint` | 空闲、拖拽中、类型不支持、扫描版提示 | 读取类型；建导入任务；不做写入 |
| 2 批量识别 | `BatchSummary`、`BatchRow`、`StatusBadge`、`CancelButton` | 识别中、可入库 / 待补全 / 重复、部分失败 | 哈希去重；抓 arXiv / Crossref / OpenAlex；只列出，不写库 |
| 3 托管入库 | `ProgressBar`、`FilePathText`、`BackgroundTask` | 复制中、索引中、失败回滚、磁盘不足 | 复制、命名、写 `file` / `item` |
| 4 待补全 | `MetaBar`、`MetaEditor`、`FetchAll`、`MissingFields` | 全部完成、待补全 N、抓取中、抓取失败、手动保存失败 | 单篇 / 批量抓取；手动改元数据 |

### 读完打标

标签只有一个写入口：阅读器右侧栏。整理状态为「待补全 / 未打标 / 已打标」，在首页列表筛选并在详情、阅读器侧栏显示。详情面板没有标签栏：标题下常驻摘要（长摘要可展开），单位 / 内容标签 / 元数据条之后就是「我的笔记」；「问 AI」按需把这一栏换成对话，可返回。

| 屏 | 主要组件 | 必须状态 | 数据 / 动作 |
|---|---|---|---|
| 1 阅读中 | `PdfViewer`、`PageNav`、`ZoomControl`、`ReaderSidePanel` | 加载中、渲染失败、无文本层、文件缺失、无托管 PDF（只凭标题打标）、保存失败 | 记录页码；侧栏打标 |
| 2 侧栏打标 | `TagEditor`、`MetadataChips`、`QuickTags`、`GroupPicker` | 空标签、相似标签、新建组（组名空要拦）、保存中 | 写 `item_tag`，组归属随标签走 |
| 3 AI 建议 | `TagSuggestCard` | 无 Key、生成中、待采纳、已采纳、已忽略、失败 | 采纳写 `item_tag` 且落未分组 |
| 4 整理状态列表 | 动作条、文献列表 | 待补全 / 未打标 / 已打标筛选、无匹配文献、无 PDF | 在当前列表筛选；任选文献打开阅读器 |
| 5 回流 | `FacetCounts`、`Toast`、`ViewLink` | 已保存、计数更新、保存失败 | 刷新左栏与智能视图 |

### 范围问答

| 屏 | 主要组件 | 必须状态 | 数据 / 动作 |
|---|---|---|---|
| 1 锁范围 | `ScopeBar`、`FilterChips`、`ChatComposer` | N > 0、N = 0、无 Key | 解析 item_ids；0 篇禁用输入 |
| 2 扩范围 | `ConfirmBar`、`CancelButton` | 待确认、已扩、已缩回 | 写范围快照；不静默扩 |
| 3 回答 | `MessageList`、`CitationChip`、`EvidenceCard` | 流式、完成、无证据、引用未定位、错误 | 检索 → 生成；挂 chunk / page |
| 4 复现 | `ConversationCard`、`RerunNotice` | 新鲜、过期、重跑中、只读 | 读 `scope_json`；重跑生成新版本 |

---

## 3. 交互约定

- 首页 `/` 聚焦顶栏搜索；起点页 `/` 聚焦关键词，关键词框 Enter 提交，IME 组合态不提交；提交后焦点到结果标题。`Esc` 收起侧滑 / 关闭弹层；`Cmd/Ctrl + Enter` 发送。
- 侧滑不锁滚动；只有破坏性动作（合并、删除、扩范围）才用确认弹层。
- 所有异步动作都有「进行中 / 失败 / 重试」三种可见状态。
- 所有空状态都带一个下一步动作，不只说「没有数据」。
- 引用点击 = 打开原文献并定位；定位失败只标「未定位」，不猜。
- 任何自动行为（AI 建议、自动合并、扩范围）都必须可撤销或需确认。
- 标签只有阅读器右侧栏一个写入口；详情面板与文献列表都不写 `item_tag`。

---

## 4. 开骨架的 P0 组件

先做这 10 个，其它都可以后补：

1. `AppShell` + `TopBar` + 三栏布局
2. `FacetGroup` / `FacetRow` / `SelectedChips`
3. `PaperCard` + 列表虚拟滚动
4. `DetailPane`（一页到底：摘要、单位 / 标签、元数据条、笔记；「问 AI」按需换成对话）
5. `PdfViewer` + `PageNav` + `ZoomControl` + `ReaderSidePanel`
6. `TagEditor` + `TagChip` + `QuickTags`（只在阅读器侧栏）
7. `ImportDialog` + `BatchSummary` + `QueueList`
8. `ScopeBar` + `MessageList` + `CitationChip`
9. `Toast` + `ConfirmDialog`
10. `Settings`（AI Key、根目录、备份）

P1：年份柱状图、智能视图、标签库合并、批量补全、索引进度。
P2：快捷键、主题、拖拽排序、导出。
