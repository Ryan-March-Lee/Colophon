# Colophon 检索起点页到文献工作区连续性重构计划

## Steps

- [x] 阶段 0：锁定现状、组件契约与验收基线
- [x] 阶段 1：建立共享设计 token 与基础组件
- [x] 阶段 2：分组卡片化并完成两页适配
- [x] 阶段 3：建立共享元素转场层，先完成搜索框交接
- [x] 阶段 4：完成分组卡片与已选标签的位置延续
- [x] 阶段 5：补齐回归测试、文档与发布验收

> 日期：2026-12-08
> 状态：阶段 0–5 已完成，发布验收通过
> 目标：将检索起点页到文献结果工作区的转场，从“视觉上相似的动画”重构为“共享组件、稳定身份、可测量位置延续”的交互。
> 工作量单位：人日；单个步骤控制在 0.5–1.5 人日，可独立提交和回归。

---

## 1. 调研结论与重构边界

### 1.1 当前实现

当前没有独立前端路由。检索起点页是 `#searchEntry`，文献工作区是 `#app`，文献列表是 `#app` 内的 `#papers`。两者共用 `/`，本质上是同一 URL 下的两个视图状态。

现状要点：

1. 顶栏、标签树数据、标签颜色工具和少量纯函数已经复用。
2. 搜索框、分组、标签选择器仍由两套模板和两套 CSS 渲染。
3. 起点页分组是通栏分组加三列标签；工作区分组是左侧 258px 栏中的纵向列表。
4. 已有手工 WAAPI 转场：关键词行飞向顶栏，标签区左移淡出，侧栏和列表普通入场。
5. 当前飞行的是“输入框 + 检索按钮”整行，而不是单独的搜索字段。
6. 分组没有按身份匹配，文献列表和相关分组通过 `innerHTML` 全量重建。
7. `docs/retrieval-model.md` 中关于 View Transition API 的描述已经与代码不一致。

### 1.2 核心判断

本重构不追求“两页使用同一份状态”，而是追求：

- 同一类组件使用同一套结构、视觉 token 和交互语义；
- 两页通过适配器表达各自的数据含义；
- 相同身份的元素在切换时具有可追踪的起点和终点；
- 动画只覆盖真正需要保持认知连续性的元素。

### 1.3 明确不做

- 不引入 React、Vue 或其他前端框架。
- 不引入 GSAP、Framer Motion 等动画库。
- 不使用 View Transition API 的整页快照。
- 不新增前端路由或改变 `#organize` 的行为。
- 不修改数据库、检索语义、标签计数口径或启动资格规则。
- 不把起点页临时草稿与工作区正式检索模型合并。
- 不为动画新增常驻的“已选标签托盘”。
- 不改动阅读器、详情抽屉、导入、分享与 AI 问答流程。

---

## 2. 目标架构与技术总原则

### 2.1 组件分层

```text
共享展示组件
  SearchField          搜索字段外壳、图标、占位符、焦点态
  TagOption            标签选项、计数、选中/排除状态
  TagChip              已选标签、可移除状态
  GroupCard            分组外框、组头、分组色、展开状态
  SelectedTags         已选标签容器

页面适配层
  EntryTagPicker       绝对计数、临时草稿、标签筛选、显示更多
  WorkspaceTagPicker   动态计数、正式筛选、AND/OR、展开/收起

转场层
  SharedTransitionLayer
  captureSharedRects
  pairSharedElements
  runSharedTransition
  finishSharedTransition
```

组件继续使用项目现有的原生 ES Modules、模板字符串和事件委托，不引入组件运行时。

### 2.2 数据语义必须保持分离

| 数据 | 起点页 | 工作区 |
|---|---|---|
| 标签计数 | 全部已打标文献中的绝对数量 | 当前筛选面下的剩余数量 |
| 选择状态 | 临时草稿 | 正式检索模型 |
| 关键词 | 提交时检索 | 实时检索 |
| 标签组合 | 固定 AND，可排除 | 支持 AND/OR，可排除 |
| 分组展开 | 标签名称筛选与显示更多 | 每组默认 4 项，可展开 |

共享组件只接收统一的视图模型，不自行判断计数口径。

### 2.3 稳定身份

身份只使用稳定 ID，不使用名称或 DOM 顺序：

```html
<span data-shared="search-field"></span>
<section data-shared="tag-group" data-shared-id="grp_123"></section>
<button data-shared="tag" data-shared-id="tag_123"></button>
```

