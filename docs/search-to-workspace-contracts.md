# 检索起点页 → 文献工作区：共享组件与身份契约

> 日期：2026-12-08  
> 阶段：0.2（2026-12-08 同步阶段 4 实现）
> 状态：实施契约，阶段 1–4 按此实现。SearchField、TagOption、TagChip 与 GroupCard 已抽取并接入两页；共享转场层、测量工具、搜索字段、分组卡片与已选标签交接已完成。

## 1. 总原则

- 使用项目现有原生 ES Modules、模板字符串与事件委托，不引入类组件、框架或响应式运行时。
- 组件 API 是普通对象参数；展示组件返回 HTML 字符串，由页面适配层插入 DOM。
- 组件只消费视图模型，不读取 library store、不请求 API、不直接修改检索模型。
- 计数口径、草稿/正式状态、AND/OR、展开策略均由适配层负责。
- 交互通过页面级 `data-act` 事件委托映射到各自动作；组件不直接调用检索模型。
- 转场身份只使用稳定 ID，**禁止使用标签名、分组名、DOM 顺序或索引作为身份**。
- 适配层向组件传递原始视图模型，不预先 HTML 转义；展示组件在写入 HTML 属性或文本时使用现有 `escapeHTML` 统一转义。稳定 ID 同样必须属性转义，派生元素 ID（如 `tag-toggle-${id}`）也只转义一次。`attributes` / `excludeAttributes` 是可信的页面适配 markup，由适配层自行保证安全，不接收数据模型原文。

## 2. 共享视图模型

```js
TagVM = {
  id,          // string，稳定标签 ID，必填
  name,        // string，仅展示
  count,       // number，非负；由适配器按当前页面口径计算
  definition,  // string，可选；用于标签定义提示
  disabled     // boolean，可选；展示禁用态，不由组件推断业务原因
}

GroupVM = {
  id,          // string，稳定分组 ID；未分组为检索内核的 UNFILED
  name,        // string，仅展示
  color,       // string，已由 tagColor() 解析的 CSS 颜色值
  tags,        // TagVM[]，顺序由适配器决定，身份不依赖顺序
  foot,        // string | number，可选；工作区当前筛选组脚
  isUnfiled    // boolean，可选；由 id === UNFILED 派生，展示「整理」标记
}
```

### 两种分组适配视图

| 字段 | `entry` | `workspace` |
|---|---|---|
| `countMode` | `absolute` | `contextual` |
| 计数来源 | 全部已打标文献，排除待补全；不随草稿变化 | 当前整理范围与其他筛选条件下的剩余数量 |
| 选择状态 | 临时草稿 `tagIds` / `excludeTagIds` | 正式检索模型 `tagQuery` |
| 组合逻辑 | 固定 AND，可排除 | AND / OR，可排除 |
| `layout` | `wide` | `compact` |
| 默认标签数 | 页面全局上限 80，可显示更多 | 每组 4，可展开/收起 |
| 名称筛选 | 仅过滤卡片内部标签，不改组身份 | 无 |
| 常规组数量 | 全部有标签的组 | 默认最多 6 个，可更多；未分组固定末尾 |
| 已选托盘 | 卡片外常驻托盘 | 不新增常驻托盘 |

空组规则：起点页不显示无标签常规组；工作区沿用当前规则。`未分组` 是虚拟组，不查数据库组行，不改名、不删除。

## 3. SearchField

```js
SearchField({
  id,                    // string，输入框 DOM id，两页分别唯一
  value,                 // string，原始值；组件统一转义
  placeholder,           // string，原始值
  variant,               // 'hero' | 'compact'
  describedBy,           // string | undefined
  autoFocus,             // boolean，默认 false；由页面决定是否使用
  name,                  // string，可选
  inputMode,             // string，可选
  label,                 // string，可选；无障碍名称，默认使用 placeholder
  shortcut,              // boolean，默认 false；compact 的 `/` 提示与 aria-keyshortcuts
  attributes             // string，可选；可信的页面适配 markup，如 data-entry-focus
})
```

职责边界：

