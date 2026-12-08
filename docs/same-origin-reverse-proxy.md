# 独立静态部署：同源反向代理示例

本文对应重构计划步骤 3.5。示例让 **Nginx 或 Caddy** 提供 `dist/web/` 静态站点，并将同一主机、同一端口的 `/api/*` 转发到本机 FastAPI。浏览器只访问代理站点，不需要配置 CORS，也不改变前端的 `/api` 与 `/static` 默认地址。

> 这些示例只面向本机单人使用或明确受控的网络。它们**不是完整的公网安全方案**：没有 TLS、认证、授权、速率限制或数据库隔离。不要把示例直接暴露到公网，也不要因此把 FastAPI 改为监听公网地址。

## 1. 准备静态产物和 API

从仓库根目录执行：

```powershell
npm.cmd ci
python scripts/generate_api_types.py --check
npm.cmd run build:web
npm.cmd run check:web
```

启动 API 时保留回环监听。Windows 示例：

```powershell
python run.py --browser --no-browser --port 8765
```

反向代理只转发 `/api/*`，页面和静态文件实际由代理读取 `dist/web/`，所以这两个进程可以分别更新。代理部署无需设置 `COLOPHON_WEB_DIR`；如需让 FastAPI 自己提供发布目录，可按 [README](../README.md#生产静态资源准备) 设置该变量，再直接访问 `http://127.0.0.1:8765/` 检查。

Linux/macOS 使用：

```bash
python run.py --browser --no-browser --port 8765
```

`run.py` 始终把服务绑定到 `127.0.0.1`。若确需让代理与 API 位于不同主机，必须另行设计受控网络访问，不能直接复用本示例的回环目标或开放公网监听。书库默认路径见 `app/paths.py`；部署前用隔离书库验证，避免误操作真实文献数据。

## 2. 路径约定

代理只公开以下路径，其余未匹配路径返回 404，不做 SPA 回退；`/api/*` 是保留的后端代理例外：

| 浏览器路径 | 来源 |
| --- | --- |
| `/` | `dist/web/index.html` |
| `/static/*` | `dist/web/*`（仅剥掉 `/static/` 前缀，且只提供构建允许的发布扩展名） |
| `/favicon.ico` | `dist/web/favicon.ico` |
| `/api/*` | 转发到 `http://127.0.0.1:8765/api/*`，保留方法与查询串 |

`/static`、`/static/` 以及 `/static/` 下的目录路径均返回 404，不会提供目录列表、目录重定向或目录 `index` 回退。根路径下的 `/app.mjs`、`/config.mjs`、`/index.html` 以及 `/design`、`/docs` 等路径也不公开；模块资源必须通过 `/static/app.mjs`、`/static/config.mjs` 等带前缀的 URL 访问。

不要将 `dist/web/` 直接当作普通站点根目录，因为入口使用 `/static` URL 前缀。无需向 `dist/web/` 复制一层 `static/`，也无需修改 `web/config.mjs` 的默认配置。发布目录的生成与校验仍使用 `npm.cmd run build:web` / `npm.cmd run check:web`，不要手工编辑或向其中复制其他文件。

构建脚本才是发布内容的来源白名单：它只复制允许的顶层目录和扩展名（`.mjs`、`.js`、`.css`、`.html`、`.ico`、`.png`、`.svg`、`.jpg`、`.jpeg`、`.webp`、`.woff`、`.woff2`），`check:web` 会拒绝多余或缺失文件。Caddy 的 `/static/*` 路由还用同一扩展名集合限制路径匹配，但这只是 URL 扩展名匹配，不是文件内容类型检测。Nginx 在 `/static/` 内不另做扩展名过滤，因此必须保持 `dist/web/` 由构建脚本生成并通过检查，不能手工放入白名单之外的文件。

## 3. Nginx 示例

配置文件：[`packaging/nginx/colophon.conf.example`](../packaging/nginx/colophon.conf.example)。

1. 将示例复制到 Nginx 的 `conf.d/colophon.conf`（或等价、由 `http {}` 引入的位置）。
2. 将 `root /srv/colophon/dist/web;` 改成发布目录的绝对路径。Windows 可使用 `root D:/Python_project/colophon/dist/web;`，路径中不要使用反斜杠。
3. 确保主配置的 `http {}` 已引入 MIME 类型表，并显式补充 `.mjs`（部分 Nginx 自带的类型表未包含它），否则浏览器会因 ES Module MIME 类型错误拒绝加载：

   ```nginx
   http {
       include /etc/nginx/mime.types;
       types { application/javascript mjs; }
       # 现有配置……
   }
   ```

   Windows 安装请将 `include` 改为实际 `conf/mime.types` 路径。`/static/app.mjs` 应返回 `Content-Type: application/javascript`（旧版本 Nginx 使用 `text/javascript` 也可接受），不能是 `application/octet-stream`。
4. 检查并重载：

```bash
nginx -t
nginx -s reload
```

示例监听 `127.0.0.1:8080`，只允许本机访问。若本机已有 Nginx 在运行，也可以把该 `server {}` 合并进现有配置并调整端口。静态路由使用精确的 `/`、`/favicon.ico` 和 `^~ /static/`，其余路径由正则兜底返回 404；不要恢复成按原路径提供文件的通用 `location /`。`/static/` 被显式拒绝，`/static/` 下的尾斜杠路径也会在目录处理前返回 404。AI 回答使用流式响应，示例关闭代理缓冲并延长读写超时；PDF 上传的代理请求体上限为 100 MiB，可按实际需求调整，但它不替代应用自身的校验。

回滚：删除或停用该 `server {}`，重载 Nginx；Python 服务与安装包不受影响。

## 4. Caddy 示例

配置文件：[`packaging/caddy/Caddyfile.example`](../packaging/caddy/Caddyfile.example)。

1. 复制为独立配置文件，例如 `%USERPROFILE%\colophon-caddy\Caddyfile`。
2. 将 `root * /srv/colophon/dist/web;` 改成发布目录的绝对路径。Windows 可使用 `root * D:/Python_project/colophon/dist/web;`。
3. 在配置文件所在目录校验并启动：

```powershell
caddy validate --config Caddyfile
caddy run --config Caddyfile
```

Caddy 使用 `http://` 地址并显式 `bind 127.0.0.1`，不会自动申请证书。静态部分采用显式路由：精确 `/` 重写到 `/index.html` 后交给 `file_server`；`/favicon.ico` 精确匹配；`/static/*` 先按构建发布扩展名匹配，再由 `handle_path` 剥掉 `/static` 前缀。其余路径统一返回 404，因此不会把 `/app.mjs`、`/config.mjs`、`/static/` 或 `/design` 当作文件或目录入口提供。示例关闭管理接口，避免与其他 Caddy 实例冲突；如需使用系统服务管理，应改为对应服务的配置方式，而不是同时启动第二个实例。

回滚：停止该 Caddy 进程；示例未修改安装包或后端。

## 5. 本地同源验收

保持 FastAPI 与所选代理运行，打开 <http://127.0.0.1:8080/>。页面应正常进入应用；浏览器 DevTools 中 `/`、`/static/*`、`/api/health` 应显示同一个源 `http://127.0.0.1:8080`。

也可以只检查 HTTP 层：

```powershell
curl.exe -i http://127.0.0.1:8080/
curl.exe -i http://127.0.0.1:8080/static/app.mjs
curl.exe -i http://127.0.0.1:8080/favicon.ico
curl.exe -i http://127.0.0.1:8080/api/health
curl.exe -i http://127.0.0.1:8080/api/items
curl.exe -i http://127.0.0.1:8080/app.mjs
curl.exe -i http://127.0.0.1:8080/config.mjs
curl.exe -i http://127.0.0.1:8080/static/
curl.exe -i http://127.0.0.1:8080/design
```

验收标准：

- `/`、`/static/app.mjs`、`/favicon.ico` 返回 200，内容来自 `dist/web/`。
- `/api/health` 返回 200，JSON 中 `ok` 为 `true`、`app` 为 `Colophon`，`apiRevision` 为当前生成产物对应的整数。
- `/api/items` 返回 200 和文献列表；空书库时列表可为空数组。
- 在页面中完成一次 PDF 读取，并至少验证一次 API 写入，确认上传请求体和二进制/流式响应没有被代理破坏。
- 修改 `dist/web/` 中资源后刷新即可看到变化，无需重启 FastAPI；重建发布目录后也无需重启代理。构建切换会先备份旧产物，但 Windows 上不是跨平台原子替换，正式更新应在短暂停止访问的窗口内完成，避免请求落到切换中的目录。
- 访问不存在的静态路径返回 404；`/app.mjs`、`/config.mjs`、`/static`、`/static/`、`/design` 均返回 404，且 `/static/` 不出现目录列表或首页回退。

健康检查失败时，先分别访问 `http://127.0.0.1:8765/api/health` 和代理地址，以区分 API 未启动、端口占用、静态目录路径错误或代理配置错误。若页面显示版本不匹配，重新生成产物、构建并更新静态目录，不要通过 URL 参数绕过 revision 校验。

## 6. 安全边界

- **默认同源，不开放 CORS**：浏览器端不会请求第二个源，因此示例不添加 `Access-Control-Allow-Origin`。跨域不是本部署的依赖。
- **后端保持回环监听**：代理是唯一入口；不要让其他不受控服务或浏览器绕过代理直接访问 API。不要把代理配置到 `0.0.0.0` 后就直接开放给他人。
- **文件浏览不是公网能力**：示例仅代理 `/api/*`，但现有 `/api/fs/list` 等接口仍属于受控的本地能力。共享部署前必须重新评估允许的接口清单，不能把同源代理当作权限边界；不要公开书库、数据库、PDF 文件目录或代理日志。
- **没有认证即没有多用户隔离**：任何能访问该站点的人都可能操作当前书库。需要公网、局域网共享或多用户时，先执行计划阶段 6，单独设计认证、授权、TLS、上传限制与备份恢复。
- **保持部署文件可回滚**：示例只新增文档与配置模板，不参与 Windows 安装包构建，不改变桌面模式或 FastAPI 默认行为。
