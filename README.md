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
- **文献分享**：导出 `.colophon.json` 分享包（可含笔记与标签分组，不含 PDF），导入时预览新增、合并和冲突；勾选「连同文献 PDF 原文一起导出」会打包为 `.colophon.zip`，导入时预览并把原文件挂到对应文献（默认关闭）。

## 模型配置

AI 功能需要你自己的 API Key：在「通用设置 → 模型配置」填接口地址、模型名和 Key。兼容 OpenAI、Gemini 以及 Ollama / LM Studio 等兼容接口。

Key 保存在本地书库的 `library.db` 中，请勿分享该文件或整个书库目录。

## 从源码运行

使用 uv（Python 版本由 `.python-version` 固定为 3.13）。普通源码运行和桌面模式只需要 Python 依赖；只有前后端分离开发、静态构建或 API 类型检查需要 Node.js（发布构建使用 Node 22）：

```powershell
uv sync

uv run python run.py            # 桌面窗口（日常使用）
uv run python run.py --browser  # 浏览器模式，方便开 DevTools
```

`COLOPHON_DEBUG=1` 可开 DevTools。环境变量 `COLOPHON_LIBRARY` 可覆盖书库路径。默认 API 端口为 `8765`，可用 `--port` 或 `COLOPHON_PORT` 更改；端口被占用时，非 `--reload` 模式会依次尝试后续端口，以启动日志中的地址为准。

### 开发与构建模式速查

| 模式 | 进程与端口 | 访问地址 | 静态资源 | 前置条件 |
| --- | --- | --- | --- | --- |
| 源码开发（同源） | `run.py` 内的 FastAPI，`127.0.0.1:8765` | `http://127.0.0.1:8765/` | 默认 `web/`；修改后刷新，后端代码改动需重启或 `--reload` | Python 3.13 + `uv sync` |
| 源码开发（前后端分离） | FastAPI `8765` + Node 开发服务器 `5173` | `http://127.0.0.1:5173/` | Node 直接读取 `web/`；修改前端无需重启任一进程 | 上述 Python 环境 + Node.js 22；`npm ci` |
| 桌面安装包 | 构建时 PyInstaller；运行时 exe 内的 FastAPI，`127.0.0.1:8765` | pywebview 桌面窗口，无独立浏览器端口 | `Colophon.spec` 将 `dist/web/` 收集为 `_internal/web/` | Python 依赖 + PyInstaller + Node.js 22 + Inno Setup 6 |
| 独立静态部署 | FastAPI `8765` + Nginx/Caddy `8080` | `http://127.0.0.1:8080/` | 代理读取 `dist/web/`，仅 `/api/*` 转发到 FastAPI | 上述 Python 环境 + Node.js 22 + Nginx 或 Caddy |

桌面模式由 `run.py` 同时启动 FastAPI 和窗口，不需要手动启动 Node 或代理。独立静态部署的 Nginx/Caddy 端口可在示例配置中调整；更改后必须同步调整浏览器访问地址，但 API 目标仍为 `127.0.0.1:8765`。

### 前后端分离开发

只修改前端时，可以保留 FastAPI，改用独立开发服务器提供页面和静态资源。需要 Node.js（发布构建使用 Node 22），不需要安装额外服务器依赖：

```powershell
# 终端 1：启动 API；修改前端无需重启此进程
uv run python run.py --browser --no-browser --port 8765

# 终端 2：从仓库根目录启动前端开发服务器
npm.cmd ci        # 首次准备开发依赖（也用于 API 类型检查）
npm.cmd run dev:web
```

打开 <http://127.0.0.1:5173/>。开发服务器直接读取 `web/`，并复现 FastAPI 的 `/static` 挂载映射（例如 `/static/app.mjs` 对应 `web/app.mjs`）；只公开 `/`、`/favicon.ico` 和 `/static/*`，不提供目录索引或把根目录源码文件当作 URL。静态资源修改后刷新浏览器即可。`/api` 及查询串以流式方式转发到 `127.0.0.1:8765`，不配置 CORS。PDF 上传、文件下载和流式 AI 回答均经过该代理。

可用 `npm.cmd run dev:web -- --port 5174` 更换前端端口；`--api-url http://127.0.0.1:8765` 可显式指定另一个本机回环 API 端口。服务器只监听 `127.0.0.1`，不是生产部署方案。后端未启动时页面仍可加载，但 API 返回 502；桌面专属功能仍只在桌面窗口中可用。

在两个终端分别按 `Ctrl+C` 停止服务。启动后可检查静态入口与经代理的健康接口：

```powershell
curl.exe -I http://127.0.0.1:5173/
curl.exe http://127.0.0.1:5173/api/health
```