- 外壳包含图标、输入框与可选说明文字，不包含提交按钮、快捷键提示按钮或其他表单动作。
- `hero` 对应起点页，`compact` 对应顶栏；字号、高度、圆角与内边距由变体控制。
- 两页保留各自输入实例，不跨页面搬运真实 input；事件仍走现有委托。
- 起点页 Enter、IME 组合态、`/` 快捷键和双空禁用均由页面控制。
- 外壳标记 `data-shared="search-field"`；不使用 `data-shared-id`。配对时每个指定根内该类型必须恰好一个，否则跳过搜索字段动画，不回退到名称或顺序匹配。
- 提交按钮由页面在外壳之后插入，绝不标记为共享元素。

## 4. TagOption

```js
TagOption({
  tag,                    // TagVM
  selection,              // 'include' | 'exclude' | null
  variant,                // 'wide' | 'compact'
  color,                  // string，已由 tagColor() 解析的 CSS 颜色值
  countMode,              // 'absolute' | 'contextual'，仅用于数据语义/提示；阶段 1 不读取
  showExclude,            // boolean，是否渲染同组排除按钮
  action,                 // string，包含切换的 data-act，如 'entry-tag' / 'tag-toggle'
  excludeAction,          // string，排除切换的 data-act
  includeId, excludeId,   // string，可选；由原始 tag.id 派生，组件只转义一次
  groupId,                // string，可选；工作区事件委托需要的分组 ID
  className,              // string，可选；页面适配类
  attributes,             // string，可选；可信的页面适配 markup
  excludeAttributes       // string，可选；可信的页面适配 markup
})
```

职责边界：

- 只展示名称、计数、颜色、选中/排除/禁用状态；不改变选择、不读取 store。
- 主选项按钮标记 `data-shared="tag"` 与 `data-shared-id="<tag.id>"`。
- 排除按钮是主选项的兄弟控件，不单独进入共享转场；它的 `aria-pressed` 与标签状态同步。
- `title` / 无障碍标签保留名称、计数、定义与包含/排除语义；计数本身不是身份。
- `aria-pressed` 只在 include 时为 `true`；exclude 通过 `data-selection="exclude"` 与排除按钮状态表达。
- 页面负责将事件映射为临时草稿或正式检索模型动作。

## 5. TagChip

```js
TagChip({
  tag,                    // TagVM
  selection,              // 'include' | 'exclude'
  action,                 // string，移除动作的 data-act，如 'entry-remove-tag'
  field,                  // 'include' | 'exclude'，页面事件需要的字段名；默认取 selection
  color,                  // string，已由 tagColor() 解析的 CSS 颜色值
  disabled,               // boolean，可选
  className,              // string，可选；页面适配类
  attributes              // string，可选；可信的页面适配 markup
})
```

职责边界：

- 展示标签名称、分组色、可移除状态；排除 chip 显示 `−` 与警告色。
- 外壳标记 `data-shared="tag"` 与 `data-shared-id="<tag.id>"`，使其可与工作区 TagOption 配对。
- 移除按钮语义由 `action` / `field` 提供；不直接修改草稿。
- 空托盘由适配层隐藏；标签定义提示与颜色不丢失。
- 不新增工作区常驻托盘；工作区仍使用现有 TagOption 表达已选状态。

## 6. GroupCard

```js
GroupCard({
  group,                  // GroupVM，含 id/name/color/tags
  layout,                 // 'wide' | 'compact'
  countMode,              // 'absolute' | 'contextual'
  expanded,               // boolean
  visibleLimit,           // number；wide 为全局分配额度，compact 默认 4
  selectionFor,           // (tagId) => 'include' | 'exclude' | null
  countFor,               // (tagId) => number
  showExclude,            // boolean，默认 false
  action, excludeAction,  // string，标签包含/排除动作的 data-act
  expandAction,           // string，展开/收起动作的 data-act
  includeIdPrefix, excludeIdPrefix, // string，可选；由 tag.id 派生 DOM id
  tagAttributes, excludeAttributes, // string，可选；可信的页面适配 markup
  emptyText,              // string，默认「暂无标签」
  emptyAttributes,        // string，可选；可信的页面适配 markup
  className, attributes   // string，可选；页面适配类与可信 markup
})
```

