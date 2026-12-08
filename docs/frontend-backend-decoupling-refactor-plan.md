# 前后端解耦分阶段重构计划

> 状态：待执行
>
> 目标：改善 Colophon 的可维护性与可测试性，支持前端独立开发，并为未来独立 Web 部署建立清晰边界；同时保留本地优先、单人使用、离线可用的产品特点。
>
> 本文是实施计划，不改变现有业务语义。重构应保持当前用户行为不变。

## 1. 背景与结论

当前项目已经具备前后端代码分离的基础：

- `web/` 是原生 ES Modules 前端，通过 HTTP 请求 `app/api/`。
- SQLite、PDF、元数据、AI 等实现位于后端，前端不直接访问数据库。
- `app/main.py` 按资源注册 API，并同时托管前端静态文件。
- `web/features/settings/desktop.mjs` 已封装 `window.pywebview.api`，原生调用没有散落到各个业务模块。

主要问题不是数据层混用，而是以下边界不够显式：

1. API 请求方式分散，URL、请求头、错误处理缺少统一入口。
2. 请求已有 Pydantic 模型，但部分响应仍是普通字典，前端依赖人工维护字段契约。
3. 前端开发依赖后端同时托管静态文件，独立调试不方便。
4. 桌面能力与 Web 能力共用页面，但能力检测分散在设置模块中。
5. 检索规则位于前端，未来增加其他客户端时需要明确是否复用。

因此，本计划采用「通信层收敛 → 契约显式化 → 开发与部署解耦 → 原生能力边界化」的顺序，不推倒重写，也不把桌面能力强行 HTTP 化。

## 2. 目标与非目标

### 2.1 目标

- 前端业务模块不再直接拼装 API URL 和处理底层 HTTP 细节。
- 后端核心接口具有明确的请求、响应 Schema。
- 前端可以独立启动，并通过开发代理访问本地 API。
- 前端静态产物与 Python 服务可以分别构建、分别部署。
- 桌面专属能力有统一的能力声明、调用与降级策略。
- 每个阶段都有自动化测试、验收标准和回滚方式。
- 单次提交只完成一个可独立验证的小步骤。

### 2.2 非目标

本计划不包含以下改造，除非另有需求：

- 不将项目改成 React、Vue 或其他前端框架。
- 不为解耦而引入微服务、消息队列或复杂 BFF。
- 不把工作区迁移、打开文件夹、自动更新强行改成普通 HTTP API。
- 不在当前阶段实现用户系统、多人协作或公开多用户服务。
- 不立即将前端检索全部迁移到后端。
- 不为了类型检查一次性重写全部 JavaScript。
- 不把 SQLite 替换成 PostgreSQL。

## 3. 基本原则与技术决定

### 3.1 基本原则

1. **小步迁移**：每次只改一个领域或一个基础设施点，旧路径在迁移期可以暂时并存。
2. **行为不变**：重构不改变文献、标签、检索、AI、导入导出等现有语义。
3. **先加保护网，再改结构**：每一步先确认基线测试与相关测试，再实施。
4. **契约先行**：接口字段调整必须先更新 Schema、前端类型和测试。
5. **能力降级**：浏览器缺少桌面能力时，应说明原因，不显示必然失败的操作。
6. **同源优先**：需要独立部署时优先使用反向代理保持同源，不默认开放 CORS。
7. **可回滚**：每一步的改动应能通过撤销该步骤的提交恢复，不依赖大规模数据迁移。

### 3.2 已确定的技术决定

| 编号 | 决定 | 理由 |
| --- | --- | --- |
| TD-01 | 保留 FastAPI、SQLite、原生 ES Modules 和 pywebview | 当前技术栈能满足产品需求，重构重点是边界而非换栈 |
| TD-02 | 新增统一 HTTP Client，但保留现有乐观更新与写入队列 | 通信可以统一，复杂的并发写语义不能在一次重构中重写 |
| TD-03 | API 模块按业务资源划分，不做万能 API 包装 | 与后端 `app/api/` 的资源划分对应，降低查找成本 |
| TD-04 | 响应模型使用 Pydantic，保持现有 JSON 字段名不变 | 避免无业务收益的字段改名和不兼容变更 |
| TD-05 | 构建时导出 OpenAPI JSON，类型产物不手工编辑 | 前后端契约来自同一份后端定义 |
| TD-06 | 前端默认继续使用 JavaScript，先加 JSDoc 与类型检查 | 以较低成本获得契约检查，避免全量 TypeScript 迁移 |
| TD-07 | 开发期使用独立前端服务器与 `/api` 代理 | 支持独立调试，同时避免开发环境 CORS |
| TD-08 | 本地桌面版继续由 FastAPI 同源托管静态文件 | 部署简单、离线友好，不增加令牌与跨域复杂度 |
| TD-09 | 独立 Web 部署通过 Nginx/Caddy 同源反代 API | 静态资源可独立发布，浏览器端仍保持同源 |
| TD-10 | 桌面能力保留 pywebview 桥，并统一能力声明 | 文件对话框、窗口关闭、重启与安装本质上是原生能力 |
| TD-11 | 后端检索暂不实现，先保留前端检索内核 | 当前只有 Web 客户端，下沉规则会产生双份实现风险 |
| TD-12 | 公网认证、多用户与数据库替换不在本计划范围 | 与当前本地单人定位不同，应在需求明确后单独设计 |

## 4. 阶段总览

| 阶段 | 目标 | 前置条件 | 是否必做 |
| --- | --- | --- | --- |
| 阶段 0 | 建立基线、能力清单与保护网 | 无 | 必做 |
| 阶段 1 | 统一前端 API 通信层 | 阶段 0 | 必做 |
| 阶段 2 | 显式化并校验接口契约 | 阶段 0；可与阶段 1 并行 | 必做 |
| 阶段 3 | 前端独立开发与静态资源解耦 | 阶段 1、2 的通信与构建约定 | 必做 |
| 阶段 4 | 桌面能力边界与浏览器降级 | 阶段 1 的适配层约定 | 必做 |

推荐执行顺序：`阶段 0 → 阶段 1 → 阶段 2 → 阶段 3 → 阶段 4`。阶段 1 与阶段 2 可以由不同改动交错推进，但不要在同一次提交中同时改变通信实现和接口字段。

## 5. 详细实施步骤

工作量使用相对规模：`S` 约半天到一天，`M` 约一至两天，`L` 约三至五天。每个步骤都应拆成独立提交；如果实际超过 `L`，继续拆分。

---

### 阶段 0：基线、边界与保护网

#### 步骤 0.1：固化当前测试与运行基线

- **工作量**：S
- **执行策略**：
  1. 在干净工作区运行 README 中的 Python 与 Node 测试命令。
  2. 记录启动命令、默认端口、浏览器模式和桌面模式的基本验证路径。
  3. 将结果写入本计划的执行记录，不把运行时数据库或日志纳入版本控制。
- **技术决定**：使用现有 `unittest` 和 `node:test`，不新增测试框架。
- **验收标准**：两类测试均通过；能通过 `run.py --browser` 打开应用并完成一次文献读取。
- **回滚方式**：本步骤只记录基线，无产品代码改动。

#### 步骤 0.2：建立 API 与桌面能力清单

- **工作量**：M
- **执行策略**：
  1. 列出 `app/api/` 中所有路由及对应前端调用位置。
  2. 列出 `WorkspaceBridge` 暴露的方法及调用位置。
  3. 标记每个接口是「核心业务」「本地文件增强」还是「桌面专属」。
  4. 标记哪些功能在浏览器模式可用、降级或不可用。
- **技术决定**：清单作为文档维护，不引入运行时路由扫描作为产品依赖；OpenAPI 可在阶段 2 生成后用于核对。
- **验收标准**：每个当前 API 和桌面方法都有唯一归类，能据此检查后续迁移是否遗漏。
- **回滚方式**：删除或撤销文档改动。

#### 步骤 0.3：确定契约兼容规则

- **工作量**：S
- **执行策略**：
  1. 明确新增可选字段、删除字段、字段改名、类型变化、语义变化对 `API_REVISION` 的影响。
  2. 明确前端启动时如何比较 `apiRevision`。
  3. 记录当前 `API_REVISION` 和允许的临时兼容范围。
- **技术决定**：新增可选响应字段不升级 revision；删除字段、修改类型或业务语义必须升级；前端不匹配时显示可理解的提示，不静默继续。
- **验收标准**：形成书面的版本规则，并至少有一个对应测试场景。
- **回滚方式**：保留旧版本规则，撤销文档和测试改动。

---

#### 阶段 0 契约兼容规则（步骤 0.3）

- **当前版本**：`app/__init__.py` 中 `API_REVISION = 2`；健康检查字段为 `apiRevision`。
- **精确匹配**：revision 是同一版本号空间中的精确整数相等，不做大小比较，不把「更高版本」视为兼容。revision 缺失、类型不符或值不同均视为不匹配。
- **允许的临时兼容范围**：无。当前代码与静态资源来自同一安装包或同一源码进程，不支持新旧 revision 混用；需要兼容窗口时必须同时发布两端并重新分配 revision。

| 契约变化 | revision 处理 | 说明 |
| --- | --- | --- |
| 新增可选响应字段，旧客户端可忽略 | 不升级 | 不得改变现有字段、状态码和默认行为 |
| 新增可选请求字段并保持原请求有效 | 不升级 | 省略时行为必须与改动前一致 |
| 新增路由 / 方法 | 不升级 | 旧客户端不使用新能力；若替换旧路径则不能按新增处理 |
| 删除字段（含实际停止返回历史字段） | 升级 | 即使少数客户端未使用，也视为破坏性变化 |
| 字段改名（含只改 JSON 别名） | 升级 | Python 内部改名而 JSON 字段完全不变则不升级 |
| 类型变化、可空性收紧、列表元素类型变化 | 升级 | 例如字符串改数字、可空改不可空、单值改列表 |
| 默认值、排序、过滤、计数、权限、删除或写入语义变化 | 升级 | 字段名相同不代表契约兼容 |
| HTTP 方法、路径、状态码或错误结构变化 | 升级 | 前端可能依赖原调用和失败分支 |
| 仅新增可选响应字段但同时改变业务语义 | 升级 | 按破坏性变化处理 |

**启动比较规则**：

1. `run.py` 的桌面入口在打开窗口前请求 `/api/health`，同时校验 `ok`、`app` 与 `apiRevision`；任何不匹配都不能继续启动。现有行为由 `tests/test_api_revision.py` 保护。
2. 浏览器入口 `web/app.mjs` 在步骤 2.6 已通过与桌面相同的 `ok`、`app` 和精确整数 revision 校验；预期值来自生成产物 `web/api/generated/revision.mjs`，不读取 URL 参数。校验在任何业务请求之前执行，失败时停止启动并显示重试入口。
3. 阶段 2.6 实施浏览器校验时，启动阶段必须同时校验 `ok`、`app` 和 revision；不匹配或字段无效时停止业务启动，显示「本地服务版本与页面不匹配，请重启 Colophon 或刷新页面」一类可理解提示，并保留重试入口，不得静默进入业务页面。预期 revision 应由构建产物提供，不能从任意 URL 参数读取。
4. 健康检查无法区分进程内部契约是否一致，也不能替代响应字段契约测试；阶段 2 的关键响应断言仍需单独维护。

本步骤只新增规则文档与桌面健康检查回归测试，不改变当前 revision 或产品行为。清单见 `docs/api-desktop-capability-inventory.md`。

---

### 阶段 1：统一前端 API 通信层

#### 步骤 1.1：新增最小 HTTP Client

- **工作量**：M
- **执行策略**：
  1. 新增 `web/api/client.mjs`。
  2. 封装 JSON 请求、非 2xx 错误、网络错误和超时处理。
  3. 暂不迁移业务模块，也不改变现有行为。
  4. 使用注入的 `fetch` 实现，便于 Node 测试。
