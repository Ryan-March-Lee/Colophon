# Colophon 前端渐进重构计划

> 审查日期 2026-12-03。阶段 1–6 的模块迁移与交付验收已完成；剩余的工作是清理阶段 6.2 漏掉的旧样式规则、补齐发布工作流的 Node 测试，然后删除两个已完成的重构文档。

## Steps

- [x] 阶段 1–6：完成模块迁移、删除 `web/legacy.mjs`、通过浏览器与安装版验收
- [ ] S1：清理旧筛选面板样式
- [ ] S2：清理旧年份/来源/筛选条样式
- [ ] S3：清理旧分组操作与 `groupbar` 子规则
- [ ] S4：清理功能样式表的孤立规则与重复块
- [ ] S5：复核样式引用、补齐 CI 测试清单并跑回归
- [ ] S6：删除两个已完成的重构文档

## 现状

阶段 1–6 的迁移和验收已完成，代码现状与目标架构一致：

- `web/index.html` 只保留页面骨架、主题初始化和资源加载，入口为 `web/app.mjs`。
- 书库、检索、详情、导入导出、阅读器、问答、标签、元数据、清洗、设置分别由 `web/library/`、`web/features/` 和 `web/ui/` 承担；`web/legacy.mjs` 已删除。
- `web/retrieval.mjs` 由页面和 Node 测试直接导入，测试不再解析 `index.html`。
- 2026-12-03 复核结果：Python 109 项、Node 40 项（含 630 项检索对拍断言）全部通过。

未完成的有两件：样式收尾和 CI 测试清单补齐。以下选择器在当前 `web/**/*.mjs` 和 `web/index.html` 中已无引用，仍留在样式表里：

| 文件 | 无引用的选择器 |
| --- | --- |
| `web/styles/base.css` | `.fhead`、`.fhead-right`、`.fclose`、`.ftitle`、`.fsub`（一组重复）、`.fgroup`、`.fgroup-head`、`.fgroup-title`、`.fgroup-body`、`.fcount-sel`、`.chev`、`.fgroup.collapsed .chev`、`.fgroup.collapsed .fgroup-body`、`.frow` 及各状态、`.fbox`、`.flabel`、`.morebtn` |
| `web/styles/base.css` | `.years`、`.ybar` 及状态、`.ybarfill`、`.ybarcount`、`.ybarlabel`、`.src`、`.srcline`、`.dot`、`.dot.ok`、`.chiprow`、`.chiphint`、`.fchip` 及其 `.cdot` / `.x`、`.dtopbar .dback`、`.dback`、`.tagcloud` |
| `web/styles/base.css` | `.qg-ops`、`.qg-op`、`.op-select`、`.qg-head .op-select`、`.op-select:focus`、`.group-wrap`、`.groupbar select`、`.groupbar select:focus`、`.groupbar .glabel`、`.groupbar .gdot`、`.groupbar .btn`、`.groupbar .gnew` |
| `web/features/ai/panel.css` | `.scope-link` |
| `web/features/reader/reader.css` | `.rs-now` |
| `web/features/settings/panel.css` | `.keyrow` |
| `web/workspace.css` | `.paper-status`、`.paper-status.review`、`.paper-status.tagged` 及 `> span` 规则（共 7 行，整组无引用，其中基础声明重复了一次） |

此外，`.github/workflows/release.yml` 的 Node 回归只列了 `group_logic.test.mjs`、`retrieval.test.mjs`、`library_writes.test.mjs`、`tag_library.test.mjs`，与阶段约定「`node --test tests/*.test.mjs`」不一致，发布前会漏跑 `library_store`、`library_sync`、`ai_conversation`、`search_model`、`tag_color` 这 5 个测试文件。

注意：`base.css` 与 `workspace.css` 之间重复的选择器（如 `.topbar`、`.paper`、`.modal-card`）是有意的后加载覆盖，不是本次要删的残留；只清理上表中完全无引用的规则。

## 目标架构（收尾后不变）

| 位置 | 职责 |
| --- | --- |
| `web/index.html`、`web/styles/` | 页面骨架、静态挂载点、首屏主题，以及共享主题与基础控件 |
| `web/app.mjs`、`web/ui/` | 应用装配、启动、共享弹窗容器与全局键盘/焦点协调 |
| `web/library/` | 文献和标签树的数据、刷新、乐观更新与写入队列 |
| `web/retrieval.mjs`、`web/features/search/` | 纯检索内核，以及检索与整理页的筛选、列表、导航 |
| `web/features/` | 详情、导入导出、阅读器、问答、标签、元数据、清洗、设置各自的状态与样式 |
| `web/vendor/pdfjs/` | 本地 PDF.js 与 Worker |

约束：保持现有 API 契约、SQLite 结构、`localStorage` 键、交互顺序与无障碍行为；本次收尾只改 CSS 与文档，不动业务代码。

## 执行步骤

### S1：清理旧筛选面板样式