`未分组` 使用检索内核已有的 `UNFILED` 标识。标签改名、合并、分组排序不得改变身份规则。每个源根和目标根内同一类型 + ID 必须唯一；`search-field` 不使用 ID，但每个根内必须恰好一个。ID 写入属性前必须转义，重复、缺失或目标不可见时跳过，不按名称或顺序补配。完整规则见 [`search-to-workspace-contracts.md`](search-to-workspace-contracts.md#7-data-shared-使用规范)。

### 2.4 转场技术决定

- 继续使用 Web Animations API。
- 新增一个 fixed、`pointer-events: none`、`aria-hidden` 的共享元素覆盖层。
- 只创建需要移动组件的纯展示副本，不复制整页、真实表单控件或第二份可交互表单。副本移除 `id`、`data-act`、`tabindex` 和事件绑定；即使是 TagChip 的按钮源，也转换为 `div` / `span` 副本。
- 起点页表面在退场时保持不透明，避免两页正文重叠。
- 共享元素覆盖在两层之上，因此不会被起点页的不透明表面遮住。
- 分组卡片移动时只动画外框；内部文字不参与缩放，单独淡入淡出。
- **阶段 0 现状**：reduced-motion 当前为 90ms + 110ms 的纯透明度动画，不是直接切换；证据见 [`search-to-workspace-baseline.md`](search-to-workspace-baseline.md#3-当前转场时序)。
- **重构目标**：`prefers-reduced-motion: reduce` 时直接切换，不做位移动画。
- 动画结束、取消或异常时都必须清理覆盖层、内联样式和 `inert` 状态。

### 2.5 建议 token

在现有 `web/styles/base.css` 中补充有限的设计 token，不重做整套设计系统：

```css
--radius-control: 7px;
--radius-card: 12px;
--space-1: 4px;
--space-2: 8px;
--space-3: 12px;
--space-4: 16px;
--motion-fast: 120ms;
--motion-base: 200ms;
--motion-shared: 280ms;
--ease-out-soft: cubic-bezier(.22, .8, .28, 1);
```

旧值分阶段替换，不要求一次清理全部硬编码。

---

## 阶段 0：锁定现状、组件契约与验收基线

> 已完成（2026-12-08）：[现状与验收基线](search-to-workspace-baseline.md)、[共享组件与身份契约](search-to-workspace-contracts.md)。未修改运行时代码。

### 0.1 固定当前行为与视觉基线

**工作量**：0.5 人日

**执行策略**

1. 使用临时书库分别截图：起点页、转场中间帧、文献工作区。
2. 记录 1440、960、620、320px 下的搜索框和分组尺寸。
3. 运行现有入口、检索和整理相关测试，记录基线。
4. 把文档中已经过时的描述列入待修正清单。

**技术决定**

- 截图和尺寸数据作为验收参考，不作为像素级快照强制标准。
- 本步骤不修改业务代码。

**改动范围**

- 测试夹具或临时截图，不进入运行时代码。
- 在 `docs/retrieval-model.md` 标记需要同步的段落。

**验收标准**

- 能复现当前入口到工作区的完整流程。
- 明确当前转场总时长、搜索字段尺寸和分组布局。
- 已有测试基线可重复执行。

### 0.2 定义共享组件契约与身份规则

**工作量**：0.5–1 人日

**执行策略**

1. 为 `SearchField`、`TagOption`、`TagChip`、`GroupCard` 写出最小属性契约。
2. 定义两种分组视图模型：`entry` 与 `workspace`。
3. 定义 `data-shared` 与 `data-shared-id` 的使用规范。
4. 明确哪些元素允许进入共享转场层。

**技术决定**

- 组件 API 使用普通对象参数，不引入类组件或响应式系统。
- 计数口径由适配器提供，组件只展示。
- 标签和分组身份必须来自 ID。
- 搜索字段的提交按钮不属于共享移动外壳。

**建议契约**

```js
SearchField({
  id,
  value,
  placeholder,
  variant,       // 'hero' | 'compact'
  describedBy,
  autoFocus
})

GroupCard({
  group,         // id, name, color, tags
  layout,        // 'wide' | 'compact'
  countMode,     // 'absolute' | 'contextual'
  expanded,
  visibleLimit,
  selectionFor,  // (tagId) => 'include' | 'exclude' | null
  countFor       // (tagId) => number
})
```

**验收标准**

- 两页分别能用自己的数据填充同一套组件契约。
- 文档明确禁止用标签名作为转场身份。
- 提交按钮、标签计数、展开按钮的归属清晰。

---

## 阶段 1：建立共享设计 token 与基础组件

### 1.1 补充 token 并统一基础字段样式

**工作量**：0.5 人日

**执行策略**

1. 在 `web/styles/base.css` 增加圆角、间距和 motion token。
2. 将搜索字段、标签选项、分组卡片将用到的颜色和焦点态收敛为共享规则。
3. 先在新组件中使用，再小批量替换旧规则。

**技术决定**

- 不全局替换所有历史数值，避免大面积视觉回归。
- 保留 `--paper-surface`、`--rail`、`--panel` 等现有表面色。
- 动效 token 只描述时长与缓动，不封装复杂动画。

**改动范围**

- `web/styles/base.css`
- 后续新增的共享组件 CSS

**验收标准**

- 浅色与深色主题下 token 均能正确解析。
- 新组件不依赖起点页或工作区专属选择器。
- 现有页面没有明显视觉变化。

### 1.2 实现共享 SearchField

**工作量**：1 人日

**执行策略**

1. 新增 `web/ui/search-field.mjs` 与对应 CSS。
2. 提供 `hero` 和 `compact` 两个变体。
3. 将字段外壳、图标、输入框和说明文字拆开，提交按钮由页面自行插入。
4. 先接入起点页，再接入顶栏。

**技术决定**

- 使用相同渲染函数生成两页字段，但保留两个输入实例，避免破坏表单提交和事件边界。
- `data-shared="search-field"` 标记字段外壳，不标记提交按钮。
- 起点页与顶栏的占位符、字号和高度通过变体属性控制。
- 继续使用事件委托，不绑定两套重复的输入逻辑。

**改动范围**

- `web/ui/search-field.mjs`
- `web/ui/search-field.css`
- `web/features/search/entry.mjs`
- `web/index.html` 或顶栏渲染模块
- `web/features/search/workspace.mjs`

**验收标准**

- 两页搜索框的结构、焦点态和图标一致。
- 起点页 Enter 提交、IME 组合态、`/` 快捷键行为不变。
- 顶栏实时检索行为不变。
- 视觉上允许 `hero` 更高、更宽，但组件内部间距比例一致。

### 1.3 实现共享 TagOption 与 TagChip

**工作量**：1 人日

**执行策略**

1. 抽取标签名称、计数、颜色、选中态和排除态的展示结构。
2. 起点页标签选项与工作区标签选项使用同一基础组件。
3. 已选标签托盘使用 `TagChip`。
4. 保留页面级事件名，通过适配器映射到各自动作。

**技术决定**

- `TagOption` 只负责展示，不直接调用检索模型。
- `data-shared="tag"` 与 `data-shared-id` 用于后续已选标签转场。
- 排除按钮是否显示由变体属性决定，不复制整套按钮。
- 标签颜色继续使用现有 `tagColor()`。

**改动范围**

- `web/ui/tag-option.mjs`
- `web/ui/tag-chip.mjs`
- 对应 CSS
- 起点页与工作区的标签渲染函数

**验收标准**

- 两页标签的选中、悬停、排除和禁用状态一致。
- 标签计数仍分别使用绝对值和上下文值。
- 标签定义提示、颜色与无障碍标签不丢失。

> 已完成（2026-12-08）：共享 token、SearchField、TagOption 与 TagChip 已接入两页；起点页保留常驻已选托盘，工作区不新增托盘。组件接收原始视图模型并在输出 HTML 时统一转义；派生元素 ID 只转义一次。单元测试、静态构建与 Chromium 浏览器回归通过。

---

## 阶段 2：分组卡片化并完成两页适配

### 2.1 实现共享 GroupCard

**工作量**：1 人日

**执行策略**

1. 新增 `web/ui/group-card.mjs` 与 CSS。
2. 统一组头、分组色条、计数区、展开按钮和空状态。
3. 提供 `wide` 与 `compact` 两个布局变体。
4. 卡片内部只接受标签视图模型，不直接读取 library store。

**技术决定**

- 两页共享卡片外框和组头，不共享内部标签网格密度。
- `wide` 使用 3/2/1 列响应式网格；`compact` 使用单列。
- `compact` 默认展示 4 个标签，更多标签通过展开按钮显示。
- 分组颜色通过 `--gc` 传入，卡片不自行推断。
- `data-shared="tag-group"` 标记卡片外壳。

**验收标准**

- 同一分组在两种布局下具有一致的组头、颜色和识别方式。
- 卡片不依赖 `#searchEntry` 或 `#sidebar` 选择器。
- 空分组、未分组、超长组名均有稳定布局。

> 已完成（2026-12-08）：新增共享 `GroupCard` 与 CSS，提供 `wide` / `compact`、分组色、计数区、展开/收起、空状态与稳定身份；组件测试通过。尚未接入起点页或工作区，由 2.2、2.3 完成。

### 2.2 起点页接入 GroupCard

**工作量**：1 人日

**执行策略**

1. 将 `entryTagData()` 转换为 `GroupCard` 视图模型。
2. 用 `GroupCard` 替换 `.entry-tag-group` 的渲染。
3. 保留标签名称筛选、已选托盘、显示更多和独立滚动。
4. 将旧的 `.entry-tag-*` 样式迁移到共享组件或页面适配层。

**技术决定**

- 起点页继续使用绝对计数，不复用工作区动态计数。
- 卡片之间的间距使用 token，不再依赖分隔线堆叠。
- 标签筛选只改变卡片内部选项，不改变分组身份。
- 已选标签托盘保留在卡片区之外。

**验收标准**

- 起点页分组呈现为明确卡片。
- 标签筛选、计数、排除、显示更多行为与当前一致。
- 重绘后焦点、光标和滚动位置保持。
- 320px 下卡片不产生横向溢出。

> 已完成（2026-12-08）：起点页已通过适配层接入 `GroupCard`，保留绝对计数、名称筛选、临时草稿托盘、全局显示配额与独立滚动；旧分组模板和分隔线样式已清理，标签动作与焦点身份仍由页面拥有。适配层统一通过 `tagColor(group)` 解析并校验分组色，未分组保持警告色。组件/入口单元测试、静态构建与 Chromium 浏览器回归通过。

### 2.3 工作区接入紧凑 GroupCard

**工作量**：1–1.5 人日

**执行策略**

1. 将 `renderTagGroup()` 改为使用共享 `GroupCard`。
2. 保留工作区动态计数、AND/OR、排除和展开状态。
3. 将分组卡片放入左侧栏，维持 258px 主宽度。
4. 清理 `workspace.css` 中仅用于旧分组的覆盖规则。

**技术决定**

- 工作区使用 `compact` 变体，不把起点页大卡片直接压缩。
- 默认展示 4 个标签；已展开状态继续保存在现有 `expandedGroups` 中。
- 元数据筛选、年份、星标、作者、单位和期刊保持原位。
- 不为动画新增常驻已选标签托盘。

**验收标准**

- 工作区分组具有卡片外框，但信息密度仍适合侧栏。
- 检索计数、展开/收起、AND/OR 和排除行为不变。
- 左侧栏滚动与详情抽屉布局不受影响。
- 960px 以下侧栏抽屉行为不变。

> 已完成（2026-12-08）：工作区已通过适配层接入共享紧凑 `GroupCard`，保留上下文动态计数、AND/OR、排除、组脚与 `expandedGroups` 展开状态；侧栏继续维持 258px 主宽度。旧 `.query-group` / `.qg-*` 模板与覆盖样式已清理，标签切换后的焦点/滚动恢复及基线测量改用共享卡片选择器。组件/检索单元测试、静态构建、标签顺序与展开浏览器回归，以及 1440/960/620/320px 基线测量通过。

> 阶段 2 收尾验证：起点页自定义组色、非法颜色回退与未分组警告色已补回归；阶段 7 Chromium 回归和四种宽度基线测量通过。额外运行阶段 3 全量回归时，分组相关用例通过，但既有 `check_organize_empty_states` 在第二次刷新后等待不可见的 `#queue-review` 超时；该路径不渲染 GroupCard，留作独立回归问题处理。

---

## 阶段 3：建立共享元素转场层，先完成搜索框交接

### 3.1 实现 SharedTransitionLayer 与测量工具

**工作量**：1–1.5 人日

**执行策略**

1. 新增 `web/ui/shared-transition.mjs`。
2. 实现共享元素覆盖层、矩形测量、元素配对和统一清理逻辑。
3. 提供搜索字段使用的简单位移动画。
4. 所有动画完成后恢复目标元素可见性和焦点。

**技术决定**

- 覆盖层位于起点页与工作区之上，`pointer-events: none`，不参与表单和 Tab 顺序。
- 只克隆组件外壳；搜索字段克隆不包含提交按钮。
- 克隆节点复制必要的计算样式，避免依赖原页面作用域选择器。
- 使用 `AbortController` 或等价取消标记处理重复提交和异常。
- 不读取整页快照，不使用 View Transition API。

**建议接口**

```js
startSharedTransition({
  sourceRoot,
  targetRoot,
  sourceSelector,
  targetSelector,
  reducedMotion
})

captureSharedRects(root)
pairSharedElements(sourceRects, targetRects)
finishSharedTransition()
```

**验收标准**

- 覆盖层不会拦截点击、输入或键盘焦点。
- 动画取消后没有残留节点、内联样式或 `inert`。
- 重复提交不会创建多个覆盖层。
- reduced-motion 下不创建位移动画。

> 已完成（2026-12-08）：新增 `web/ui/shared-transition.mjs`，提供共享矩形测量、稳定身份严格配对、非交互覆盖层、搜索字段 FLIP 简单位移动画、重复调用合并、外部/手动取消及统一清理；reduced-motion 直接交接焦点，不创建覆盖层。真实字段的 `style` 与根节点原有 `inert` 状态均按原值恢复，克隆不保留表单控件、ID、动作、名称或 Tab 顺序。新增 5 项 Node 单元测试和独立 Chromium 验证脚本并全部通过；起点页提交链路已由 3.2 接入。

### 3.2 将搜索字段接入共享转场

**工作量**：1 人日

**执行策略**

1. 在起点页提交链路中，先应用检索条件并渲染工作区。
2. 测量起点页字段外壳和顶栏字段外壳。
3. 隐藏两份真实字段，由覆盖层中的字段外壳从起点移动到顶栏。
4. 标题、说明、检索按钮先淡出；字段落地后显示顶栏字段并聚焦结果标题。

**技术决定**

- 只移动搜索字段，不移动检索按钮。
- 字段值在交接过程中保留，落地后由顶栏输入框接管。
- 源字段和目标字段在动画期间都不可交互，整个工作区保持 `inert`。
- 字段落地与页面硬切允许重叠，但正文不交叉淡入。
- 总时长目标为 250–350ms。

**改动范围**

- `web/ui/shared-transition.mjs`
- `web/ui/search-field.mjs`
- `web/features/search/entry.mjs`
- `web/app.mjs` 中的交接回调

**验收标准**

- 搜索字段明显从页面中央移动到顶栏。
- 检索按钮不一起缩入顶栏。
- 字段值、焦点和结果标题焦点正确。
- IME 组合态不会误提交。
- 中断动画后仍能进入正确的工作区。

> 已完成（2026-12-08，含审查收尾）：起点页提交后先渲染并同步工作区检索条件，再以 `data-shared="search-field"` 严格配对起点页与顶栏字段。共享覆盖层仅移动字段外壳，按实测矩形插值宽高而非缩放文字，同时插值字号、内边距、圆角并交叉淡化快捷键提示；长关键词保留输入框横向滚动位置。两份真实字段在动画期间隐藏，起点页、顶栏和工作区保持不可交互。检索按钮独立左移淡出，不参与飞行；字段 280ms 落地后清场并聚焦 `#resultsTitle`，侧栏与列表在 320ms 内完成，正文保持不透明硬切。`web/app.mjs` 现有 `enterWorkspace` / `syncTopbar` 回调已完成渲染与值同步，无需改动。reduced-motion 已改为直接切换，不创建动画或覆盖层。共享层可见性检查覆盖祖先样式与滚动裁剪，取消、跳过、失败使用不同状态；相同请求合并，不同请求跳过。Node 全量 238 项、Python 190 项、独立共享层 Chromium 回归、phase 7 真实提交/IME/取消/reduced-motion/焦点回归，以及 1440/960/620/320px 中间帧采集均通过；静态构建 88 个文件且 check 通过。同步修正资源数量测试（共享组件样式由 14 个引用增至 18 个）。

---

## 阶段 4：完成分组卡片与已选标签的位置延续

### 4.1 建立分组卡片的身份捕获与配对

**工作量**：0.5–1 人日

**执行策略**

1. 在渲染工作区前捕获起点页可见分组卡片的矩形。
2. 工作区渲染后按 `groupId` 查找目标卡片。
3. 过滤滚动容器外、被裁剪、目标不存在或数量超限的元素。
4. 为每组保存源矩形、目标矩形和可见性状态。

**技术决定**

- 只配对起点页当前可见、且工作区实际渲染的分组。
- 最多同时动画 6 个常规分组；未分组可额外保留 1 个。
- 分组名称不参与配对。
- 工作区渲染期间暂停会触发全量列表刷新的后台回调，避免目标矩形失效。
- 不为这一步引入完整 keyed diff；矩形捕获足以覆盖一次性入口交接。

**验收标准**

- 分组顺序变化后仍能正确配对。
- 滚动容器外的分组不会飞入屏幕。
- 目标分组不存在时安全回退为普通淡出。
- 超量分组不会造成动画拥堵。

> 已完成（2026-12-08）：新增 `GROUP_CARD_SELECTOR` 与 `pairGroupTransitions()`，复用稳定 ID 严格配对和祖先裁剪可见性检查；最多选择 6 个常规分组，未分组可额外选择 1 个，缺失、隐藏或重复目标不占用配额。`transitionEntryToWorkspace()` 已在工作区渲染前捕获起点页分组矩形、渲染后查找目标，并通过返回值保存配对及双方矩形、可见性状态；reduced-motion 不测量。转场期间起点页的后台重绘与工作区全量列表刷新均延后到交接结束，避免目标矩形失效。新增分组配额、顺序变化、裁剪、交接时序及失败回退回归；Node 全量 241 项、独立 Chromium 共享层/分组捕获回归、phase 7 真实提交浏览器回归及静态构建 88 文件 check 全部通过。本步仅建立捕获与配对，不引入飞行动画。

### 4.2 实现 GroupCard 的 FLIP 转场

**工作量**：1–1.5 人日

**执行策略**

1. 在共享覆盖层中创建源卡片外壳的展示副本，并按目标内容构建独立内容节点。
2. 将外壳定位到源卡片矩形，再平移并插值宽高到目标矩形。
3. 卡片内部内容在外框主要运动期间隐藏，最后 30% 淡入。
4. 未配对分组继续使用短距离淡出，已配对分组不再整体左移。
5. 覆盖层落地后移除克隆并显示真实目标卡片。

**技术决定**

- 使用 transform 完成平移，并插值覆盖层克隆的宽高；不缩放外框，避免落地尺寸跳变。
- 卡片文字不随外框缩放；内部内容是覆盖层中的独立兄弟节点，按目标 content-box 定位并使用独立透明度动画。
- 源卡片与目标卡片不同时显示完整文字，避免重影。
- 起点页表面保持不透明，共享卡片外壳位于覆盖层。
- 文献列表继续使用现有入场动画，不参与分组配对。

**验收标准**

- 用户能看到分组卡片从中央区域移动到左侧栏。
- 卡片移动过程中文字不扭曲、不重影。
- 目标卡片落地后组头、计数和标签状态正确。
- 未配对分组自然淡出，没有明显跳变。

> 已完成（2026-12-08，含审查收尾）：共享转场层复用同一非交互覆盖层，将 4.1 配对的分组卡片外壳从起点页矩形以 transform 平移并插值宽高到侧栏目标矩形，不使用 scale；目标组头、计数和标签内容位于覆盖层中的独立兄弟节点，按目标 content-box 定位，前 70% 完全隐藏、后 30% 淡入，不受外框 transform 缩放。真实源/目标卡片同步隐藏，落地或取消后恢复原样式、可见性与 inert；未配对分组仍由标签区域短距离左移淡出，文献列表入场保持不变。审查修复了外框保留源尺寸、内容祖先缩放、内容盒错位与克隆继承 hidden 的问题。Chromium 回归新增 0/50/75/100% 几何采样，断言落地外框与标题边界贴合真实目标；Node 全量、真实起点页提交/IME/reduced-motion/焦点与多宽度 Phase 7 回归、静态构建 88 文件及 check 通过。

### 4.3 实现已选标签的位置延续

**工作量**：1 人日

**执行策略**

1. 捕获起点页已选标签托盘的标签芯片。
2. 按标签 ID 查找工作区中对应的 `TagOption`。
3. 将芯片外壳移动到目标标签选项位置。
4. 若目标标签因分组折叠而不可见，则在交接前展开对应分组。
5. 落地后恢复真实选项的选中或排除状态。

**技术决定**

- 同时支持包含与排除标签。
- 只动画当前托盘可见的已选标签，最多 8 个；其余普通淡出。
- 目标组展开状态在落地后保留，确保用户能看到刚选中的标签。
- 标签选项的计数在移动过程中不闪烁，内容淡入后再显示；源/目标内容层分别使用自身 content-box，保持起止文字位置稳定。
- 展示副本不继承真实节点的 `visibility: hidden`；计数使用 flex 末端对齐，不复制目标当前宽度产生的 used margin。
- 标签 ID 失效时直接跳过，不猜测名称匹配。

**验收标准**

- 已选标签能移动到工作区对应位置。
- 排除标签仍显示排除语义。
- 折叠分组中的已选标签不会消失。
- 大量已选标签不会导致转场时间线性增长。

> 已完成（2026-12-08，含审查收尾）：起点页仅捕获托盘内可见的 TagChip，按稳定标签 ID 与工作区 TagOption 严格配对，最多同时动画 8 个，其余芯片随托盘普通淡出。目标分组在渲染前展开并保留展开状态，首个已选目标在交接测量前滚入侧栏可视区；包含与排除标签均落地到真实选项的选中/排除状态。芯片外壳以位移和宽高插值移动，前半段显示源芯片文字，后半段交叉淡化到目标名称与上下文计数，文字不缩放；源/目标内容层分别使用自身 content-box，克隆节点强制可见，计数保持末端对齐。目标分组副本中对应的选项保持隐藏，避免重影与计数闪烁。无效、缺失、重复、裁剪或不可见目标直接跳过。工作区预览上限与转场配额统一引用 `GROUP_PREVIEW_LIMIT`。新增标签配对配额、托盘捕获时序、排除语义、延迟计数、分组去重、内容可见性、起止文字几何与清理回归；Phase 7 增加 7 个以上常规组及未分组的真实入口用例，验证展开状态与最终几何。Node 全量、Python 全量、独立 Chromium 共享层回归、Phase 7 真实入口提交/IME/取消/reduced-motion/焦点与多宽度回归通过，静态构建 88 文件。

---

## 阶段 5：补齐回归测试、文档与发布验收

### 5.1 完善响应式、主题与 reduced-motion 验收

**工作量**：1 人日

**执行策略**

1. 在 1440、960、620、320px 下检查两页卡片与搜索字段。
2. 验证浅色、深色主题下的共享元素颜色。
3. 验证 reduced-motion 下直接切换且焦点正确。
4. 检查 Windows WebView2 与实际 Edge/Chromium 的差异。

**技术决定**

- 共享元素覆盖层使用计算样式或继承主题变量，不写死纸面色。
- reduced-motion 使用直接切换，不保留空间位移。
- 窄屏下工作区侧栏可能处于抽屉状态；此时分组不做跨屏飞行动画，改为淡出/淡入。

**验收标准**

- 所有目标宽度无横向溢出。
- 深色主题下没有浅色卡片残影。
- reduced-motion 下无缩放、平移和视差。
- WebView2 中动画完成状态与浏览器一致。

> 已完成（2026-12-08，含审查收尾）：新增 `tests/phase5_workspace_acceptance.py`，在真实起点页提交链路中覆盖两页卡片与搜索字段的 1440/960/620/320px、浅色/深色、普通动画与 reduced-motion 共 16 个组合。脚本冻结 WAAPI 首帧核对字段、分组与已选标签克隆颜色，随后恢复播放并等待真实 `finished` 自然完成，不强制 `finish()`；深色用例同时选择包含/排除标签，检查外壳、边框、阴影与文字对比度，并以主题 token 提高深色已选标签文字亮度。断言 960px 及以下关闭抽屉不生成跨屏分组克隆；reduced-motion 下不调用 `Element.animate`、不创建覆盖层、无有意义空间动画且焦点落到 `#resultsTitle`，允许既有 `.01ms` 非空间 CSS 微过渡。Edge/Chromium（Edg/158.0.4370.45）与真实 WebView2 Runtime（Edg/158.0.4370.61，隔离 pywebview EdgeChromium 宿主）均 16/16 通过，报告见 [`search-to-workspace-acceptance-edge.json`](search-to-workspace-acceptance-edge.json) 和 [`search-to-workspace-acceptance-webview2.json`](search-to-workspace-acceptance-webview2.json)。报告自动记录源码 commit、dirty 状态、源码 diff 哈希、脚本哈希、API revision、执行时间、命令、环境、实际浏览器与 viewport 模式；失败时继续执行剩余用例并写出失败报告。WebView2 的原生窗口固定为 1280×900，四种宽度通过 CDP viewport 模拟，不冒充原生窗口缩放或已安装 Colophon.exe 的端到端验收。Phase 7、Node 252 项、Python 190 项与静态构建 check 通过；Phase 6 独立运行发现的“消费启动入口后重载，`#app` 保持 hidden”问题已在 5.3 修复，并补充页面可见性断言后重跑通过。

### 5.2 补齐自动化测试与异常路径

**工作量**：1–1.5 人日

**执行策略**

1. 为共享组件增加纯函数或 DOM 渲染测试。
2. 扩展入口浏览器测试，覆盖共享元素身份、动画中断和重复提交。
3. 验证标签改名、分组排序、未分组、空组和大量分组。
4. 验证后台刷新、离线重连和焦点恢复。

**技术决定**

- 组件测试关注结构、状态和身份，不关注具体缓动曲线。
- 浏览器测试关注最终 DOM、焦点、`inert` 和覆盖层清理。
- 动画测试使用可控时钟或缩短时长，不依赖不稳定的中间帧像素。
- 现有检索与整理测试必须继续通过。

**验收标准**

- 动画取消、异常和重复提交均能恢复到正确页面。
- 标签改名后转场仍按 ID 正确配对。
- 无分组、单分组、超量分组均有明确回退。
- Python、Node 与浏览器回归全部通过。

> 已完成（2026-12-08）：共享组件与配对纯函数测试补充了改名后稳定 ID、分组重排、零/单/超量分组、无效几何与畸形捕获数据的明确回退；入口控制器测试覆盖动画退出期间后台刷新延后、失败后刷新、DOM submit/Enter 重复提交、准备异常、草稿与焦点恢复及重试。修复成功转场重复调用 `afterTransition` 导致解锁钩子执行两次的问题，并修复 WAAPI 动画在创建后、登记前立即取消时 `finished` 可能永久 pending 的竞态；取消 idle 动画后统一清理覆盖层、恢复可见性/`inert` 并完成焦点交接。Phase 7 真实入口浏览器回归新增标签改名、空 filed 组、单未分组、无分组整理回退、重复提交、WAAPI 取消、动画抛错后恢复与重试，并在提交前采集入口可见分组与托盘标签身份，断言大量分组场景的克隆只来自可见源集合、遵守 6+1 预算且标签克隆只来自已选集合，继续验证覆盖层清理、`inert` 与结果标题焦点。Node 252 项、Python 190 项、独立 Chromium 共享层/分组/标签回归、API 类型检查与静态构建 88 文件 check 通过。

### 5.3 更新文档、清理旧样式并发布验收

**工作量**：0.5–1 人日

**执行策略**

1. 更新 `docs/retrieval-model.md` 的转场描述。
2. 更新 `docs/ui-inventory.md` 的共享组件清单。
3. 清理只有旧实现使用的 CSS 选择器。
4. 执行完整构建与静态资源检查。
5. 按小步提交整理变更，确保每一步可独立回退。

**技术决定**

- 文档以最终代码为准，不再保留 View Transition API 的旧描述。
- 旧样式只在确认无引用后删除，不做大规模格式化。
- 发布前不改变 API revision，不新增后端契约。

**验收标准**

- 文档与实际实现一致。
- 无孤立的选择器和重复搜索框样式。
- `npm run check:api`、`npm run build:web`、`npm run check:web` 通过。
- 现有 Python、Node、Playwright 回归通过。

> 已完成（2026-12-08）：`docs/retrieval-model.md` 同步字段、分组卡片与已选标签的稳定 ID 配对、280/320ms 时序、6+1/8 转场预算、窄屏回退和中断清理约定；`docs/ui-inventory.md` 更新 `SearchField`、`TagOption`、`TagChip`、`GroupCard`、`SharedTransitionLayer` 清单及实际断点。清理 `web/styles/base.css` 中 2 项重复字段默认值、1 组被组件样式完整覆盖的分组外壳规则，以及 `.count b`、`.paper-meta .tag`、`.paper-meta-more .tag` 3 处无引用旧列表样式；未改动仍有引用的高级筛选、阅读器与标签样式。发布回归修复已消费启动资格后刷新 `#app` 仍隐藏的问题，并修正 Phase 2 过时的 transfer 模块清单。`npm.cmd run check:api`、`npm.cmd run build:web`、`npm.cmd run check:web` 通过（88 个静态文件）；Node 252 项、Python 190 项、独立 Chromium 共享层/分组/标签回归、Phase 2–7 Edge/Chromium 浏览器回归全部通过。审查收尾进一步修复 reduced-motion 验收对 `.01ms` CSS 微过渡的误判，普通动画改由恢复播放后的真实 `finished` 完成交接；深色主题新增 `--tag-ink` 主题 token，提高已选标签文字对比度。失败安全的报告写入与 commit 级溯源、浏览器模式派生、WebView2 CDP viewport 声明、深色包含/排除标签颜色/对比度断言，以及 Phase 7 可见源身份与标签克隆子集断言均已补齐。最终 CSS 清理后，Edge/Chromium 与隔离 WebView2 Runtime 的 16 组响应式/主题/reduced-motion 验收均再次通过，报告见 [`search-to-workspace-acceptance-edge.json`](search-to-workspace-acceptance-edge.json) 和 [`search-to-workspace-acceptance-webview2.json`](search-to-workspace-acceptance-webview2.json)。未修改 API revision；未安装 Colophon.exe，WebView2 结果仍代表同一前端与真实 Runtime，不冒充已安装桌面包验收。

---

## 3. 关键文件改造地图

| 文件 | 主要职责 | 预计改动 |
|---|---|---|
| `web/styles/base.css` | 共享 token、基础字段和标签样式 | 小 |
| `web/features/search/entry.css` | 起点页布局与页面适配样式 | 中 |
| `web/workspace.css` | 工作区侧栏与紧凑分组卡片 | 中 |
| `web/features/search/entry.mjs` | 起点页视图、提交与转场编排 | 中 |
| `web/features/search/workspace.mjs` | 工作区分组与列表渲染 | 中 |
| `web/app.mjs` | 启动交接、焦点与后台刷新协调 | 小 |
| `web/ui/search-field.mjs` | 共享搜索字段 | 新增 |
| `web/ui/tag-option.mjs` | 共享标签选项 | 新增 |
| `web/ui/tag-chip.mjs` | 共享已选标签芯片 | 新增 |
| `web/ui/group-card.mjs` | 共享分组卡片 | 新增 |
| `web/ui/shared-transition.mjs` | 共享元素测量、配对、动画与清理 | 新增 |
| `tests/phase7_search_entry_browser.py` | 入口转场浏览器回归 | 中 |
| `tests/phase5_workspace_acceptance.py` | 响应式、主题、reduced-motion 与 WebView2 验收 | 新增 |
| `docs/retrieval-model.md` | 检索与转场约定 | 小 |
| `docs/ui-inventory.md` | 组件与状态清单 | 小 |

---

## 4. 风险与控制

| 风险 | 控制方式 |
|---|---|
| 两页计数语义被强行统一 | 适配器提供计数，组件不持有业务语义 |
| 分组卡片在窄栏中过于拥挤 | 使用 `compact` 变体，默认 4 项，保留展开 |
| 共享元素被不透明起点页遮挡 | 使用独立覆盖层，只克隆组件外壳 |
| 文字随卡片缩放而变形 | 外框与内容分离，内容只做透明度动画 |
| `innerHTML` 重建导致目标矩形失效 | 先渲染目标、再测量；转场期间暂停全量刷新 |
| 大量分组造成动画过载 | 限制配对数量，其余普通淡出 |
| 动画中断后页面不可用 | 统一 `finally` 清理，恢复 `inert`、焦点和可见性 |
| WebView2 与浏览器行为不一致 | 两套环境都执行浏览器回归 |
| 旧样式误删导致其他页面回归 | 先确认引用，再小步删除 |
| 文档再次落后于实现 | 在最后一个步骤集中更新，并把文档检查纳入验收 |

---

## 5. 推荐提交拆分

每个提交对应一个小步骤，避免把组件抽取、卡片化和动画一次性混在一起：

1. `chore(ui): record search-to-workspace baseline`
2. `docs(ui): define shared component and motion contracts`
3. `style(ui): add spacing radius and motion tokens`
4. `refactor(ui): add shared search field`
5. `refactor(ui): add shared tag option and chip`
6. `refactor(ui): add shared group card`
7. `refactor(search): use group cards on entry page`
8. `refactor(search): use compact group cards in workspace`
9. `refactor(ui): add shared transition layer`
10. `feat(search): hand off search field with shared motion`
11. `feat(search): pair group cards by stable id`
12. `feat(search): animate group card relocation`
13. `feat(search): animate selected tag handoff`
14. `test(ui): cover responsive theme and reduced motion`
15. `test(search): cover transition interruption and focus`
16. `docs(ui): update continuity architecture and inventory`

---

## 6. 完成定义

- 起点页与工作区的搜索字段、标签选项和分组卡片使用共享组件。
- 两页分组均卡片化，但保留适合各自布局的密度。
- 搜索字段从起点页移动到顶栏，提交按钮不参与移动。
- 可见分组卡片按稳定 ID 移动到工作区侧栏。
- 已选标签按 ID 移动到工作区对应选项，排除语义保持。
- 转场过程中没有正文重影、文字缩放或重复可交互元素。
- reduced-motion、动画中断、重复提交、后台刷新和焦点交接均有明确行为。
- 不引入框架、动画库、View Transition 快照或后端改动。
- 文档、测试与构建全部通过。