- **技术决定**：默认继续使用相对路径 `/api/...`；不默认携带凭据；不自动重试写请求；超时只中断等待，不声称服务端操作已取消。
- **验收标准**：单元测试覆盖成功、HTTP 错误、网络错误、超时和非 JSON 响应。
- **回滚方式**：删除新模块及其测试，不影响现有调用。

#### 步骤 1.2：迁移文献读取与写入

- **工作量**：M
- **执行策略**：
  1. 新增 `web/api/items.mjs`。
  2. 将 `web/library/store.mjs` 和 `web/library/writes.mjs` 的文献请求迁移到该模块。
  3. 保留 `createWriteQueue`、乐观更新、删除集合和乱序响应保护。
  4. 删除已被替代的底层 URL 拼装。
- **技术决定**：`X-Colophon-Delete: permanent` 由 items API 模块封装，业务层不再感知该协议头。
- **验收标准**：`tests/library_store.test.mjs`、`tests/library_writes.test.mjs` 及相关 Python 接口测试通过；请求 URL 与请求体不变。
- **回滚方式**：撤销本步骤提交；由于没有改协议，不涉及数据迁移。

#### 步骤 1.3：迁移标签与分组 API

- **工作量**：M
- **执行策略**：
  1. 新增 `web/api/tags.mjs`。
  2. 迁移 `web/library/tags.mjs` 中的分组、标签、合并和指派请求。
  3. 保持标签更名冲突确认、`expected_group_id` 和删除后本地过滤逻辑不变。
- **技术决定**：每个导出函数对应一个后端业务动作，不在前端重新实现服务端权限或冲突规则。
- **验收标准**：`tests/tag_library.test.mjs`、`tests/group_logic.test.mjs` 等通过；接口路径、方法和 payload 与迁移前一致。
- **回滚方式**：撤销提交，无数据格式变化。

#### 步骤 1.4：迁移元数据、整理与导入导出 API

- **工作量**：L，需拆成两次提交
- **执行策略**：
  1. 第一次提交迁移元数据预览、刷新、字段保存与批量补全。
  2. 第二次提交迁移 PDF 导入、分享导入导出、文件浏览和整理扫描。
  3. 每次提交只改一个业务领域，并运行对应测试。
- **技术决定**：文件浏览等本地能力仍调用现有 API，不借此步骤开放任意远程路径；上传继续使用现有 FormData 流程。
- **验收标准**：各领域请求路径、方法、请求头和响应处理不变；至少验证一个成功路径和一个失败路径。
- **回滚方式**：按提交逐个撤销，互不影响。

#### 步骤 1.5：迁移 AI、会话与设置 API

- **工作量**：M
- **执行策略**：
  1. 新增 `web/api/ai.mjs` 和 `web/api/settings.mjs`。
  2. 迁移 AI 问答、会话保存恢复、模型设置读写。
  3. 保留 API Key 仅保存在本地书库的现有安全策略，日志和错误信息不得输出 Key。
- **技术决定**：AI 请求不加入通用自动重试，避免重复计费或重复生成长回答。
- **验收标准**：`tests/ai_conversation.test.mjs` 等通过；设置保存、清空 Key 和问答失败路径行为不变。
- **回滚方式**：撤销提交，无数据库结构变更。

#### 步骤 1.6：禁止业务模块直接访问底层通信

- **工作量**：S
- **执行策略**：
  1. 检索 `web/` 中剩余的直接 `fetch`、`/api/` 和特殊协议头使用。
  2. 将合理业务请求迁入 API 模块。
  3. 为允许保留的例外添加注释，例如 PDF.js 直接读取文件流。
- **技术决定**：PDF.js 的文件 URL 可保留为资源定位，不强行包装成 JSON Client；静态资源和健康检查可以保留独立轻量调用。
- **验收标准**：除明确例外外，业务模块不再直接拼装 API URL；搜索清单有明确结论。
- **回滚方式**：撤销检查规则或误迁移提交。

---

### 阶段 2：显式化并校验接口契约

#### 步骤 2.1：整理请求模型命名与放置规则

- **工作量**：S
- **执行策略**：
  1. 检查 `app/api/schemas.py` 中现有请求模型。
  2. 明确请求模型统一 `*In`、响应模型统一 `*Out` 的命名规则。
  3. 确认现有 camelCase JSON 字段与 Python 字段的别名策略。
- **技术决定**：不为统一命名而破坏现有 JSON 契约；优先保持字段稳定，新增模型遵守命名规则。
- **验收标准**：请求模型规则成文，现有接口测试通过。
- **回滚方式**：仅调整模型组织，可单独撤销。

##### 阶段 2 请求模型约定（步骤 2.1）

1. **命名规则**：HTTP JSON 请求模型统一使用 `PascalCase + In`，响应模型统一使用 `PascalCase + Out`。嵌套在请求体中的 Pydantic 对象也属于请求模型，同样使用 `In` 后缀；`In` / `Out` 只表达契约方向，不进入 JSON 字段名。
2. **放置规则**：阶段 2 继续将 HTTP JSON 契约模型集中放在 `app/api/schemas.py`，由各资源路由模块导入使用；路由模块不另行定义内联 Pydantic 模型。跨资源复用的模型（例如 `FieldsIn`）也保留在该模块。未来按资源拆分 Schema 属于独立重构，不在本步骤提前进行。
3. **JSON 字段与别名**：JSON 字段名是对外兼容契约。当前请求体同时存在 snake_case（如 `note_md`、`group_id`、`item_ids`）和 camelCase（如 `itemId`、`baseUrl`、`conversationId`），均为现有客户端实际发送的字段，必须原样保留。当前模型直接以这些名字声明 Python 属性，不启用全局 `alias_generator`，也不做批量 camelCase 转换。新增字段遵循所在接口的现有约定；只有 Python 内部属性确需与 JSON 字段不同时，才使用显式 `Field(alias=...)`，并保证校验与序列化都按契约字段进行。
4. **兼容边界**：模型类名调整只影响 Python 内部引用和 OpenAPI 组件名，不改变请求路径、方法、JSON 字段、校验规则或业务行为。本步骤将 `ItemPatch` 调整为 `ItemPatchIn`，将嵌套请求模型 `CleanOp` 调整为 `CleanOpIn`；现有字段名保持不变。
5. **保护要求**：新增或修改请求模型时，同步维护请求字段契约测试；不得为了统一 Python 命名而修改历史 JSON 字段。响应模型从步骤 2.2 开始引入，并统一使用 `Out` 后缀。

#### 步骤 2.2：为文献与标签响应增加 Pydantic 模型

- **工作量**：M
- **执行策略**：
  1. 根据 `repo` 当前返回结构定义 `ItemOut`、`TagTreeOut` 等模型。
  2. 先用于 `/api/items`、`/api/items/{id}` 和 `/api/tags`。
  3. 显式声明可空字段、列表字段和额外字段策略。
- **技术决定**：使用 `response_model`，但不借此步骤删除历史字段；模型无法表达的动态字段先保留明确类型或受控扩展。
- **验收标准**：三个接口响应序列化结果与重构前关键字段一致；测试覆盖空列表、缺失可选字段和完整条目。
- **回滚方式**：撤销 `response_model` 声明，无数据库改动。

#### 步骤 2.3：逐步覆盖其余核心响应模型

- **工作量**：L，按资源拆分提交
- **执行策略**：
  1. 按元数据、导入分享、AI 会话、设置、整理接口顺序逐批添加响应模型。
  2. 每批只改一个路由文件及其测试。
  3. 对动态错误响应继续使用现有错误结构，不强行模型化。
- **技术决定**：文件下载、PDF 流等 `Response`/`FileResponse` 不包装为 JSON 模型。
- **验收标准**：核心 JSON 接口均有明确响应契约；前后端现有测试通过。
- **回滚方式**：按资源撤销响应模型，不影响持久化数据。

#### 步骤 2.4：生成并纳入版本控制的类型产物

- **工作量**：M
- **执行策略**：
  1. 在构建或独立脚本中导出 FastAPI OpenAPI JSON。
  2. 为前端生成 `.d.ts` 类型文件。
  3. 在仓库中约定生成命令、输出目录和「不手工编辑」标记。
- **技术决定**：先生成类型文件，不引入完整 TypeScript 工具链；若生成器需要 Node 依赖，固定在开发依赖中并提供锁文件。
- **验收标准**：一条命令可重新生成产物；生成结果可复现；生成文件纳入评审，避免构建期静默漂移。
- **回滚方式**：保留旧生成方式或删除新产物与脚本。

#### 步骤 2.5：为前端 API 模块增加 JSDoc 类型检查

- **工作量**：M
- **执行策略**：
  1. 在 `web/api/` 模块为先添加生成的类型引用和关键函数 JSDoc。
  2. 增加 `check:js` 或等价脚本。
  3. 先检查 API 边界，再决定是否扩大检查范围。
- **技术决定**：不要求全项目无类型错误；以 API 模块零错误为目标，存量代码逐步收敛。
- **验收标准**：类型检查可运行；API 模块中的路径、payload 和响应字段错误能被静态发现。
- **回滚方式**：缩小检查范围，保留类型产物供后续使用。

#### 步骤 2.6：增加接口契约测试与 revision 校验

- **工作量**：M
- **执行策略**：
  1. 为关键响应增加字段、类型和可空性断言。
  2. 为前后端 revision 不匹配场景增加测试或前端启动测试。
  3. 在 CI 中运行 Python、Node 和类型检查。
- **技术决定**：契约测试验证稳定字段与语义，不对整个响应做无意义的全量快照。
- **验收标准**：关键字段删改或类型变化会导致测试失败；revision 不匹配有明确用户提示。
- **回滚方式**：单独撤销测试或提示逻辑，不改变接口行为。

---

### 阶段 3：前端独立开发与静态资源解耦

#### 步骤 3.1：增加前端资源基础地址配置

- **工作量**：S
- **执行策略**：
  1. 集中定义静态资源前缀和 API 基础地址。
  2. 默认值保持现状，确保当前桌面模式不受影响。
  3. 找出依赖根路径的静态 URL，逐项确认。
- **技术决定**：默认 API 仍为同源相对路径；只有明确部署需求时才允许配置绝对地址，不读取 URL 参数中的任意服务端地址。
- **验收标准**：默认配置下页面、PDF.js Worker 和文件流路径与当前一致。
- **回滚方式**：恢复默认配置常量即可。

#### 步骤 3.2：引入最小开发服务器与 API 代理

- **工作量**：M
- **执行策略**：
  1. 评估现有依赖，选择最小的静态服务器与代理方案。
  2. 配置 `/api` 转发到 `127.0.0.1:8765`，静态文件直接来自 `web/`。
  3. 提供 `dev:web` 脚本和说明文档。
- **技术决定**：此阶段不默认引入 Vite 或打包器；只有现有模块无法满足开发需求时才增加构建工具，并单独评审。
- **验收标准**：只启动开发服务器和 FastAPI 即可开发页面；修改前端资源无需重启 Python；API 请求成功。
- **回滚方式**：继续使用 `python run.py --browser`，新脚本可删除。

#### 步骤 3.3：统一生产静态资源准备命令

- **工作量**：M
- **执行策略**：
  1. 明确 `web/` 中哪些文件是源码、哪些是可直接发布的静态产物。
  2. 提供校验脚本，检查入口、模块引用、Worker 和 favicon 是否存在。
  3. 若暂不打包，生成一个明确的发布目录并复制必要文件。
- **技术决定**：发布目录是生成物，不手工编辑；是否压缩、哈希文件名留到确有缓存需求时再决定。
- **验收标准**：一条命令生成可部署目录；目录中不包含测试、源码映射或运行时书库。
- **回滚方式**：恢复直接复制 `web/` 的旧构建流程。

