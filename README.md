# Colophon

标签优先的本地文献阅读工作台。单人、离线优先、自带模型 Key。

当前正式版 **1.0.0**。书库、筛选、标签 / 星标 / 笔记全部写回本地 SQLite，内置 PDF 阅读器，AI 问答接入你自带的模型。v1 不做 PDF 高亮与批注。

## 下载与安装（Windows x64）

从 [GitHub Releases](https://github.com/Ryan-March-Lee/Colophon/releases) 下载 `Colophon-Setup-<版本>-windows-x64.exe`，双击安装即可。只安装到当前用户，不需要管理员权限。需要 WebView2 Runtime（Windows 11 通常已预装）。

- 安装器没有 Windows 代码签名，首次运行可能出现「未知发布者」提示，属正常现象。
- 安装时可以自定义安装位置；安装完成后可选择在桌面创建快捷方式，开始菜单里也有入口。
- 卸载：在 Windows「已安装的应用」中卸载，或运行安装目录里的 `unins000.exe`；开始菜单里也提供卸载入口。
- 安装版会在启动后检查新版本，有更新时窗口右下角提示；下载后可以继续工作，点「重启并更新」才安装，并按 `backups/` 备份数据库。
- 卸载和升级都保留书库与配置。书库默认在 `%LOCALAPPDATA%\Colophon`，可在「通用设置 → 工作区」查看或迁移。

## 能做什么

- **打标**：标签只在阅读器右侧栏写。标签按组管理，一个标签只属于一个组；侧栏会记住上次用过的组，当前组的标签可点一下即加。
- **阅读**：内置 PDF.js，连续滚动、翻页、缩放、旋转，记住上次页码；带文本层的 PDF 可拖动选中并复制。
- **整理状态**：文献分为「待补全 / 未打标 / 已打标」三种互斥状态，顶部「文献整理」提供待补全和未打标队列。
- **检索**：启动后先从标签或关键词进入首页；起点页与首页均支持标签包含 / 排除，首页检索已打标文献，另支持关键词、排序，以及年份、星标、作者、单位、期刊筛选；标签默认 AND，首页可切 OR。
- **元数据**：优先读 PDF 的文本层和内嵌信息，不足时再查 arXiv / Crossref / OpenAlex；扫描件可交给模型识图。冲突不覆盖已有字段。
- **AI 问答**：单篇读当前文献，多篇读整个当前列表，回答带页码引用，私人笔记不发送。
- **文献分享**：导出 `.colophon.json` 分享包（可含笔记与标签分组，不含 PDF），导入时预览新增、合并和冲突。

## 模型配置

AI 功能需要你自己的 API Key：在「通用设置 → 模型配置」填接口地址、模型名和 Key。兼容 OpenAI、Gemini 以及 Ollama / LM Studio 等兼容接口。

Key 保存在本地书库的 `library.db` 中，请勿分享该文件或整个书库目录。

## 从源码运行

使用 conda，环境名 `colophon`：

```powershell
conda create -n colophon python=3.11 -y
conda activate colophon
python -m pip install -r requirements.txt

python run.py            # 桌面窗口（日常使用）
python run.py --browser  # 浏览器模式，方便开 DevTools
```

`COLOPHON_DEBUG=1` 可开 DevTools。环境变量 `COLOPHON_LIBRARY` 可覆盖书库路径。

## 启动与首次检索

每次启动一个新的软件进程后，首先进入「检索起点页」，而不是默认文献列表。在线且书库为空时显示导入引导；有文献但还没有已打标文献时显示整理引导；本地服务连接失败时显示重试；只有存在已打标文献时才显示检索表单。直接打开 `#organize` 深链会跳过起点页。

在起点页可选关键词、可多选包含或排除标签，多个包含标签固定按 AND 组合，排除标签表示结果不能包含其中任一项，但关键词、包含标签与排除标签不能同时为空。提交后强制检索已打标文献，并清除旧的年份、星标、作者、单位、期刊与 OR 条件，随后进入首页。提交或明确进入文献整理后，本次进程资格即被消费；同进程刷新不再回起点页，下次启动软件才重新出现。导入成功后仍留在起点页更新引导状态，不会自动跳进首页。

## 本地构建

安装 Inno Setup 6 后：

```powershell
.\build.ps1 -Version 1.0.0
```

产物在 `dist\Colophon-Setup-<版本>-windows-x64.exe`，`dist\Colophon\` 是中间产物。本地构建未配置更新公钥时不会检查线上更新。

## 测试

```powershell
npm.cmd ci
python scripts/generate_api_types.py --check
python -m unittest discover -s tests -q
node --test tests/*.test.mjs
npm.cmd run check:api
```

`check:api` 使用锁定的 TypeScript 开发依赖，严格检查 `web/api/*.mjs` 与生成的声明，不检查其他前端业务模块。静态路由可直接请求，动态路由通过 `buildApiPath` 按 OpenAPI 模板构造并统一编码原始路径参数。Client 按「路径 + HTTP 方法」关联 OpenAPI 的请求体和响应类型；类型检查负向测试会确认错误路径、方法与路由不匹配、错误请求 payload 和不存在的响应字段能够被静态发现。

## API 类型产物

后端响应模型变更后，从仓库根目录重新生成 OpenAPI 与前端类型声明：

```powershell
python scripts/generate_api_types.py
python scripts/generate_api_types.py --check
```

- `web/api/generated/openapi.json`：由 FastAPI 实时导出的 OpenAPI 3.1 契约。
- `web/api/generated/schema.d.ts`：由上述契约生成的 TypeScript 请求/响应模型、路由声明与 `ApiOperationMap` 操作级契约；仅用于 JSDoc 静态检查，不引入完整 TypeScript 工具链。
- 后端 JSON 响应模型启用严格类型校验，已知字段不会把字符串数值等错误类型静默转换为合法响应；动态扩展字段仍按既有策略保留。
- `web/api/generated/revision.mjs`：由后端 `app.API_REVISION` 生成的前端预期 revision；浏览器启动时与 `/api/health` 精确匹配，不匹配或健康字段无效时停止业务启动并显示重试入口。
- 三个文件均纳入版本控制，**不要手工编辑**；评审接口变更时应同时评审生成文件的差异。
- 生成脚本只使用 Python 标准库，并在临时书库中加载应用，不读取或修改用户书库。`--check` 用于 CI、发布构建或提交前检查产物是否已同步，过期时返回非零退出码。

## 项目结构

```
app/      FastAPI + SQLite，API 在 app/api/，元数据在 app/metadata.py，AI 在 app/ai.py
web/      前端模块：app.mjs 装配，api/ 通信边界，features/ 功能，检索内核 web/retrieval.mjs
docs/     规格、检索模型、流程板与组件清单
library/  运行时书库（自动创建，已 gitignore）
run.py    唯一入口；build.ps1 / Colophon.spec / packaging/ 负责打包
```

更多设计细节见 `docs/v1-spec.md`、`docs/retrieval-model.md`、`docs/ui-inventory.md`。