职责边界：

- 统一外框、组头、分组色、计数区、展开/收起按钮与空状态。
- `wide` 使用 3/2/1 列响应式网格；`compact` 使用单列。
- 卡片只接收 TagVM 与两个纯查询函数，不直接读取 library store。
- 分组色通过 `--gc` 传入，组件不自行推断；空组、未分组、超长组名保持稳定布局。
- 外壳标记 `data-shared="tag-group"` 与 `data-shared-id="<group.id>"`。
- 常规组预览上限由 `GROUP_PREVIEW_LIMIT` 统一提供，工作区渲染与转场配额共用该值。
- 组头文字、展开按钮、组脚计数均不标记为共享元素；转场只平移并插值外框宽高，文字作为覆盖层中的独立内容节点淡入淡出。
- `visibleLimit` 是整数且不小于 0；适配层按组顺序分配起点页全局额度，组件不自行跨组重置额度。`compact` 展开时显示该组全部标签，否则最多 `visibleLimit` 个（默认 4）；`wide` 始终显示前 `visibleLimit` 个。
- `visibleLimit` 为 0 的 `wide` 组不渲染空卡片；工作区空组沿用适配层传入的空状态，不能因为额度耗尽而丢失组身份。

### 起点页适配示例

```js
const groups = entryTagData(library.getTagTree(), library.getPapers()).groups;
const selected = new Set(draft.get().tagIds);
const excluded = new Set(draft.get().excludeTagIds);

GroupCard({
  group,
  layout:'wide',
  countMode:'absolute',
  expanded:true,
  visibleLimit:remainingForThisGroup,
  // remainingForThisGroup 由适配层先分配，保证所有 wide 组之和不超过全局上限。
  selectionFor:id => excluded.has(id) ? 'exclude' : selected.has(id) ? 'include' : null,
  countFor:id => group.tags.find(tag => tag.id === id)?.count || 0,
});
```

### 工作区适配示例

```js
GroupCard({
  group,
  layout:'compact',
  countMode:'contextual',
  expanded:state.expandedGroups.has(group.id),
  visibleLimit:group.tags.length ? 4 : 0,
  selectionFor:tagSelection,
  countFor:id => groupEval(group.id)?.options.find(option => option.key === id)?.count || 0,
});
```

两例调用同一组件，但计数、选择状态与展开状态来源完全分离。

## 7. `data-shared` 使用规范

| 元素 | `data-shared` | `data-shared-id` | 说明 |
|---|---|---|---|
| SearchField 外壳 | `search-field` | 无 | 每个视图只有一个；不含提交按钮 |
| GroupCard 外壳 | `tag-group` | `group.id` | 未分组使用 `@unfiled` |
| TagOption 主按钮 | `tag` | `tag.id` | 包含状态的主选项 |
| TagChip 外壳 | `tag` | `tag.id` | 阶段 4 的来源芯片 |
| 提交/排除/展开按钮 | 禁止 | 禁止 | 页面动作，不移动 |
| 标签计数、组脚、标题、文献列表 | 禁止 | 禁止 | 内容或独立入场，不作为共享外壳 |

配对规则：

1. 只在指定的源根与目标根内查询，不跨页面全局查找。
2. 先按 `data-shared` 类型分组，再按 `data-shared-id` 精确配对。
3. ID 缺失、重复、目标不存在时跳过，不猜名称、不回退到顺序。
4. 标签改名、合并、分组排序不改变仍有效 ID 的配对规则；被合并/删除的旧 ID 自然失效。
5. `未分组` 统一使用 `web/retrieval.mjs` 导出的 `UNFILED`（当前值 `@unfiled`），不硬编码显示名。
6. 每个根内同一类型 + ID 必须唯一；重复节点属于渲染错误，不参与动画。
7. `search-field` 是无 ID 的单例类型，要求每个指定根内恰好一个；0 个或多个都跳过。
8. 配对只使用仍同时存在于源根和目标根中的 ID；不跨根查询，也不为缺失目标创建占位动画。

## 8. 允许进入共享转场层的内容

允许：