#### 步骤 3.4：让 Python 服务支持指定静态目录

- **工作量**：M
- **执行策略**：
  1. 在 `app/main.py` 中集中解析静态目录。
  2. 默认仍指向现有 `web/`，保持源码运行和 PyInstaller 行为。
  3. 通过环境变量或明确配置支持发布目录。
- **技术决定**：配置只接受受控路径，不开放远程 URL；静态目录缺失时启动失败并给出清晰错误。
- **验收标准**：不配置时行为完全不变；配置发布目录后能正常提供页面和静态资源。
- **回滚方式**：移除配置分支，恢复固定目录。

#### 步骤 3.5：提供同源反向代理示例

- **工作量**：S
- **执行策略**：
  1. 在 `packaging/` 或部署文档中增加 Nginx/Caddy 示例。
  2. 示例将 `/` 指向静态目录，将 `/api` 转发到本地 FastAPI。
  3. 说明该部署仍要求后端只监听回环地址或受控网络。
- **技术决定**：默认不配置跨域 CORS；不公开文件系统浏览接口；示例不包含公网认证，避免被误用为完整安全方案。
- **验收标准**：按文档可在本地完成一次静态站点与 API 的同源访问验证。
- **回滚方式**：删除示例配置，不影响现有安装包。

#### 步骤 3.6：更新开发与构建文档

- **工作量**：S
- **执行策略**：
  1. 更新 README 和构建说明，区分「源码开发」「桌面安装包」「独立静态部署」。
  2. 明确每种模式需要启动的进程和端口。
  3. 记录生成产物、配置项和回退命令。
- **技术决定**：文档以当前实际脚本为准，不保留已经删除的旧流程。
- **验收标准**：新环境能按文档完成开发启动与静态产物校验。
- **回滚方式**：恢复旧文档。

---

### 阶段 4：桌面能力边界与浏览器降级

#### 步骤 4.1：建立统一能力描述

- **工作量**：S
- **执行策略**：
  1. 在平台层定义能力清单，例如 `workspace`、`updates`、`openFolder`。
  2. 根据 `pywebviewready` 和实际方法存在性解析能力。
  3. 保留现有 `desktop.has()` 作为迁移期兼容入口。
- **技术决定**：能力描述表达「可用/不可用/原因」，不让业务组件直接拼接 `workspace_`、`update_` 方法名。
- **验收标准**：桌面就绪前后能力状态正确；浏览器模式不会误判为桌面可用。
- **回滚方式**：保留旧适配器函数，撤销新能力层。

#### 步骤 4.2：迁移工作区设置到能力适配层

- **工作量**：M
- **执行策略**：
  1. 将 `workspace.mjs` 中的动态方法名调用改为语义化适配方法。
  2. 统一错误返回和异常转换。
  3. 保留迁移期间退出应用、启动确认和旧副本清理流程。
- **技术决定**：适配层继续调用 `WorkspaceBridge`，不把迁移操作复制到 HTTP API。
- **验收标准**：桌面模式工作区信息、选择、迁移和打开文件夹行为不变；测试覆盖能力不可用。
- **回滚方式**：恢复直接调用，保持后端桥不变。

#### 步骤 4.3：迁移更新设置到能力适配层

- **工作量**：M
- **执行策略**：
  1. 将状态查询、检查、下载、安装映射为适配层方法。
  2. 保留轮询、后台检查和安装前退出逻辑。
  3. 浏览器模式统一显示「仅桌面安装版提供」。
- **技术决定**：更新仍是桌面应用职责，不进入业务 API 模块；错误信息不暴露本地安装路径以外的无关细节。
- **验收标准**：更新状态刷新、下载和安装分支行为不变；能力缺失时界面一致降级。
- **回滚方式**：恢复设置模块中的旧调用方式。

#### 步骤 4.4：浏览器模式按能力渲染设置项

- **工作量**：M
- **执行策略**：
  1. 根据能力状态决定工作区和更新区域的展示方式。
  2. 能力尚未解析时显示加载态，不提前展示可操作按钮。
  3. 保留键盘焦点与设置面板切换测试。
- **技术决定**：优先显示带说明的禁用状态，而不是让用户点击后必然失败；不根据 User-Agent 猜测平台能力。
- **验收标准**：浏览器与桌面模式设置项符合能力清单；无控制台未处理异常。
- **回滚方式**：恢复原设置项渲染，不影响原生桥。

#### 步骤 4.5：记录桌面桥契约并隔离后端职责

- **工作量**：S
- **执行策略**：
  1. 为 `WorkspaceBridge` 方法增加参数、返回值和错误约定说明。
  2. 明确 `app/api/` 不依赖 `workspace_ui.py`，桌面桥不承载普通文献业务。
  3. 增加简单导入或架构检查，防止边界反向渗透。
- **技术决定**：继续由 `run.py` 装配桌面桥，不让 FastAPI 路由直接调用窗口生命周期方法。
- **验收标准**：边界文档完整；检查脚本可发现普通 API 反向导入桌面 UI 模块。
- **回滚方式**：删除检查脚本，保留文档。

## 6. 测试与验收策略

### 6.1 每个步骤的最低要求

- 运行受影响的 Python 测试和 Node 测试。
- 对用户可见改动进行至少一次手工验证。
- 不修改或删除与当前步骤无关的测试。
- 提交信息说明「迁移了什么」和「保持了什么不变」。
- 如果改变了接口契约，同时更新 Schema、类型产物和测试。

### 6.2 每个阶段的验收重点

| 阶段 | 验收重点 |
| --- | --- |
| 阶段 0 | 基线可复现，API 与桌面能力无遗漏 |
| 阶段 1 | 业务请求集中到 API 模块，行为与协议不变 |
| 阶段 2 | 核心响应有模型、类型和契约测试 |
| 阶段 3 | 前端可独立运行和发布，桌面旧流程仍可用 |
| 阶段 4 | 浏览器降级完整，桌面原生能力不泄漏到业务 API |

### 6.3 建议持续集成的检查顺序

1. Python 单元与接口测试。
2. Node 单元测试。
3. OpenAPI 与类型产物再生成检查。
4. 前端 API 模块类型检查。
5. 构建或静态产物完整性检查。
6. 关键浏览器路径冒烟测试。

## 7. 风险与控制

| 风险 | 表现 | 控制方式 |
| --- | --- | --- |
| 一次性改动过大 | 重构期间功能大面积回归 | 按步骤拆提交，每步独立验收 |
| HTTP 封装破坏写入队列 | 笔记、星标或标签被旧响应覆盖 | 保留现有并发语义，只替换通信层 |
| 响应模型过严 | 历史数据或动态字段导致 500 | 先用模型观察序列化差异，再收紧字段 |
| 类型生成噪音 | 生成文件频繁变化、评审困难 | 固定生成器版本与命令，产物不手工修改 |
| 独立部署误开 CORS | 本地接口暴露给恶意网页 | 默认同源代理，明确来源白名单 |
| 双份检索规则 | 前后端结果逐渐不一致 | 仅在多客户端需求明确时下沉，并保留一致性测试 |
| 浏览器能力误判 | 用户点击后调用不存在的方法 | 使用运行期能力解析，不依赖 UA 猜测 |

## 8. 执行记录

| 步骤 | 状态 | 提交或说明 | 验收结果 |
| --- | --- | --- | --- |
| 0.1 | 已完成 | 基线命令与浏览器阅读冒烟见下；无产品代码改动 | Python 113 项、Node 80 项通过；隔离书库经 `run.py --browser` 启动并完成 PDF 读取 |
| 0.2 | 已完成 | 新增 `docs/api-desktop-capability-inventory.md` 与完整性测试 | 36 个 HTTP 路由、9 个桌面桥方法全部唯一归类；AST/OpenAPI 核对测试通过 |
| 0.3 | 已完成 | 契约规则见阶段 0 补充节；新增 `tests/test_api_revision.py`，桌面健康检查增加严格整数类型校验 | 精确匹配、缺失/错误类型 revision、错误身份场景通过；浏览器 revision 校验差距明确记录到 2.6 |
| 1.1 | 已完成 | 新增 `web/api/client.mjs` 与 `tests/api_client.test.mjs`；未迁移业务模块 | 审查修复后 16 项 Client 测试通过；完整回归 Python 120 项、Node 159 项通过 |
| 1.2 | 已完成 | 新增 `web/api/items.mjs`，文献列表、PATCH 与永久删除迁入统一 API 层 | 文献相关 Node 测试 39 项通过；完整回归 Python 120 项、Node 98 项通过 |
| 1.3 | 已完成 | 新增 `web/api/tags.mjs`，标签树、分组、文献标签、定义、指派、更名/合并与删除请求迁入统一 API 层 | 新增 19 项 Node 测试；完整回归 Python 120 项、Node 117 项通过 |
| 1.4 | 已完成 | 分两个逻辑批次完成：元数据 API；PDF/分享导入导出、文件浏览、PDF 上传与整理 API | 新增 23 项 Node API/Client 测试；完整回归 Python 120 项、Node 140 项通过 |
| 1.5 | 已完成 | 新增 `web/api/ai.mjs` 与 `web/api/settings.mjs`，AI 问答、会话恢复与模型设置读写迁入统一 API 层 | 新增 12 项 Node 测试；完整回归 Python 120 项、Node 152 项通过；浏览器 AI 与设置回归通过 |
| 1.6 | 已完成 | 健康检查与 PDF 文件 URL 收敛到 API 层；新增 `tests/test_frontend_communication_boundary.py` 静态边界检查 | 业务模块无直接 fetch、API URL、特殊协议头或 Client 导入；审查修复后完整回归 Python 123 项、Node 159 项通过 |
| 2.1 | 已完成 | 请求模型集中放置与 `*In` / `*Out` 规则成文；补齐 `ItemPatchIn`、`CleanOpIn` 命名并新增字段契约测试 | Python 125 项、Node 159 项通过；18 个请求模型 JSON 字段名保持不变 |
| 2.2 | 已完成 | 新增 `ItemOut`、`ItemListOut`、`TagTreeOut` 等响应模型并接入文献列表、文献详情、标签树三个 GET 接口；历史 JSON 字段保持不变 | 新增响应契约测试 9 项；Python 134 项、Node 159 项通过，`git diff --check` 通过 |
| 2.3 | 已完成 | 按元数据、导入分享、AI 会话/设置、整理及剩余文献/标签/健康检查补齐响应模型；保持错误结构、JSON 字段与流响应不变 | 新增响应契约测试 23 项；Python 158 项、Node 159 项通过，`git diff --check` 通过 |
| 2.4 | 已完成 | 新增 `scripts/generate_api_types.py`，生成并纳入 `web/api/generated/openapi.json` 与 `schema.d.ts`；README 约定生成命令和“不手工编辑”规则；审查修复见 8.13 | 76 个 OpenAPI 组件全部生成声明；重复生成字节一致，`--check` 通过；审查修复后 Python 173 项、Node 171 项通过 |
| 2.5 | 已完成 | 新增 API 范围 JSDoc 严格类型检查、锁定 TypeScript 开发依赖、生成路由与操作级类型；审查修复见 8.13 | `npm run check:api` 零错误；错误路径、方法与路由不匹配、payload、响应字段负向测试通过 |
| 2.6 | 已完成 | 浏览器启动先校验 `ok`、`app` 与精确整数 revision；新增生成 revision 产物、启动门禁测试和 CI；复用步骤 2.2–2.3 的关键响应契约测试 | Python 173 项、Node 171 项、类型检查、产物检查与浏览器 revision mismatch/retry 回归通过 |
| 3.1 | 已完成（审查修复见 8.19） | 新增 `web/config.mjs`，集中静态资源前缀与 API 基础地址；入口资源、PDF.js Worker、健康检查与文件流统一核对 | Python 177 项、Node 177 项、API 类型检查与浏览器 PDF 阅读回归通过；默认同源 URL 保持不变 |
| 3.2 | 已完成（审查修复见 8.19） | 新增 `scripts/dev-web-server.mjs` 与 `dev:web` 脚本；Node 内置 HTTP 静态服务器和流式 API 代理，无新增依赖 | Python 177 项、Node 183 项、API 类型检查通过；隔离书库经开发服务器完成浏览器启动、静态资源与 `/api/items` 代理冒烟 |
| 3.3 | 已完成（审查修复见 8.19） | 新增 `scripts/build-web.mjs` 与 `build:web` / `check:web`；白名单生成 `dist/web/`，`build.ps1` 和 `Colophon.spec` 统一使用发布产物 | 79 个静态文件生成并通过一致性检查；发布目录不含测试、类型契约、source map 或书库；Python 177 项、Node 188 项、API 类型检查和生成产物检查通过 |
| 3.4 | 已完成（审查修复见 8.19） | `app/main.py` 集中解析 `COLOPHON_WEB_DIR`；默认 `web/` / `_internal/web/` 不变，拒绝远程 URL，目录无效时启动失败；README 记录用法 | Python 184 项、Node 188 项、API 类型检查与发布产物检查通过；实际 `dist/web/` 启动冒烟覆盖首页、静态文件、favicon 与健康检查 |
| 3.5 | 已完成（审查修复见 8.19） | 新增 `packaging/nginx/colophon.conf.example`、`packaging/caddy/Caddyfile.example` 与 `docs/same-origin-reverse-proxy.md`；README 增加入口 | Nginx 1.28.0 配置校验与本地同源冒烟通过；静态首页、`.mjs` MIME、favicon、健康检查、文献列表、分组写入/删除及浏览器启动均通过；Caddy 模板未在本机执行验证 |
| 3.6 | 已完成（审查修复见 8.19） | README 增加三种开发/构建模式速查、进程与端口、前置条件、生成物/配置和回退说明；补齐安装包构建依赖与独立代理启动/回滚流程；反向代理文档与当前命令对齐 | 按文档生成并校验 79 个静态文件；隔离书库启动真实 FastAPI 与 Node 开发服务器，首页、入口模块、revision 和经代理健康检查均返回 200；`git diff --check` 通过 |
| 4.1 | 已完成（审查修复见 8.25） | 在现有桌面适配层新增 `workspace`、`updates`、`openFolder` 能力描述与就绪/方法解析；保留 `has()` / `call()` 兼容入口 | 桌面就绪前后、延迟注入、部分桥、无桥浏览器和未知能力场景通过；审查修复后完整 Node 回归 219 项通过 |
| 4.2 | 已完成（审查修复见 8.25） | 工作区信息、打开文件夹、选择、迁移与启动确认改为 `desktop.mjs` 语义化能力方法；统一不可用与异常返回，保留退出锁、迁移确认及旧副本清理流程 | 语义适配、独立 `openFolder` 能力与异常文案回归通过；真实 WebView2 工作区迁移及旧副本清理验收通过，详见 8.25 |
| 4.3 | 已完成（审查修复见 8.25） | 更新状态、检查、下载与安装改为 `desktop.mjs` 语义化能力方法；保留轮询、后台检查、退出锁与安装前保存流程 | 更新适配、轮询、动作与退出保存回归通过；真实桌面开发构建降级已验证，签名安装包下载/安装因无可用安装包未执行，详见 8.25 |
| 4.4 | 已完成（审查修复见 8.25） | 工作区与更新区域按 `workspace`、`openFolder`、`updates` 能力状态渲染；pending 显示加载态并禁用操作，浏览器与部分桥显示带说明的禁用控件，桌面就绪后恢复原有流程 | 审查修复后 Python 189 项、Node 219 项及阶段 5 浏览器回归通过；真实桌面设置渲染通过，详见 8.25 |
| 4.5 | 已完成（审查修复见 8.25） | 新增 `docs/desktop-bridge-contract.md` 与 `tests/test_desktop_boundary.py`；补齐桥方法说明，固定入口装配和 API 导入方向 | 架构检查覆盖普通模块与包初始化文件的相对导入；Python 189 项、Node 219 项通过，详见 8.25 |