回退到同源开发模式：停止 Node 开发服务器和当前 API，再运行 `uv run python run.py --browser`，然后打开启动日志中的地址（默认 `http://127.0.0.1:8765/`）。不需要删除文件或修改配置。

### 生产静态资源准备

`web/` 同时保存源码和可直接发布的浏览器文件，不引入打包器。以下内容属于发布资源：`index.html`、`favicon.ico`、根目录运行时 `.mjs` / `.css`，以及 `api/`、`features/`、`library/`、`styles/`、`ui/`、`vendor/` 中的运行时 JS、CSS、图片、字体和图标。`api/tsconfig.json`、`api/generated/openapi.json`、`api/generated/schema.d.ts` 是开发与契约检查文件，不发布；测试、source map、空文件和符号链接也不进入发布目录。运行时 revision 文件 `api/generated/revision.mjs` 必须发布。

```powershell
npm.cmd run build:web   # 校验并生成 dist/web/；先运行 generate_api_types.py --check 可避免发布过期 revision
npm.cmd run check:web    # 不修改产物，检查 dist/web/ 是否与当前源码完全一致
```

`dist/web/` 是生成目录，**不要手工编辑**。Windows 安装包构建 `build.ps1` 会先执行同一命令，`Colophon.spec` 从 `dist/web/` 收集文件到 `_internal/web/`，因此构建安装包需要 Node.js。需要自定义输出位置时可运行 `node scripts/build-web.mjs --out <目录>`；`--check` 同样接受 `--out`。

脚本检查入口、HTML 本地引用、`.mjs` / `.js` 模块导入、CSS 资源 URL、PDF.js 与 Worker、favicon 和 revision 是否存在，并在发布前完成全部校验。静态前缀固定为 `/static`，`staticBaseUrl` 不允许单独覆盖：入口、Worker、Python、开发服务器和代理必须使用相同映射（`/static/app.mjs` 对应 `dist/web/app.mjs`），不能把它直接当作不含该前缀的普通站点根目录。

构建先把完整产物写入同父目录的暂存树，再将旧产物移到备份目录并安装新树；安装失败会恢复旧产物，恢复失败时保留备份并输出路径。该切换在 Windows 上不是跨平台原子替换，发布时仍应短暂停止访问，避免切换窗口内的请求落到不完整目录；切换完成后旧备份自动清理。

Python 服务默认提供源码目录 `web/`，PyInstaller 构建仍默认提供 `_internal/web/`。需要改用发布目录时，在启动前设置 `COLOPHON_WEB_DIR`：

```powershell
npm.cmd run build:web
$env:COLOPHON_WEB_DIR = (Resolve-Path "dist/web").Path
uv run python run.py --browser --no-browser --port 8765
```

此时 `/`、`/static/*` 和 `/favicon.ico` 均来自指定目录，`/api/*` 保持不变。该环境变量只接受本地目录（相对路径按进程工作目录解析），不接受远程 URL；目录不存在或不是目录时服务启动失败并明确指出配置名与路径。取消设置（或设为空）即可恢复默认目录。移除该配置并重启服务即可回退。

### 独立静态部署（同源反向代理）

先生成并校验静态产物，再分别启动 API 与代理（浏览器只访问代理端口）：

```powershell
npm.cmd ci
npm.cmd run build:web
npm.cmd run check:web

# 终端 1：仅启动 API；代理部署无需设置 COLOPHON_WEB_DIR
uv run python run.py --browser --no-browser --port 8765

# 终端 2：按部署文档修改 root 后启动 Nginx 或 Caddy（默认监听 127.0.0.1:8080）
```

需要让 Nginx/Caddy 提供 `dist/web/`，再由同一主机和端口转发 `/api/*` 到本地 FastAPI 时，参见 [同源反向代理示例](docs/same-origin-reverse-proxy.md) 及 `packaging/nginx/colophon.conf.example`、`packaging/caddy/Caddyfile.example`。文档包含代理安装、路径映射、本地验收和回滚步骤。示例默认只监听回环地址，不配置 CORS，也不包含认证或 TLS；它们不是完整的公网部署方案。

代理模式下，页面与静态文件来自 `dist/web/`，后端 `web/` 目录不参与浏览器访问；代理只公开 `/`、`/favicon.ico`、`/static/*` 和 `/api/*`，其他路径（包括 `/app.mjs`、`/config.mjs`、`/static/` 与 `/design`）返回 404。重建并替换 `dist/web/` 后刷新页面即可，无需重启 API 或代理；切换期间的建议见上一节。停止代理并移除其配置即可回退，桌面安装包和源码开发模式不受影响。

## 启动与首次检索

每次启动一个新的软件进程后，首先进入「检索起点页」，而不是默认文献列表。在线且书库为空时显示导入引导；有文献但还没有已打标文献时显示整理引导；本地服务连接失败时显示重试；只有存在已打标文献时才显示检索表单。直接打开 `#organize` 深链会跳过起点页。