- **执行策略**　删除 `base.css` 中 `.fhead`、`.fhead-right`、`.fclose`、`.ftitle`、`.fsub`、`.fgroup`、`.fgroup-head`、`.fgroup-title`、`.fgroup-body`、`.fcount-sel`、`.chev`、`.fgroup.collapsed .chev`、`.fgroup.collapsed .fgroup-body`、`.frow` 及 `.frow` 的各状态、`.fbox`、`.flabel`、`.morebtn`，连同重复的一组 `.fhead` 块。`.fcount` 仍被标签与星标计数使用，务必保留。
- **技术决定**　按规则组整体删除，不重排其他选择器，不改 `workspace.css` 的覆盖顺序。删除前用 `rg` 再确认这些类名没有出现在 `web/**/*.mjs` 和 `web/index.html`。
- **验收**　检索页与整理页的筛选栏在浅色、深色下显示不变；`node --test tests/*.test.mjs` 通过。

### S2：清理旧年份、来源与筛选条样式

- **执行策略**　删除 `base.css` 中 `.years`、`.ybar` 及状态规则、`.ybarfill`、`.ybarcount`、`.ybarlabel`、`.src`、`.srcline`、`.dot`、`.dot.ok`、`.chiprow`、`.chiphint`、`.fchip`、`.fchip .cdot`、`.dback`、`.tagcloud`。`.fchip .x` 与 `.fchip:hover .x` 跟随 `.fchip` 一起删除。
- **技术决定**　注意 `.dot` 与 `.meta-dot` 是不同选择器，后者仍被列表使用，必须保留；`.src` 不要与 `<script src>` 混淆。`.relax-row`、`.group-overflow`、`.group-empty` 仍在使用，不在此步。删除前逐个复核引用。
- **验收**　年份筛选、列表元数据点和详情标题栏显示正常；无控制台样式错误。

### S3：清理旧分组操作与 `groupbar` 子规则

- **执行策略**　删除 `.qg-ops`、`.qg-op`、`.op-select`、`.qg-head .op-select`、`.op-select:focus`、`.group-wrap`，以及 `.groupbar select`、`.groupbar select:focus`、`.groupbar .glabel`、`.groupbar .gdot`、`.groupbar .btn`、`.groupbar .gnew`。
- **技术决定**　保留 `.groupbar` 容器和 `.groupbar input`：标签定义、改名、新建组对话框仍在使用；删除 `.groupbar .btn` 后按钮回落到通用 `.btn` 样式，对话框外观不变。
- **验收**　新建组、标签改名、标签定义对话框的输入框样式不变；筛选组的展开和标签选择正常。

### S4：清理功能样式表的孤立规则

- **执行策略**　删除 `features/ai/panel.css` 的 `.scope-link`、`features/reader/reader.css` 的 `.rs-now`、`features/settings/panel.css` 的 `.keyrow` 与 `.keyrow .textinput`，以及 `workspace.css` 中整组无引用的 `.paper-status`（含 `.review`、`.tagged` 和 `> span`，共 7 行，基础声明还重复了一次）。
- **技术决定**　动画/状态类只按当前渲染代码判断：`.scope-link`、`.rs-now`、`.keyrow`、`.paper-status` 都没有出现在任何 `class=` 拼接、`className` 赋值或 `classList` 调用中，因此整组删除不会丢状态样式。若后续发现某类由字符串拼接产生，则保留并在提交说明中记录原因。
- **验收**　问答范围栏、阅读器缺失 PDF 提示、模型设置输入行和列表行尾状态显示正常。

### S5：复核样式引用、补齐 CI 并跑回归

- **执行策略**　扫描 `web/**/*.css` 的选择器，确认除主题变量和确实由字符串拼接的类名外，没有完全无引用的规则。然后跑完整测试和阶段浏览器检查。另核对 `.github/workflows/release.yml`：其中 Node 回归只列了 `group_logic`、`retrieval`、`library_writes`、`tag_library` 四个文件，遗漏 `library_store`、`library_sync`、`ai_conversation`、`search_model`、`tag_color`，应改为 `node --test tests/*.test.mjs`。
- **技术决定**　复用现有浏览器脚本和临时书库，不需要新增夹具；视觉对照沿用 1440×900 与 390×740、浅色/深色截图组。CI 只合并命令，不改测试内容。
- **验收**　`python -m unittest discover -s tests -q` 与 `node --test tests/*.test.mjs` 通过；`python tests/phase3_library_browser.py`、`python tests/phase5_management_browser.py`、`python tests/phase6_delivery_browser.py` 通过；静态扫描无遗漏；发布工作流运行全部 Node 测试。

### S6：删除两个已完成的重构文档

- **执行策略**　S1–S5 通过后，删除 `docs/frontend-refactor-plan.md` 和 `docs/frontend-refactor-baseline.md`。
- **技术决定**　保留 `tests/phase2_transfer_browser.py` 至 `tests/phase6_delivery_browser.py` 和 `tests/fixtures/frontend-refactor/`，它们是可复跑的浏览器回归工具，不属于一次性重构产物。
- **验收**　`rg 'frontend-refactor-plan|frontend-refactor-baseline'` 无结果；其余文档和 README 不引用这两个文件。

## 验证命令

```powershell
python -m unittest discover -s tests -q
node --test tests/*.test.mjs
python tests/phase3_library_browser.py
python tests/phase5_management_browser.py
python tests/phase6_delivery_browser.py
```