### 8.1 阶段 0 执行详情（2026-12-07）

**环境与基线**：Windows，工作区初始仅有未跟踪的本计划文件，无其他未提交改动。使用仓库现有测试框架，不新增依赖。

| 项目 | 命令 / 结果 |
| --- | --- |
| Python 基线 | `python -m unittest discover -s tests -q`：113 项通过 |
| Node 基线 | `node --test tests/*.test.mjs`：80 项通过，检索对拍 51 个组合、633 项断言通过 |
| 阶段 0 新增保护 | `python -m unittest tests.test_capability_inventory tests.test_api_revision -q`：7 项通过 |
| 浏览器服务 | 隔离环境变量 `COLOPHON_LIBRARY` 后执行 `python run.py --browser --no-browser --port 18765`；Playwright 使用本机 Chrome，避免改动系统默认浏览器配置 |
| 浏览器路径 | 起点页 → 导入一篇分享文献 → 附加一页 PDF → 文献整理待补全队列 → 打开文献 → PDF 阅读器显示 `Phase 0 browser reading smoke test.`；无页面未处理异常 |

浏览器冒烟使用 `C:\Users\dell\OneDrive\opencode\colophon-phase0-library\` 临时书库，运行数据库、日志和截图均在仓库外，不纳入版本控制。桌面模式的基本验证路径为：`python run.py` → 工作区设置查看书库信息 → 打开书库文件夹 → 导入/选择文献 → 打开 PDF；本轮未启动实际桌面窗口，不将其记为桌面手工验收通过。

**当前启动约定**：`python run.py` 为 Windows 桌面窗口，`python run.py --browser` 为浏览器模式；默认监听 `127.0.0.1:8765`，端口占用时顺延。桌面桥只在窗口模式注入，工作区迁移、原生文件夹对话框、更新与安装不进入 HTTP API。

**审查修复与收尾（2026-12-07）**：审查发现桌面健康检查原先只做数值相等比较，会接受与整数 revision 数值相同的浮点数；已在 `run._health` 中要求 `apiRevision` 为内置 `int`（排除 `bool`）后精确匹配，并补充相同数值的错误类型回归测试。能力清单测试原先只核对分类总数，现逐项检查分类合法且唯一。上述改动只收紧密切契约保护，不改变正常启动或业务行为。

**阶段 0 结论**：测试基线可复现，浏览器文献读取通过，API 与桌面能力无遗漏，revision 规则已有文档和回归测试。加入 7 项保护测试后完整回归为 Python 120 项、Node 80 项，全部通过；`git diff --check` 通过。浏览器启动时的 revision 提示属于步骤 2.6，本阶段未提前修改前端行为。实际桌面窗口仍未启动，不记为桌面手工验收通过。

### 8.2 阶段 1 执行详情（2026-12-07）

**步骤 1.1：新增最小 HTTP Client**。新增 `web/api/client.mjs`，提供 `createApiClient({fetchImpl, timeoutMs})` 与默认 `apiClient`，本步骤没有任何业务模块改为使用它。路径按调用方传入值原样请求，默认 `/api/...` 相对路径由后续 API 模块负责；默认 `credentials: 'omit'`，不自动重试。JSON 请求体统一序列化，204 响应返回 `null`，错误统一抛出带 `kind`、`status`、可选取到的错误响应体和 `cause` 的 `ApiError`。默认超时 30 秒，超时仅中断客户端等待，错误信息明确说明服务端操作可能仍在继续；调用方取消信号也会转发。

**验证**：实施前基线为 Python 120 项、Node 80 项全部通过。新增 11 项 Node 测试覆盖 GET 默认行为、JSON 写入与自定义头、204、JSON/非 JSON HTTP 错误、网络错误、超时与计时器清理、调用方取消、非 JSON 成功响应及不自动重试。`node --test tests/api_client.test.mjs` 与完整 Node 回归均通过；`git diff --check` 通过。本步骤无用户可见行为变化，不需要浏览器手工验收。

**步骤 1.2：迁移文献读取与写入**。新增 `web/api/items.mjs`，封装文献列表读取、单篇 PATCH 与永久删除；`web/library/store.mjs` 和 `web/library/writes.mjs` 改为依赖该 API，不再拼装文献 URL 或感知 `X-Colophon-Delete` 协议头。`createWriteQueue`、乐观更新、删除集合、读写乱序保护及删除错误映射均保留；列表仍使用 `cache: no-store`，PATCH 的 JSON 请求体与路径编码不变，永久删除仍发送 `X-Colophon-Delete: permanent`。标签与分组请求仍留在原模块，属于步骤 1.3。

**验证**：新增 5 项 items API 测试，并补充删除 HTTP 错误映射、404 幂等与 PATCH HTTP 错误提示回归。文献相关定向测试 39 项通过；完整回归 `python -m unittest discover -s tests -q` 为 120 项通过，`node --test tests/*.test.mjs` 为 98 项通过。本步骤未修改后端协议或数据结构，不涉及数据迁移。

**步骤 1.3：迁移标签与分组 API**。新增 `web/api/tags.mjs`，封装标签树读取、分组创建/删除、文献标签添加/移除、标签定义保存、分组指派、更名预览/确认合并与标签删除。`web/library/tags.mjs` 改为依赖该 API，不再拼装 URL、序列化请求体或读取 HTTP 状态；`web/library/store.mjs` 的标签树读取也通过 `tagsApi.getTagTree()` 完成，`web/app.mjs` 使用默认 API 实例装配。共享写队列、乐观更新、乱序响应保护、SQLite NOCASE 重名检查、标签更名冲突确认、`expected_group_id`、指派冲突刷新及删除后文献/标签树过滤均保持不变。预期冲突由 API 转成语义化结果，业务层继续决定刷新、提示和本地状态更新。

**验证**：实施前定向基线 26 项通过。新增 15 项标签 API 测试，覆盖路径编码、方法、查询参数、JSON payload、409 冲突、指派 400/404/409、更名预览/确认、删除计数冲突和缺失接口；补充 4 项业务回归，覆盖指派冲突、合并契约、删除本地过滤、定义与分组删除。标签相关定向测试 52 项通过；完整回归 `python -m unittest discover -s tests -q` 为 120 项通过，`node --test tests/*.test.mjs` 为 117 项通过，`git diff --check` 通过。本步骤没有用户可见行为或后端协议变化，不涉及数据迁移。

### 8.3 步骤 1.4 执行详情（2026-12-07）

**批次一：元数据 API**。新增 `web/api/metadata.mjs`，封装单篇元数据抓取、刷新预览、刷新确认、字段保存与待补全队列批量抓取。`web/features/metadata/single.mjs` 与 `batch.mjs` 改为依赖该 API，不再拼装 URL、序列化 JSON 或读取 HTTP 状态。409 标识冲突、刷新计划冲突、404 文献丢失及批量补全进度处理保持原有语义；共享忙碌标记、写队列、刷新和提示流程不变。

**批次二：导入导出、文件浏览与整理 API**。新增 `web/api/imports.mjs`、`files.mjs` 与 `clean.mjs`，封装 PDF 路径/文件夹导入、分享包预览与确认导入、分享包导出、阅读器 PDF 上传、本地文件列表和整理扫描/应用。`web/features/transfer/`、阅读器上传及整理面板改为依赖对应 API，删除临时 `transfer/request.mjs`。`X-Colophon-Import` 请求头由 API 层封装；文件浏览仍只调用现有受控 `/api/fs/list`，未开放远程路径；PDF 上传继续传 FormData，分享导出继续按 Blob 下载。为支持这两种现有流程，统一 Client 增加显式 `bodyType: 'form-data'` 与 `responseType: 'blob'`，默认 JSON 行为不变。

**验证**：新增 23 项 Node 测试，覆盖元数据、导入导出、文件浏览、整理 API 的成功与失败路径，以及 Client 的 FormData/Blob 分支；定向测试 35 项通过。完整回归 `python -m unittest discover -s tests -q` 为 120 项通过，`node --test tests/*.test.mjs` 为 140 项通过，`git diff --check` 通过。本步骤没有修改后端路由、请求契约或数据库结构，不涉及数据迁移。

### 8.4 步骤 1.5 执行详情（2026-12-07）

**AI、会话与设置 API**。新增 `web/api/ai.mjs` 与 `web/api/settings.mjs`，封装 AI 问答、会话历史读取、模型设置读取与保存。`web/features/ai/conversation.mjs`、`list-questions.mjs` 和 `web/features/settings/model.mjs` 改为依赖语义化 API，不再拼装 URL、序列化 JSON、读取 HTTP 状态或直接访问 `fetch`；`web/app.mjs` 使用默认 API 实例装配。问答仍发送原有 `question`、`itemIds`、`conversationId`、`includeCitations` 字段，设置仍通过同一 `/api/settings/ai` 保存或清除 Key，后端路由与数据库结构未改动。

**行为与安全保持**：API Key 仅存在于发往本地书库的设置保存请求体中，不写入日志、本地存储或前端状态；设置失败只显示原有通用提示，不暴露请求详情。问答沿用服务端错误详情与无效回答提示，不自动重试；无效会话历史仍不阻止开始新对话，离线设置读取仍保留默认值。为保持长问答原有行为，统一 Client 支持单请求 `timeoutMs` 覆盖，AI 问答设为 `0`，不使用通用 30 秒等待超时；超时仍只表示停止等待，不代表服务端操作已取消。

**验证**：新增 6 项 AI API、5 项设置 API 与 1 项 Client 超时覆盖测试；原有问答测试改为经过真实 API/Client 注入，继续覆盖两种引用模式、无效成功响应、乱序请求与存储保护。定向测试 27 项通过；完整回归 `python -m unittest discover -s tests -q` 为 120 项通过，`node --test tests/*.test.mjs` 为 152 项通过。使用隔离临时书库和本机 Chrome 运行 `tests/phase4_reader_browser.py` 与 `tests/phase5_management_browser.py`，单篇/列表问答、真实会话恢复、模型保存/清除 Key、失败与焦点路径全部通过。本步骤无用户可见协议变化，不涉及数据迁移。

### 8.5 步骤 1.6 执行详情（2026-12-07）

**检索与迁移结论**：`web/api/` 是唯一允许出现 `fetch`、`/api/` URL、`X-Colophon-*` 协议头和 `api/client.mjs` 导入的前端目录。业务模块剩余的直接通信只有启动健康检查与 PDF.js 文件流：健康检查迁入 `web/api/health.mjs`，保持独立轻量 GET、原始响应对象和原有尽力获取失败语义，不引入 JSON Client 的超时或错误转换；PDF 文件 URL 迁入 `web/api/files.mjs:itemFileUrl`，由阅读器和整理预览注入 `createPdfDocument`。PDF.js 仍通过 `getDocument` 直接读取文件流，因此明确保留为资源加载例外，并在代码中注释说明。静态资源路径（PDF.js Worker 等）与 Blob 下载保持原有资源定位方式。

**错误边界**：`web/library/store.mjs` 与 `writes.mjs` 不再直接导入 HTTP Client 的 `ApiError`，改由 `web/api/items.mjs` 导出的 `isItemsHttpError` 判断文献请求失败；原有 403/404/409 删除提示、404 幂等和保存失败恢复语义不变。

**保护网**：新增 `tests/test_frontend_communication_boundary.py`，扫描 `web/api/` 外的 `.mjs` 可执行代码，禁止直接 `fetch`、API URL、特殊协议头、`XMLHttpRequest` 和 Client 导入，同时固定健康检查轻量实现与 PDF.js 直接流加载例外。新增健康检查、PDF 文档 URL 注入、文件 URL 编码和文献错误谓词的 Node 回归测试。

**验证**：完整回归 `python -m unittest discover -s tests -q` 为 123 项通过，`node --test tests/*.test.mjs` 为 157 项通过。使用隔离临时书库和本机 Chrome 运行 `tests/phase4_reader_browser.py` 与 `tests/phase5_management_browser.py`，PDF 页面/文本/缩放/旋转、缺失与损坏文件、阅读器 AI、整理扫描/预览/批量应用、设置与退出流程全部通过。本步骤不改变后端路由、请求契约或数据库结构，不涉及数据迁移。

### 8.6 阶段 1 审查修复（2026-12-07）

**问题与修复**：审查发现 Blob 分支原先直接返回 `response.blob()`，异步函数会先执行 `finally` 清除超时计时器，导致响应体读取不受等待超时约束，读取失败也绕过统一错误分类。现改为 `return await response.blob()`，让 Blob 读取完整纳入 Client 的超时、取消与异常分类边界；不改动任何请求路径、方法、payload 或业务处理。

**回归验证**：新增 Blob 读取失败分类、Blob 读取超时两项测试；Client 定向测试 16 项通过，完整 Node 回归 159 项通过，Python 回归 123 项通过，`git diff --check` 通过。阶段 1 审查问题已全部修复，无剩余阻塞项。

### 8.7 步骤 2.1 执行详情（2026-12-07）

**规则与组织**：请求模型统一使用 `PascalCase + In`，响应模型统一使用 `PascalCase + Out`，嵌套请求对象同样使用 `In`。阶段 2 的 HTTP JSON 契约模型继续集中放在 `app/api/schemas.py`，路由模块只导入使用，不在本步骤拆分 Schema 目录。JSON 字段名保持现有 snake_case / camelCase 混用契约，不引入全局别名生成器；确需 Python 属性与 JSON 字段不同时，只使用显式别名并维护序列化契约。

**代码调整**：将内部模型 `ItemPatch` 重命名为 `ItemPatchIn`，将嵌套请求模型 `CleanOp` 重命名为 `CleanOpIn`，同步更新文献 PATCH 路由引用。请求路径、方法、JSON 字段、Pydantic 校验规则和业务处理均未改变。

**保护网**：新增 `tests/test_api_schema_contract.py`，检查 `schemas.py` 中所有契约模型均带 `In` / `Out` 后缀，并逐项固定 18 个请求模型在 OpenAPI 中的 JSON 字段名，防止后续统一 Python 命名时误改历史请求契约。

**验证**：新增契约测试 2 项通过；完整回归 `python -m unittest discover -s tests -q` 为 125 项通过，`node --test tests/*.test.mjs` 为 159 项通过，`git diff --check` 通过。本步骤无用户可见行为变化，不涉及数据迁移。

### 8.8 步骤 2.2 执行详情（2026-12-07）

**模型与接入**：在 `app/api/schemas.py` 新增 `ItemTagsOut`、`ItemOut`、`ItemListOut`、`TagOut`、`UnfiledTagOut`、`TagGroupOut`、`TagTreeOut`，显式声明可空的 `abstract`、`year`、`topicGroups` 元素、列表字段及默认值。组内标签保持不含 `group_id`，未分组标签保持显式 `group_id: null`，不为形状统一而增删历史字段。

**额外字段策略**：`ItemOut` 使用 `extra="allow"`，保留文献响应可能追加的扩展字段，避免响应模型静默丢数据；标签树及列表包装结构使用 `extra="forbid"`，出现未声明字段时直接暴露契约偏差。未修改 `repo`、数据库或前端消费逻辑。

**路由调整**：仅对 `GET /api/items`、`GET /api/items/{item_id}`、`GET /api/tags` 声明 `response_model`，路径、方法、请求参数和响应 JSON 字段名保持不变。其他返回文献对象的写入接口留待后续步骤统一覆盖。

**保护网**：扩展 `tests/test_api_schema_contract.py`，固定响应模型字段集和三个路由在 OpenAPI 中的响应模型引用；新增 `tests/test_item_tag_response_contract.py`，覆盖空列表、缺失可选元数据、完整文献列表与详情、完整标签树、文献扩展字段透传及标签额外字段拒绝。

**验证**：定向 11 项测试通过；完整回归 `python -m unittest discover -s tests -q` 为 134 项通过，`node --test tests/*.test.mjs` 为 159 项通过，`git diff --check` 通过。测试环境存在既有的 TestClient/httpx 弃用警告及 PDF 测试夹具的 EOF 提示，不影响结果。本步骤无用户可见行为变化，不涉及数据迁移。

### 8.9 步骤 2.3 执行详情（2026-12-07）

**迁移批次**：依次为元数据、导入分享、AI 会话/设置、整理，最后补齐步骤 2.2 尚未覆盖的文献写入/上传、标签写入/查询与健康检查。所有模型继续集中在 `app/api/schemas.py`，统一使用 `*Out` 后缀；34 个 JSON 成功响应均通过 `response_model` 声明，`GET /api/items/{item_id}/file` 与 `POST /api/share/export` 仍为文件/原始 `Response`，不包装为 JSON 模型。动态 HTTP 错误继续使用现有 `HTTPException(detail=...)` 结构。

**字段与兼容性**：保持现有 snake_case / camelCase 字段、可空值和状态码不变。元数据报告区分 `no-id` 早退与正常报告两种形状；候选、`meta` 和 AI coverage 的可选字段在需要时使用 `response_model_exclude_unset=True`，避免模型给旧响应补出 `null`。`meta`、报告和 coverage 使用受控扩展保留 `patent`、`conflict`、`batchCount`、`pdfFallback` 等动态字段；固定结构使用 `extra="forbid"`，出现未声明字段时暴露契约偏差。导入结果与 PDF 上传按 `status` 使用联合类型，不把不同状态的字段合并成可空大对象。

**模型覆盖**：新增元数据报告/刷新/批量抓取，导入结果/分享导入/文件列表，AI 设置/引用/coverage/问答/会话，整理扫描/应用，以及标签平铺与写入、文献删除/上传/待补全队列、健康检查等响应模型。复用 `ItemOut`、`ItemListOut`，未修改请求模型、业务逻辑、数据库或前端消费代码；本步骤只增加契约约束，不升级 `API_REVISION`。

**历史会话兼容**：当前 AI 响应使用严格的 citation 与 coverage 模型；会话恢复直接读取历史持久化 JSON，因此单独使用允许缺省和扩展的 `ConversationScopeOut`、`ConversationCitationOut`、`StoredAICoverageOut`，并纳入数据库允许的 `system` 角色。继续通过 `response_model_exclude_unset=True` 原样返回旧形状，不补齐默认字段或在线迁移历史数据。

**保护网**：扩展 `tests/test_api_schema_contract.py`，固定新增模型的 JSON 字段集、34 个 JSON 路由的模型引用以及两个流/下载路由的例外；新增元数据、导入分享、会话、整理、写入五组响应契约测试，共 23 项，覆盖空结果、完整数据、可空字段、动态字段透传、状态联合、额外字段拒绝、真实 SQLite 旧会话和既有错误结构。

**验证**：五个资源批次分别运行定向测试；完整回归 `python -m unittest discover -s tests -q` 为 158 项通过，`node --test tests/*.test.mjs` 为 159 项通过，`git diff --check` 通过。OpenAPI 核对为 34 个具名 JSON 响应模型、2 个流/下载例外。另使用隔离临时书库和本机 Chrome 运行 `tests/phase5_management_browser.py`，标签、元数据、批量补全、整理、设置及退出流程全部通过。本步骤无用户可见行为变化，不涉及数据迁移。

### 8.10 步骤 2.4 执行详情（2026-12-07）

**生成链路**：新增 `scripts/generate_api_types.py`，一条命令 `python scripts/generate_api_types.py` 从 FastAPI 实时 OpenAPI 生成 `web/api/generated/openapi.json` 和 `web/api/generated/schema.d.ts`。生成器只使用 Python 标准库，不引入 Node 依赖、包管理器或完整 TypeScript 工具链；组件和字段排序固定，JSON 使用稳定缩进与 UTF-8 换行，确保重复生成字节一致。

**类型边界**：声明覆盖全部 76 个 OpenAPI 组件，包括请求模型、响应模型、状态联合、可空字段、数组、受控扩展字段和上传文件的 `Blob` 形状。`additionalProperties: true` 生成 `[key: string]: unknown`，保留动态扩展；未知结构性 Schema 关键字直接报错，避免生成器静默遗漏契约。文件头标明生成命令和“不手工编辑”，README 同时约定输出目录、评审要求及 `--check` 提交前/CI 检查命令。

**隔离与保护**：脚本在临时书库中导入应用并导出 Schema，不读取或修改用户配置的书库。新增 `tests/test_generated_api_types.py`，检查已提交产物与实时 OpenAPI 一致、重复生成可复现、组件声明无遗漏、必需/可空/联合/扩展/二进制类型转换正确、过期检查有效，以及 CLI 检查不触碰配置书库。

**验证**：`python scripts/generate_api_types.py --check` 通过；新增 8 项测试通过；完整回归 `python -m unittest discover -s tests -q` 为 166 项通过，`node --test tests/*.test.mjs` 为 159 项通过，`git diff --check` 通过。测试环境仍有既有的 TestClient/httpx 弃用警告与 PDF 夹具 EOF 提示，不影响结果。本步骤只新增契约产物和生成/检查工具，不改变接口行为或数据库结构。

### 8.11 步骤 2.5 执行详情（2026-12-07）

**检查范围与命令**：新增 `package.json`、`package-lock.json` 与 `web/api/tsconfig.json`，固定 TypeScript 5.9.3 为开发依赖；`npm ci` 后执行 `npm run check:api`，仅严格检查 `web/api/*.mjs` 和生成声明，不把其他业务模块纳入检查。`node_modules/` 不纳入版本控制。README 记录安装、检查命令和 API 边界范围。

**类型接入**：为 Client、文献、标签、元数据、导入分享、文件、整理、AI、设置及健康检查模块补充生成类型引用和关键函数 JSDoc。Client 请求路径限定为生成的 `ApiRequestPath`，公开 API 函数声明请求 payload 与响应类型，`ApiError` 明确错误分类、HTTP 状态和动态错误详情。生成器从同一 OpenAPI 文档追加 `ApiPath`、`ApiDynamicPath` 与 `ApiRouteTemplate` 声明：静态路由可直接传入，动态路由必须经 `buildApiPath` 按 OpenAPI 模板构造，避免 unrestricted `${string}` 接受不存在后缀或显式断言掩盖路径拼写错误。生成方式仍保持自动生成、不手工编辑。

**保护网与行为保持**：新增 `tests/test_frontend_api_types.py` 固定 API-only 检查配置，并使用负向夹具证明错误路径、带不存在后缀的动态路径、错误路由模板、错误 payload 字段类型和不存在的响应字段会被 TypeScript 拒绝；生成器测试补充路由字面量、路径参数和非法路径保护。Client 测试覆盖路由构造器的参数替换、查询串和缺失参数失败。现有请求路径、方法、请求头、payload 与响应处理保持不变；仅为使类型收窄更明确而省略未定义的 JSON 字段、对计数查询参数显式字符串化，序列化结果不变。

**验证**：`npm run check:api` 零错误；类型负向测试与生成器定向测试 12 项通过；完整回归 `python -m unittest discover -s tests -q` 为 170 项通过，`node --test tests/*.test.mjs` 为 161 项通过，`python scripts/generate_api_types.py --check` 与 `git diff --check` 通过。测试环境仍有既有的 TestClient/httpx 弃用警告和 PDF 夹具 EOF 提示，不影响结果。本步骤无用户可见行为变化，不涉及数据迁移。

### 8.12 步骤 2.6 执行详情（2026-12-07）

**契约保护**：复用并核对步骤 2.2–2.3 的响应契约测试，关键字段集、类型、可空值、状态联合、动态扩展和错误结构均由稳定断言保护，不使用整个响应的全量快照。生成器新增 `web/api/generated/revision.mjs`，从 `app.API_REVISION` 自动产生前端预期值，并纳入现有 `--check`；发布构建在打包前也会拒绝过期产物。

**浏览器启动门禁**：新增 `web/startup.mjs`，在任何文献、标签或设置请求之前调用 `/api/health`。`web/api/health.mjs` 同时校验 `ok === true`、`app === "Colophon"`、内置整数类型的精确 revision 和非空 `startupId`；网络/HTTP 失败仍进入可重试离线页，revision、身份或健康字段无效则进入“本地服务版本与页面不匹配”提示页，不静默启动业务。预期 revision 只来自生成模块，不接受 URL 参数覆盖。

**测试与 CI**：Node 测试覆盖精确匹配、高低 revision、字符串/浮点/布尔类型、缺失字段、错误身份、 malformed JSON、HTTP/网络失败，以及 mismatch 时业务回调零调用；起点页测试覆盖 mismatch 提示、后台库更新不覆盖提示和重试恢复。浏览器回归实际拦截 `/api/health`，确认 mismatch 时没有 `/api/items`、`/api/tags` 或设置请求，重试后正常进入空书库引导。新增 `.github/workflows/ci.yml`，在 Windows 上依次执行 Python、Node、OpenAPI/revision 产物检查和 API 类型检查；release 工作流同步执行这些检查。

**验证**：`python -m unittest discover -s tests -q` 为 171 项通过，`node --test tests/*.test.mjs` 为 171 项通过，`npm run check:api` 与 `python scripts/generate_api_types.py --check` 通过，`git diff --check` 通过。使用隔离书库和本机 Chrome 运行 `tests/phase7_search_entry_browser.py`，revision mismatch/retry、离线重试、起点页、检索、整理、响应式和焦点回归全部通过且无页面错误。本步骤不改变接口字段、状态码或 `API_REVISION = 2`，不涉及数据迁移。

### 8.13 阶段 2 审查修复与收尾（2026-12-08）

**动态路径编码**：`buildApiPath` 现在接收原始路径参数，在 API 边界统一调用 `encodeURIComponent`，并拒绝未知参数名。所有文献、标签、分组、会话、元数据与文件 API 调用改为直接传原始 ID，避免调用方遗漏编码或二次编码。Node 回归覆盖斜杠、空格、问号、井号、查询串、缺失参数和未知参数。

**操作级类型契约**：生成器从 OpenAPI 的每个 operation 生成 `ApiOperationMap`，将路径、HTTP 方法、请求体和响应体关联起来；`ApiBuiltPathMap` 保留 `buildApiPath` 的精确路由类型。Client 的泛型请求根据路径与方法选择对应契约，错误方法、错误 payload 和错误响应字段都会被静态拒绝。API 模块移除冗余的响应断言，直接使用操作级推断结果；无请求体的元数据抓取改为不发送空 JSON 对象，与 OpenAPI 保持一致。

**严格响应校验**：所有 `*Out` 响应模型启用 Pydantic `strict=True`。已知字段不再把字符串数值等错误类型静默转换为合法 JSON；文献、元数据、AI coverage 等动态扩展字段仍按既有 `extra="allow"` 策略保留。新增测试逐一检查响应模型严格配置，并覆盖文献年份和整理计数的错误类型拒绝。

**验证**：`python -m unittest discover -s tests -q` 为 173 项通过；`node --test tests/*.test.mjs` 为 171 项通过；`npm run check:api`、`python scripts/generate_api_types.py --check` 与 `git diff --check` 均通过。阶段 2 审查发现的三项问题已全部修复，无剩余阻塞项。

### 8.14 步骤 3.1 执行详情（2026-12-08）

**集中配置**：新增 `web/config.mjs`，默认 `staticBaseUrl = '/static'`、`apiBaseUrl = ''`，分别生成静态资源地址与 `/api/...` 请求地址。配置只接受根相对路径或显式 HTTP(S) API 地址，拒绝凭据、查询串、片段、反斜杠、协议相对地址及非 HTTP(S) 协议；不读取 URL 参数、localStorage 或其他页面输入。当前通过受控源码常量配置，后续构建工具可注入同样的受控覆盖值。

**静态 URL 核对**：`web/index.html` 的 12 个样式表、PDF.js 脚本与模块入口改为文档相对的 `./static/...`；在当前 `/` 入口下解析结果与原有 `/static/...` 完全一致，同时避免页面自身重复依赖站点根路径。ES Module 内部原本均为相对导入，保持不变；CSS 无 `url(...)` 资源依赖。PDF.js Worker 改为通过 `staticUrl()` 生成，默认仍为 `/static/vendor/pdfjs/pdf.worker.min.js`。favicon 仍由现有后端 `/favicon.ico` 路由提供，页面未显式引用根路径。

**API 地址核对**：统一 Client、轻量健康检查与 PDF.js 文件流 URL 均接入 `apiBaseUrl`；默认仍分别为 `/api/...`、`/api/health` 与 `/api/items/{id}/file`，路由模板、路径参数编码、查询串、请求方法与 payload 不变。未开放 CORS，也未增加远程地址选择入口；绝对 API 地址只属于明确的部署配置。

**保护网**：新增 `tests/frontend_config.test.mjs` 与 `tests/test_frontend_resource_config.py`，覆盖默认地址、受控代理前缀/绝对地址、非法配置拒绝、入口资源存在性、Worker 配置来源及 CSS 根路径检查；扩展 Client、健康检查和文件流测试，验证配置地址与原有默认行为。

**验证**：完整回归 `python -m unittest discover -s tests -q` 为 177 项通过，`node --test tests/*.test.mjs` 为 177 项通过，`npm run check:api` 与 `git diff --check` 通过。使用隔离书库和本机 Chrome 运行 `tests/phase4_reader_browser.py`，PDF 页面/文本/缩放/旋转、缺失与损坏文件、阅读器 AI、焦点及文件流回归全部通过。本步骤无用户可见行为变化，不涉及数据迁移；回滚时恢复默认配置常量及入口相对路径即可。

### 8.15 步骤 3.2 执行详情（2026-12-08）

**最小方案**：新增 `scripts/dev-web-server.mjs`，只使用 Node 内置 `http`、`fs` 和路径模块；不引入 Vite、打包器或新的 npm 依赖。`package.json` 新增 `npm run dev:web`，默认监听 `127.0.0.1:5173`，将 `/api`、`/api/...` 及原始查询串流式转发到 `127.0.0.1:8765`。请求体、上传内容、二进制响应和 AI 流式响应均不在代理中缓冲，保留业务请求方法与自定义头，过滤逐跳头并重写上游 Host。

**静态资源与安全边界**：入口直接读取 `web/index.html`，`/static/...` 复刻现有 FastAPI 挂载规则并映射到 `web/` 根目录；CSS、ES Module、PDF.js 和图标使用对应 MIME 类型，统一返回 `no-store, must-revalidate` 以支持修改后刷新。路径解码失败、空字节、反斜杠、目录穿越和符号链接越界均被拒绝；只接受 GET/HEAD 静态请求，不提供 SPA 回退。服务器仅监听回环地址，API 目标只允许显式 HTTP 回环源，不读取页面参数，也不开放 CORS。后端未启动时静态页面仍可访问，API 返回带启动提示的 502。

**开发流程**：README 新增双终端命令：`python run.py --browser --no-browser --port 8765` 与 `npm run dev:web`；记录默认端口、`--port` / `--api-url` 选项、静态映射和回退到 `python run.py --browser` 的方式。此开发服务器不替代阶段 3 的发布目录与生产反向代理。

**保护网与验证**：新增 `tests/dev_web_server.test.mjs` 六项集成测试，覆盖入口/MIME/禁缓存、HEAD、静态修改免重启、非法路径与请求方法、API 路径/查询/方法/头/二进制体透传、多 Set-Cookie、后端 409 原样透传和 502、CLI 默认值与回环限制。完整回归 Python 177 项、Node 183 项通过，`npm run check:api`、`python scripts/generate_api_types.py --check` 与 `git diff --check` 通过。使用隔离书库和本机 Chrome 同时启动真实 FastAPI 与开发服务器，页面进入 `data-app-startup="ready"`，浏览器 `/api/items` 经代理返回 200，`/static/app.mjs` 返回 200，无页面未处理异常。本步骤不改变后端协议、数据库或生产行为，不涉及数据迁移；回滚时删除脚本与 `dev:web` 即可继续使用同源模式。

### 8.16 步骤 3.3 执行详情（2026-12-08）

**发布边界**：`web/` 继续作为源码开发目录。入口、favicon、根目录运行时模块与样式，以及 `api/`、`features/`、`library/`、`styles/`、`ui/`、`vendor/` 中的运行时 JS/CSS/HTML/图片/字体属于可发布资源。`api/tsconfig.json`、`openapi.json`、`schema.d.ts` 保留在源码树供检查使用，不复制；测试目录、source map、空文件和符号链接同样排除。运行时门禁依赖的 `api/generated/revision.mjs` 是必发布文件。

**统一命令**：`npm run build:web` 调用无第三方依赖的 `scripts/build-web.mjs`，校验后通过同父目录暂存目录替换 `dist/web/`；`npm run check:web` 不修改产物，逐文件比较内容并拒绝缺失、新增或过期文件。支持 `--out <目录>`，并禁止输出覆盖项目根目录或 `web/` 源码树。发布前检查入口、HTML 本地引用、模块导入、CSS `url()`、`staticUrl()`、PDF.js 主库与 Worker、favicon、revision；类型专用 JSDoc 导入不视为运行时依赖。

**构建接入**：`build.ps1` 在 PyInstaller 前生成静态产物，`Colophon.spec` 从 `dist/web/` 收集到 `_internal/web/`，桌面 `/static` 映射保持不变。README 记录发布白名单、命令、生成物规则及当前 `/static` 前缀限制；本步骤不实现后端指定静态目录或反向代理，留待 3.4 / 3.5。

**验收与回滚**：实际生成 79 个文件，`check:web` 通过；新增五项 Node 测试覆盖白名单、漂移检测、校验失败不覆盖旧产物、缺失资源/Worker 配置/路径穿越及输出目录保护。完整回归 Python 177 项、Node 188 项通过，API 类型检查和生成产物检查通过。未运行完整 Inno Setup 安装包构建。回滚时将 `Colophon.spec` 恢复为收集 `web/`，移除 `build.ps1` 中的静态构建调用及新脚本即可；`dist/` 已 gitignore。

### 8.17 步骤 3.5 执行详情（2026-12-08）

**示例与文档**：新增 Nginx `server {}` 与 Caddy 独立 `Caddyfile` 模板，均将 `/`、`/static/*`、`/favicon.ico` 指向 `dist/web/`，并把 `/api/*` 保留原路径和查询串转发到回环地址 `127.0.0.1:8765`。代理默认监听 `127.0.0.1:8080`，关闭静态缓存，不开放 CORS、不提供 SPA 回退、目录列表或 `/design` 代理。Nginx 关闭请求/响应缓冲并延长 AI 超时；Caddy 使用 `flush_interval -1`。上传代理上限示例为 100 MiB，不替代应用自身校验。

**部署约定**：`docs/same-origin-reverse-proxy.md` 记录静态构建、API 启动、路径映射、代理安装/校验/回滚和本地验收命令，README 增加文档与模板入口。文档明确 `.mjs` 的 MIME 配置：Nginx 自带类型表可能缺省，需在 `http {}` 的 `include mime.types;` 后追加 `types { application/javascript mjs; }`。安全边界明确后端只监听回环或另行设计的受控网络，不公开本地文件浏览接口；示例不含认证/TLS，不能直接作为公网安全方案。

**验证**：使用仓库外隔离书库启动真实 FastAPI（18765）与 Nginx 1.28.0（18080）。`nginx -t` 通过；首页、`/static/app.mjs`、favicon、`/api/health`、`/api/items` 均返回 200，`.mjs` 返回 `application/javascript`，未知路径与 `/design` 返回 404。经代理创建并删除测试分组成功，确认 JSON 请求体和 DELETE 方法透传。本机 Chrome 打开代理首页进入 `data-app-startup="ready"`，健康检查 revision 为 2，无页面未处理异常。完整回归 Python 184 项、Node 188 项、API 类型检查、OpenAPI 产物检查、静态构建检查与 `git diff --check` 均通过。Caddy 官方二进制下载受网络连接重置影响，未完成本机 `caddy validate` 或运行验证，文档保留明确的本地验收步骤；不将其记为已验证。

**回滚与范围**：删除模板、部署文档与 README 入口即可，无产品代码、接口契约、数据库或安装包构建变化。开发服务器和桌面同源模式不受影响。

### 8.18 步骤 3.6 执行详情（2026-12-08）

**模式与进程**：README 新增速查表，明确源码同源开发（FastAPI `8765`）、前后端分离开发（FastAPI `8765` + Node `5173`）、桌面安装包（运行时 exe 内 FastAPI `8765`，由窗口访问）和独立静态部署（FastAPI `8765` + Nginx/Caddy `8080`）各自的进程、访问地址、静态资源来源与前置条件。说明默认端口可用 `--port` / `COLOPHON_PORT` 调整，非 `--reload` 模式端口占用时以启动日志中的顺延结果为准。

**命令与产物**：源码运行明确普通模式不需要 Node；分离开发、静态构建和类型检查需要 Node.js 22。保留并核对 `dev:web`、`build:web`、`check:web`、`check:api` 与 `generate_api_types.py --check` 的实际命令；记录 `web/`、`dist/web/`、`_internal/web/` 的来源与“不手工编辑”规则。安装包章节补齐 Python、Node、PyInstaller 和 Inno Setup 前置条件，说明 `build.ps1` 的依赖安装、产物检查、静态构建、`-Python` 与 `-SkipDependencies` 行为。

**配置与回退**：记录 `COLOPHON_WEB_DIR`、`COLOPHON_LIBRARY`、`COLOPHON_PORT`、`COLOPHON_DEBUG` 的用途；分离开发通过停止 Node 与 API 后运行 `python run.py --browser` 回退；安装包回退需重新构建并替换发布文件；独立部署通过停止代理并移除配置回退。反向代理文档改为先检查生成产物再构建/校验，明确代理模式无需设置 `COLOPHON_WEB_DIR`，并将 Caddy 配置路径示例改为 `%USERPROFILE%`，避免依赖特定用户目录。

**验证**：在 Node v24.18.0、Python 3.10.0 环境按文档运行 `npm.cmd run build:web` 与 `npm.cmd run check:web`，79 个文件生成且一致性检查通过。使用仓库外隔离书库在 `18765` 启动真实 FastAPI、在 `15173` 启动真实 Node 开发服务器；首页、`/static/app.mjs`、`/static/api/generated/revision.mjs` 与经代理的 `/api/health` 均返回 200，健康检查 `ok=true`、`apiRevision=2`，结束后已停止测试进程。`git diff --check` 通过。本步骤仅修改文档与计划记录，无产品代码或接口行为变化；如需回滚文档，恢复本次修改前的 README 和部署文档即可。

### 8.19 阶段 3 审查修复与收尾（2026-12-08）

**开发服务器边界**：`scripts/dev-web-server.mjs` 只公开 `/`、`/favicon.ico` 和 `/static/*`，根目录模块、配置文件、`/static` 与 `/static/`、目录入口和未知路径均返回 404，不再提供目录 index 回退。字符串与 `URL` 实例形式的 API 目标统一经过回环 HTTP origin 校验，不能再通过直接传 `URL` 绕过协议、主机、路径或凭据限制。新增根文件、目录和恶意 `URL` 对象回归用例。

**静态前缀决定**：阶段 3 保持 `/static` 为唯一静态挂载，不引入尚未贯通 HTML、Python、开发服务器和代理的构建时配置机制。`web/config.mjs` 导出固定 `STATIC_BASE_URL`；`staticBaseUrl` 的非 `/static` 覆盖会明确报错，`apiBaseUrl` 仍支持受控根相对路径或显式 HTTP(S) 地址。入口 14 个资源、PDF.js Worker 与代理继续使用同一映射。

**发布校验与恢复**：`scripts/build-web.mjs` 的模块依赖扫描扩展到 `.js`，入口资源只从实际 `script` / `link` 标签提取并忽略 HTML 注释；空的可选资源按文档排除，必需资源为空仍报错。发布切换改为“完整暂存树 → 旧产物备份 → 安装新树”，安装失败自动恢复旧产物，恢复失败则保留备份并报告路径；明确该过程不是跨平台原子替换，文档要求发布窗口内短暂停止访问。新增普通 JS 导入、注释资源、安装失败恢复及恢复失败保留备份测试。输出位置继续拒绝项目根、源码树、文件与符号链接。

**代理公开范围**：Nginx 使用精确首页/favicon、`/static/` 文件路由与 404 兜底，拒绝目录及无尾斜杠目录重定向；Caddy 使用具名精确首页/favicon 匹配器，并只对构建发布的扩展名开放 `/static/*`。文档明确构建器是发布内容白名单，Nginx 不冒充文件类型白名单，代理不公开 `/app.mjs`、`/config.mjs`、`/static/` 或 `/design`。

**持续集成**：CI 与 release 回归步骤在 API 类型检查后增加 `build:web` 和 `check:web`，防止发布产物校验未进入自动检查。

**验证**：完整回归 `python -m unittest discover -s tests -q` 为 184 项通过，`node --test tests/*.test.mjs` 为 191 项通过；`npm run check:api`、`python scripts/generate_api_types.py --check`、`npm run build:web`、`npm run check:web` 与 `git diff --check` 均通过。使用隔离书库同时启动真实 FastAPI 与 Node 开发服务器，首页、favicon、静态模块、健康检查和文献列表返回 200，根文件与目录路径返回 404，健康检查 `apiRevision=2`。Nginx 本地配置校验和公开路径冒烟通过，包含无尾斜杠目录 404；Caddy 已完成静态语法与路由审查，但本机二进制下载超时，仍未完成 `caddy validate` 与运行验证，不将其记为已验证。未运行完整 Inno Setup 安装包构建。本步骤不改变 API 契约、数据库或桌面默认行为，不涉及数据迁移。

### 8.20 步骤 4.1 执行详情（2026-12-08）

**能力描述**：在现有平台适配层 `web/features/settings/desktop.mjs` 新增 `DESKTOP_CAPABILITIES` 与 `capability(name)` / `capabilities()`。`workspace` 映射工作区信息、选择、启动和启动确认方法，`updates` 映射状态、检查、下载和安装方法，`openFolder` 单独映射打开书库文件夹方法；业务组件无需自行拼接 `workspace_`、`update_` 前缀即可查询语义化能力。

**解析规则**：未检测到 `window.pywebview` 时返回 `unavailable` 并说明仅桌面安装版提供；检测到桌面桥但尚未收到 `pywebviewready` 时返回 `pending`；就绪后要求声明方法全部为函数，否则返回 `unavailable` 并列出 `missingMethods`，完整时返回 `available`。未知能力名称一律失败关闭。就绪事件只表示桥已注入，不替代实际方法存在性检查。

**兼容边界**：保留 `has()`、`call()`、`onReady()`、`onWorkspaceUpdated()` 的原有签名和行为，工作区与更新设置仍使用旧动态调用，分别留待步骤 4.2、4.3 迁移。本步骤不修改后端桥、HTTP API、数据库或用户可见行为。

**保护网与验证**：新增 `tests/desktop_capabilities.test.mjs` 9 项测试，覆盖能力分组、浏览器无桥、桌面就绪前等待、桥延迟注入、就绪后可用、部分桥独立能力与缺失方法、就绪事件但无 API、未知能力和旧入口兼容。完整回归 `python -m unittest discover -s tests -q` 为 184 项通过，`node --test tests/*.test.mjs` 为 200 项通过；`npm.cmd run check:api`、`python scripts/generate_api_types.py --check`、`npm.cmd run build:web` 与 `npm.cmd run check:web` 均通过（79 个静态文件）。本步骤无用户可见变化，未启动实际桌面窗口；回滚时保留旧适配器函数并移除新增能力描述与测试即可。

### 8.21 步骤 4.2 执行详情（2026-12-08）

**语义化适配**：在 `web/features/settings/desktop.mjs` 新增 `workspaceInfo()`、`openWorkspaceFolder()`、`chooseWorkspace()`、`startWorkspaceMigration()` 和 `confirmWorkspaceStarted()`。方法按 `workspace` / `openFolder` 能力描述先检查桌面桥就绪状态和所需方法存在性，再调用对应 `WorkspaceBridge` 方法；业务模块不再拼接 `workspace_` 方法名。`web/features/settings/workspace.mjs` 与 `web/app.mjs` 的启动确认逻辑已迁移到这些入口。

**错误与流程边界**：能力不可用或桥未就绪时返回统一 `{error}` 对象，不调用原生方法；原生 Promise 异常转换为可读 `{error}`，空结果归一为 `{}`。浏览器工作区说明、选择预览、取消、迁移前退出锁、启动确认和旧副本异步清理流程保持不变。适配层仍只调用桌面桥，未向 HTTP API 增加迁移操作。

**验证**：`tests/desktop_capabilities.test.mjs` 增至 13 项，新增语义方法映射、部分桥失败关闭、浏览器与 pending 状态、异常和空结果归一化覆盖。完整回归 `python -m unittest discover -s tests -q` 为 184 项通过，`node --test tests/*.test.mjs` 为 204 项通过；使用系统 Chrome 和仓库外临时书库运行 `tests/phase5_management_browser.py`，设置降级、桥事件、迁移确认、退出锁及更新等待回归通过。`npm.cmd run check:api`、`python scripts/generate_api_types.py --check` 和 `npm.cmd run build:web` 均通过（79 个静态文件）。未启动实际桌面窗口，不将模拟桥回归记为桌面手工验收。回滚时恢复设置模块和启动确认的直接调用，并保留后端桥不变。

### 8.22 步骤 4.3 执行详情（2026-12-08）

**语义化适配**：在 `web/features/settings/desktop.mjs` 新增 `updateStatus()`、`checkForUpdates()`、`downloadUpdate()`、`installUpdate()`，统一通过 `updates` 能力描述检查桥就绪状态和所需方法，再调用对应 `WorkspaceBridge` 方法。`web/features/settings/update.mjs` 的状态刷新与动作分发改为这些语义入口，不再拼接 `update_` 方法名；更新仍不进入业务 HTTP API。

**流程与降级**：保留 3 秒首次后台检查、每小时检查间隔、检查中/下载中 500ms 状态轮询、更新提示延迟、忙碌按钮、安装前退出锁与写入队列等待。无桌面桥或桥缺少更新方法时统一返回并显示「仅桌面安装版提供。」；桥未就绪时显示等待说明且不启动后台检查，就绪后由现有 `onReady` 流程刷新并启动检查。能力失败与原生异常统一返回 `{error}`，空结果归一为 `{}`，不暴露额外本地路径信息。

**保护网与验证**：`tests/desktop_capabilities.test.mjs` 新增 4 项更新适配测试，`tests/update_settings.test.mjs` 新增 5 项设置回归，覆盖语义方法映射、浏览器/pending/部分桥降级、异常与空结果、状态轮询、动作映射及错误恢复；原有写入队列测试改用语义 mock，浏览器管理回归补齐完整更新桥并断言统一降级文案。完整回归 `python -m unittest discover -s tests -q` 为 184 项通过，`node --test tests/*.test.mjs` 为 213 项通过；系统 Chrome 与仓库外临时书库运行 `tests/phase5_management_browser.py`，设置降级、桥事件、更新轮询、退出锁、批量写入等待与状态恢复均通过，无页面未处理异常。`npm.cmd run check:api`、`python scripts/generate_api_types.py --check`、`npm.cmd run build:web`、`npm.cmd run check:web`（79 个静态文件）与 `git diff --check` 通过。未启动实际桌面窗口，不将模拟桥回归记为桌面手工验收。回滚时恢复更新设置模块的直接调用并保留后端桥不变即可。

### 8.23 步骤 4.4 执行详情（2026-12-08）

**能力驱动渲染**：`web/features/settings/workspace.mjs` 与 `web/features/settings/update.mjs` 在渲染和动作分发前查询统一能力描述，不依赖 User-Agent。`workspace` 为 `pending` 时显示等待说明、设置 `aria-busy="true"` 并禁用工作区按钮；浏览器或部分桥不可用时保留带说明的禁用控件，不调用原生方法。桌面 `workspace` 可用后，`openFolder` 仍独立解析，缺少该方法时只禁用「打开文件夹」并在按钮上保留原因，不妨碍选择与迁移。

**更新区域**：`updates` 为 `pending` 时显示等待文案和禁用的检查按钮；浏览器模式显示「仅桌面安装版提供。」、开发版 / 浏览器版本说明及禁用的检查按钮；部分桥显示能力描述中的缺失原因。能力可用后保留原有版本信息、状态轮询、检查、下载、安装和忙碌状态。不可用与 pending 状态均不查询状态、不启动后台检查，也不响应动作；桌面桥就绪后仍由现有 `onReady` 流程刷新并恢复操作。

**保护网与验证**：新增 `tests/workspace_settings.test.mjs` 3 项测试，覆盖浏览器无桥禁用与零调用、pending 到 available、部分桥独立渲染；扩展 `tests/update_settings.test.mjs`，覆盖浏览器与 pending 禁用控件、部分桥禁用与零调用。阶段 5 浏览器回归补充键盘 Enter 切换设置、Escape 焦点恢复、桥注入前后状态、完整桌面桥恢复迁移与更新流程，并断言无页面未处理异常。完整回归 `python -m unittest discover -s tests -q` 为 184 项通过，`node --test tests/*.test.mjs` 为 217 项通过；系统 Chrome 与仓库外临时书库运行 `tests/phase5_management_browser.py` 全部通过。`npm.cmd run check:api`、`python scripts/generate_api_types.py --check`、`npm.cmd run build:web`、`npm.cmd run check:web`（79 个静态文件）与 `git diff --check` 通过。未启动实际桌面窗口，不将模拟桥回归记为桌面手工验收。回滚时恢复工作区与更新设置模块的渲染和动作入口即可，不影响原生桥。

### 8.24 步骤 4.5 执行详情（2026-12-08）

**桥契约**：新增 `docs/desktop-bridge-contract.md`，逐项记录 9 个公开方法的无参数约定、成功返回、可预期错误、忙碌/取消与关闭窗口副作用。补充更新状态、工作区信息和迁移预览的字段类型；明确桥返回 JSON 可序列化对象，预期失败统一为 `{error}`，错误文案不用于程序分支。`WorkspaceBridge` 类与公开方法增加说明，能力清单链接到完整契约。

**职责隔离**：文档明确 `run.py` 通过 `js_api=bridge` 装配桌面桥，浏览器模式不注入；`app/api/` 不得导入 `workspace_ui.py`，桥也不得访问 `app.api` 或承载文献业务。新增 `tests/test_desktop_boundary.py`，以 AST 解析绝对、相对及 `from app import workspace_ui` 等导入形式，检查两个方向的依赖；同时固定入口装配位置、浏览器不注入桥，以及契约文档与 9 个公开方法一一对应。导入解析另含正反向用例，防止检查器自身漏报。

**验证与范围**：完整回归 `python -m unittest discover -s tests -q` 为 189 项通过，`node --test tests/*.test.mjs` 为 217 项通过；`git diff --check` 通过。本步骤只新增文档、说明和架构测试，不改变桥实现、HTTP API、数据库或用户可见行为，不需要浏览器或实际桌面窗口手工验收。回滚时删除检查脚本并保留契约文档即可。

### 8.25 阶段 4 审查修复与收尾（2026-12-08）

**审查发现与修复**：

1. `workspace` 不可用时，工作区降级渲染原先固定禁用“打开文件夹”，没有体现独立 `openFolder` 能力。现按两个能力分别渲染和分发：桌面桥就绪后，即使工作区管理方法不完整，只要 `workspace_open` 可用，打开文件夹仍可操作；浏览器、桥未就绪或该方法缺失时继续禁用并说明原因。
2. 语义适配层原先将原生调用抛出的任意 `error.message` 直接返回界面，可能泄漏内部路径或异常细节。现区分桥契约内的 `{error}` 与适配层捕获的异常：前者按用户可读结果保留，后者统一返回对应语义操作的稳定提示，不展示原始异常文本。同步更新桥契约文档。
3. 架构检查将 `app/api/__init__.py` 当作普通模块解析包名，导致 `from ..workspace_ui import ...` 漏报。现将包初始化文件按其包名解析，并补充相对导入正反向用例。
4. 补齐真实桌面验收，不再以 Chrome 模拟桥替代桌面结论。

**技术决定**：保留 `workspace`、`updates`、`openFolder` 三个独立能力，不因一个操作缺失而关闭无关原生操作；预期桥失败继续使用结构化 `{error}`，非预期异常只展示稳定用户提示，程序分支不解析错误文案；桌面导入边界同时覆盖普通 API 模块和 `app/api/__init__.py`。

**验证**：

- `python -m unittest discover -s tests -q`：189 项通过。
- `node --test tests/*.test.mjs`：219 项通过。
- `python tests/phase5_management_browser.py --browser-path "C:\Program Files\Google\Chrome\Application\chrome.exe" --temp-dir "C:\Users\dell\OneDrive\opencode"`：全部通过，无页面未处理异常。
- `npm.cmd run check:api`、`python scripts/generate_api_types.py --check`、`npm.cmd run build:web`、`npm.cmd run check:web`：全部通过，静态产物 79 个文件。
- 真实 Windows WebView2 验收：使用仓库外隔离书库和隔离配置，经 CDP 驱动实际桌面窗口并自动化原生文件夹对话框；9 个桥方法全部注入，工作区信息与按钮状态正确，原生打开文件夹、对话框取消、目标选择、迁移预览、迁移启动、数据库迁移及旧副本清理均通过，无页面未处理异常。开发构建的更新区域正确显示 Windows 安装版说明；签名安装包下载/安装没有可用安装包，未执行，不以模拟结果代替。
- `git diff --check`：通过。

**结论**：阶段 4 的代码问题、回归覆盖和真实桌面验收缺口已收尾。更新下载/安装的真实签名包验证仍受可用安装包限制，已在执行记录中明确标注。

## 9. 完成定义

必做阶段完成后，项目应满足：

- 前端业务模块通过统一 API 层访问后端，不再散落底层 URL 和协议细节。
- 核心接口具有明确响应模型，并有可复现的 OpenAPI 与前端类型产物。
- 前端可以独立启动调试，静态产物可以独立构建和部署。
- 本地桌面版继续稳定运行，浏览器模式对不可用能力有清晰降级。
- 工作区迁移、自动更新等原生职责仍留在桌面桥，不进入普通业务 API。
- 检索是否下沉已有明确决定，不保留无人负责的双份语义。
- README、构建文档、测试命令和执行记录与代码现状一致。