在起点页可选关键词、可多选包含或排除标签，多个包含标签固定按 AND 组合，排除标签表示结果不能包含其中任一项，但关键词、包含标签与排除标签不能同时为空。提交后强制检索已打标文献，并清除旧的年份、星标、作者、单位、期刊与 OR 条件，随后进入首页。提交或明确进入文献整理后，本次进程资格即被消费；同进程刷新不再回起点页，下次启动软件才重新出现。导入成功后仍留在起点页更新引导状态，不会自动跳进首页。

## 本地构建（桌面安装包）

前置条件：已安装 uv 并执行过 `uv sync`，Node.js 22 在 `PATH` 中，且已安装 Inno Setup 6（`ISCC.exe` 可被 `build.ps1` 找到）。

```powershell
npm.cmd ci
.\build.ps1 -Version 1.0.0
```

`build.ps1` 会安装/核对 Python 构建依赖，生成版本元数据，检查 API 类型产物是否过期，通过 `node scripts/build-web.mjs` 生成 `dist/web/`，再运行 PyInstaller 和 Inno Setup。可用 `-Python <解释器路径>` 指定构建解释器，`-SkipDependencies` 跳过 `uv sync` 依赖同步；两者都不会跳过 Node 静态资源构建。

产物在 `dist\Colophon-Setup-<版本>-windows-x64.exe`，`dist\Colophon\` 是 PyInstaller 中间产物。本地构建未配置更新公钥时不会检查线上更新。生成物不要手工编辑；源码回退不会自动撤销已构建的安装包，需要重新构建并替换发布文件。

## 测试

```powershell
npm.cmd ci
uv run python scripts/generate_api_types.py --check
uv run python -m unittest discover -s tests -q
node --test tests/*.test.mjs
npm.cmd run check:api
npm.cmd run build:web
npm.cmd run check:web
```

`tests/` 中的 `phase*_browser.py` 还需要 Playwright。它不属于运行时或默认开发依赖，用 `uv run --with playwright` 临时叠加即可；指定本机 Chrome 时无需再下载独立浏览器：

```powershell
uv run --with playwright python tests/phase7_search_entry_browser.py --browser-path "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

`check:api` 使用锁定的 TypeScript 开发依赖，严格检查 `web/api/*.mjs` 与生成的声明，不检查其他前端业务模块。静态路由可直接请求，动态路由通过 `buildApiPath` 按 OpenAPI 模板构造并统一编码原始路径参数。Client 按「路径 + HTTP 方法」关联 OpenAPI 的请求体和响应类型；类型检查负向测试会确认错误路径、方法与路由不匹配、错误请求 payload 和不存在的响应字段能够被静态发现。

## API 类型产物

后端响应模型变更后，从仓库根目录重新生成 OpenAPI 与前端类型声明：

```powershell
uv run python scripts/generate_api_types.py
uv run python scripts/generate_api_types.py --check
```

- `web/api/generated/openapi.json`：由 FastAPI 实时导出的 OpenAPI 3.1 契约。
- `web/api/generated/schema.d.ts`：由上述契约生成的 TypeScript 请求/响应模型、路由声明与 `ApiOperationMap` 操作级契约；仅用于 JSDoc 静态检查，不引入完整 TypeScript 工具链。
- 后端 JSON 响应模型启用严格类型校验，已知字段不会把字符串数值等错误类型静默转换为合法响应；动态扩展字段仍按既有策略保留。
- `web/api/generated/revision.mjs`：由后端 `app.API_REVISION` 生成的前端预期 revision；浏览器启动时与 `/api/health` 精确匹配，不匹配或健康字段无效时停止业务启动并显示重试入口。
- 三个文件均纳入版本控制，**不要手工编辑**；评审接口变更时应同时评审生成文件的差异。
- 生成脚本只使用 Python 标准库，并在临时书库中加载应用，不读取或修改用户书库。`--check` 用于发布构建或提交前检查产物是否已同步，过期时返回非零退出码。

## 项目结构

```
app/      FastAPI + SQLite，API 在 app/api/，元数据在 app/metadata.py，AI 在 app/ai.py
web/      前端模块：app.mjs 装配，api/ 通信边界，features/ 功能，检索内核 web/retrieval.mjs
docs/     规格、检索模型、流程板与组件清单
library/  运行时书库（自动创建，已 gitignore）
run.py    唯一入口；build.ps1 / Colophon.spec / packaging/ 负责打包；packaging/nginx、packaging/caddy 提供同源代理示例
dist/web/ 生产静态资源生成目录（npm run build:web，不手工编辑）
```

更多设计细节见 `docs/v1-spec.md`、`docs/retrieval-model.md`、`docs/ui-inventory.md`。