- SearchField 的非交互外壳克隆，包含图标与视觉背景；真实输入值由落地后的目标 input 接管。
- GroupCard 外框克隆；外框只平移与插值宽高，不缩放。内部文字是覆盖层中的独立兄弟节点，按目标 content-box 定位并单独淡入淡出。
- TagOption / TagChip 的纯展示外壳副本；源/目标内容层分别使用自身 content-box，计数与状态内容在落地前淡入。

动画副本的构造规则（阶段 3 已实现，阶段 4 继续遵守）：

1. 不复制真实 DOM 节点本身；只创建 `div` / `span` 展示副本，复制必要的计算样式或使用共享 CSS。当前 `TagChip` 是 `button`，其副本同样必须转换为非交互展示节点。
2. 副本不保留 `id`、`name`、`data-act`、事件监听、表单值、`tabindex` 或表单关联；不能出现重复 ID，不能进入 Tab 顺序。
3. 副本不复制真实 `input`、`button`、`select`、`textarea`；文字与计数使用独立静态节点。
4. 源和目标真实节点在动画期间由页面统一设为不可交互；副本永远不承载业务事件。
5. 副本颜色继承当前主题变量或使用捕获的计算样式；不能依赖只存在于起点页或工作区根选择器下的规则。
6. 真实节点隐藏后构建的副本必须显式保持 `visibility: visible`，不得把祖先的隐藏状态带入覆盖层。
7. 内容定位必须区分 border-box、padding-box 与 content-box；分组内容使用独立 fixed 兄弟节点，标签内容使用外壳 padding-box 内的绝对定位。

禁止：

- 整页快照、第二个可交互表单、真实 input/button 的可聚焦克隆。
- 提交按钮、排除按钮、展开按钮、标签计数、组脚、文献列表、标题、说明文字。
- 依赖页面专属选择器的样式；克隆复制必要计算样式或使用共享 CSS。
- 在 reduced-motion 下创建位移/缩放动画。
- reduced-motion 直接切换，不创建位移动画或覆盖层；阶段 0 基线中的 90ms + 110ms 淡化仅为历史实现。

覆盖层固定定位、`pointer-events:none`、`aria-hidden="true"`，不参与 Tab 顺序。动画结束、取消、异常与重复提交都必须清理克隆、内联样式和 `inert`。

共享层返回 `{status, reason, paired, animated, reducedMotion}`：`completed` 表示完成，`cancelled` 表示外部取消，`skipped` 表示没有有效配对或已有不同请求，`failed` 表示构造、动画或焦点交接失败。相同根节点与选择器的重复调用共享当前 promise；不同请求返回 `skipped / transition-active`，不排队、不互相覆盖。reduced-motion 不创建覆盖层或位移动画，焦点交接不得破坏调用方原有的 `inert` 状态。

可见性以元素矩形与视口、祖先裁剪区域的交集为准，同时检查祖先的 `display`、`visibility`、`opacity` 与 `content-visibility`。字段飞行按源、目标计算样式插值字号、高度、内边距与圆角，快捷键提示单独交叉淡化；长关键词复制源输入框的横向滚动位置，落地后由真实输入框接管。分组外框插值 border-box 宽高，内容在独立节点上按目标 content-box 定位并延迟淡入；标签源/目标内容分别按自身 content-box 定位，计数保持 flex 末端对齐。浏览器回归必须检查实际边界框与内容可见性，不能只检查 keyframes、计算字号或文本内容。

## 9. 归属速查

| 关注点 | 组件 | 适配层 | 转场层 |
|---|---|---|---|
| 名称与定义展示 | 是 | 提供 TagVM | 不解释 |
| 计数口径 | 不决定 | 决定并传入 | 不读取 |
| 选中/排除业务动作 | 不执行 | 执行 | 不执行 |
| 提交按钮 | 不包含 | 渲染并处理 | 不移动 |
| 排除按钮 | 可展示 | 处理动作 | 不移动 |
| 展开状态 | 展示 | 保存/恢复 | 必要时在落地前展开目标组 |
| 稳定身份 | 输出属性 | 提供 ID | 按类型 + ID 配对 |
| 动画清理 | 不负责 | 不重复实现 | 统一负责 |
