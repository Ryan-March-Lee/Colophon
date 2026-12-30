# API 与桌面能力清单

> 生成日期：2026-12-07。对应 `app/__init__.py` 的 `API_REVISION = 2`。
>
> 本清单是人工维护的当前能力台账，不是产品运行依赖。路由或桥方法变化时必须同步更新；`tests/test_capability_inventory.py` 会核对当前注册项是否全部且唯一地出现在此文档中。

## 1. 口径与边界

- **核心业务**：文献、标签、元数据、整理、AI、会话、标准上传/下载、PDF 阅读、健康检查等主业务功能。
- **本地文件增强**：必须读取或枚举服务端文件系统绝对路径，不是普通浏览器上传能力。
- **桌面专属**：依赖 pywebview 窗口、原生文件对话框、关闭/重启窗口、安装更新或原生工作区迁移。
- 「浏览器可用」指 `python run.py --browser` 使用默认回环地址 `127.0.0.1:8765` 的场景，不代表接口可公开部署。
- 「可用〔本机+标头〕」还要求 `X-Colophon-Import: 1`；「可用〔本机+删除标头〕」要求 `X-Colophon-Delete: permanent`。这些是本地访问门禁，**不是身份认证**。
- 元数据、AI 等核心功能另需外网或用户配置的模型服务；离线失败不改变其核心业务分类。
- `/`、`/favicon.ico`、`/static`、`/design` 是页面与静态资源装配，不计入 API 清单。

## 2. HTTP API 清单

后端位置均相对仓库根目录。前端「无调用方」表示已注册但当前 `web/` 产品代码未调用，**当前不删除、不标记废弃**，保留理由见 2.1 节。

| ID | 方法 | 路径 | 后端位置 | 前端调用位置 | 分类 | 浏览器 |
| --- | --- | --- | --- | --- | --- | --- |
| A01 | GET | `/api/items` | `app/api/items.py:list_items` | `web/library/store.mjs:refreshPapers` | 核心业务 | 可用 |
| A02 | GET | `/api/items/{item_id}` | `app/api/items.py:get_item` | 无调用方（列表读取由 A01 承担） | 核心业务 | 可用 |
| A03 | DELETE | `/api/items/{item_id}` | `app/api/items.py:delete_item` | `web/library/store.mjs:deletePaper` | 核心业务 | 可用〔本机+删除标头〕 |
| A04 | GET | `/api/items/{item_id}/file` | `app/api/items.py:item_file` | `web/api/files.mjs:itemFileUrl` 提供 URL；`web/features/reader/pdf-document.mjs:load` 与 `web/features/clean/pdf-preview.mjs` 由 PDF.js 直接读取流 | 核心业务 | 可用 |
| A05 | POST | `/api/items/{item_id}/file` | `app/api/items.py:attach_item_file` | `web/features/reader/reader.mjs:attachPdf` | 核心业务 | 可用 |
| A06 | GET | `/api/import/queue` | `app/api/items.py:import_queue` | 无调用方（待补全队列由 A01 数据派生） | 核心业务 | 可用 |
| A07 | PATCH | `/api/items/{item_id}` | `app/api/items.py:patch_item` | `web/library/writes.mjs:save` | 核心业务 | 可用 |
| A08 | PATCH | `/api/items/{item_id}/fields` | `app/api/items.py:patch_fields` | `web/features/metadata/single.mjs:saveMetaFields` | 核心业务 | 可用 |
| A09 | POST | `/api/items/{item_id}/metadata` | `app/api/metadata.py:fetch_item_metadata` | `web/features/metadata/single.mjs:fetchMeta` | 核心业务 | 可用 |
| A10 | POST | `/api/items/{item_id}/metadata/refresh/preview` | `app/api/metadata.py:preview_metadata_refresh` | `web/features/metadata/single.mjs:openMetadataRefresh` | 核心业务 | 可用 |
| A11 | PATCH | `/api/items/{item_id}/metadata/refresh` | `app/api/metadata.py:confirm_metadata_refresh` | `web/features/metadata/single.mjs:confirmMetadataRefresh` | 核心业务 | 可用 |
| A12 | POST | `/api/import/queue/fetch` | `app/api/metadata.py:fetch_queue_metadata` | `web/features/metadata/batch.mjs:fetchAllMissing` | 核心业务 | 可用 |
| A13 | GET | `/api/tags` | `app/api/tags.py:list_tags` | `web/library/store.mjs:refreshGroups` | 核心业务 | 可用 |
| A14 | GET | `/api/tags/flat` | `app/api/tags.py:list_tags_flat` | 无调用方（前端使用 A13 分组树） | 核心业务 | 可用 |
| A15 | POST | `/api/groups` | `app/api/tags.py:create_group` | `web/library/tags.mjs:saveGroup` | 核心业务 | 可用 |
| A16 | DELETE | `/api/groups/{group_id}` | `app/api/tags.py:delete_group` | `web/library/tags.mjs:deleteGroup` | 核心业务 | 可用 |
| A17 | POST | `/api/groups/assign` | `app/api/tags.py:assign_group` | `web/library/tags.mjs:assignTag` | 核心业务 | 可用 |
| A18 | PATCH | `/api/tags/{tag_id}/definition` | `app/api/tags.py:patch_tag_definition` | `web/library/tags.mjs:setDefinition` | 核心业务 | 可用 |
| A19 | POST | `/api/tags/{tag_id}/rename/preview` | `app/api/tags.py:preview_tag_rename` | `web/library/tags.mjs:renameTag`（无 token 分支） | 核心业务 | 可用 |
| A20 | PATCH | `/api/tags/{tag_id}/rename` | `app/api/tags.py:confirm_tag_rename` | `web/library/tags.mjs:renameTag`（有 token 分支） | 核心业务 | 可用 |
| A21 | DELETE | `/api/tags/{tag_id}` | `app/api/tags.py:delete_tag` | `web/library/tags.mjs:deleteTag` | 核心业务 | 可用 |
| A22 | POST | `/api/items/{item_id}/tags` | `app/api/tags.py:add_tag` | `web/library/tags.mjs:writePaperTag` | 核心业务 | 可用 |
| A23 | DELETE | `/api/items/{item_id}/tags` | `app/api/tags.py:remove_tag` | `web/library/tags.mjs:writePaperTag`（`remove=true`） | 核心业务 | 可用 |
| A24 | POST | `/api/merge` | `app/api/tags.py:merge` | 无调用方（当前改名走 A19/A20） | 核心业务 | 可用 |
| A25 | GET | `/api/settings/ai` | `app/api/conversations.py:get_ai_settings` | `web/features/settings/model.mjs:loadAISettings` | 核心业务 | 可用 |
| A26 | PUT | `/api/settings/ai` | `app/api/conversations.py:put_ai_settings` | `web/features/settings/model.mjs:writeSettings` | 核心业务 | 可用 |
| A27 | POST | `/api/ai/ask` | `app/api/conversations.py:ai_ask` | `web/features/ai/conversation.mjs:createAsk` | 核心业务 | 可用 |
| A28 | GET | `/api/conversations/{conversation_id}` | `app/api/conversations.py:get_conversation` | `web/features/ai/list-questions.mjs:restore` | 核心业务 | 可用 |
| A29 | POST | `/api/import` | `app/api/imports.py:import_files` | 无调用方（当前导入走 A35，补 PDF 走 A05） | 核心业务 | 可用 |
| A30 | POST | `/api/share/export` | `app/api/share.py:share_export` | `web/features/transfer/share-export.mjs:downloadShare` | 核心业务 | 可用〔本机+标头〕 |
| A31 | GET | `/api/clean/scan` | `app/api/clean.py:clean_scan` | `web/features/clean/panel.mjs:openClean` | 核心业务 | 可用 |
| A32 | POST | `/api/clean/apply` | `app/api/clean.py:clean_apply` | `web/features/clean/panel.mjs:applyClean` | 核心业务 | 可用 |
| A33 | GET | `/api/health` | `app/main.py:health` | `web/api/health.mjs:getHealth`；`web/app.mjs:start` 当前只读取 `startupId` | 核心业务 | 可用 |
| A34 | GET | `/api/fs/list` | `app/api/fs.py:fs_list` | `web/features/transfer/file-browser.mjs:loadLocation` | 本地文件增强 | 可用〔本机+标头〕 |
| A35 | POST | `/api/import/paths` | `app/api/imports.py:import_paths` | `web/features/transfer/pdf-import.mjs:run` | 本地文件增强 | 可用〔本机+标头〕 |
| A36 | POST | `/api/share/import` | `app/api/share.py:share_import` | `web/features/transfer/share-import.mjs:previewFile`、`submitPreview` | 本地文件增强 | 可用〔本机+标头〕 |

### 2.1 访问门禁与保留项

- A34–A36 与 A30 使用 `require_local_browser`：要求回环客户端、回环 Host 和 `X-Colophon-Import: 1`。A34–A36 还要求服务端本地绝对路径存在。
- A03 不使用 `require_local_browser`，但内部检查回环请求及 `X-Colophon-Delete: permanent`，调用时不能遗漏。
- A30 分享导出生成 JSON，或连同 PDF 原文件生成 ZIP，均由前端 Blob 下载，无服务端路径访问，因此归核心业务；其现有本机门禁保持不变。A36 的导入除 `.colophon.json` 外也接受 `.colophon.zip`，并会把压缩包内的原文件挂到匹配到的本地文献。
- A02、A06、A14、A24、A29 共 5 个已注册路由无当前产品前端调用方，保留原因是这些接口仍属于现有后端能力，当前不做删除或废弃处理。
- 本机 HTTP 客户端可自行填写上述静态标头，所以它们不能作为公网认证方案。

## 3. WorkspaceBridge 桌面能力清单

实现位于 `app/workspace_ui.py:WorkspaceBridge`，由 `run.py:run_window` 通过 `js_api=bridge` 暴露。9 个方法均无参数，先校验当前 WebView 主 URL；业务失败返回 `{"error": "可读错误信息"}`。逐方法参数、返回字段、副作用及后端边界见 [WorkspaceBridge 桌面桥契约](desktop-bridge-contract.md)。

| ID | 方法 | 作用与成功返回 | 前端调用位置 | 分类 | 浏览器 |
| --- | --- | --- | --- | --- | --- |
| D01 | `update_status` | 委托 `updater.status()`，返回版本、状态、禁用原因、下载进度等 | `desktop.mjs:updateStatus` → `update.mjs:refreshStatus` | 桌面专属 | 不可用；统一显示「仅桌面安装版提供。」 |
| D02 | `update_check` | 委托 `updater.check()`，启动后台检查 | `desktop.mjs:checkForUpdates` → `update.mjs:checkInBackground` | 桌面专属 | 不可用；不启动后台检查 |
| D03 | `update_download` | 委托 `updater.download()`，返回下载状态 | `desktop.mjs:downloadUpdate` → `update.mjs:handleAction` | 桌面专属 | 不可用 |
| D04 | `update_install` | 准备安装包并关闭窗口，返回 `{}`；后续由入口完成安装 | `desktop.mjs:installUpdate` → `update.mjs:handleAction` | 桌面专属 | 不可用 |
| D05 | `workspace_info` | 返回 `path`、`notice`、`disabled` | `desktop.mjs:workspaceInfo` → `workspace.mjs:loadWorkspaceSettings` | 桌面专属 | 不可用；显示 Windows 桌面版说明 |
| D06 | `workspace_open` | Windows 下打开书库文件夹，返回 `{}` | `desktop.mjs:openWorkspaceFolder` → `workspace.mjs:workspaceAction('open')` | 桌面专属 | 不可用 |
| D07 | `workspace_choose` | 原生文件夹对话框；取消返回 `{}`，选择后返回迁移预览 | `desktop.mjs:chooseWorkspace` → `workspace.mjs:workspaceAction('choose')` | 桌面专属 | 不可用 |
| D08 | `workspace_start` | 创建迁移任务并关闭窗口，返回 `{}` | `desktop.mjs:startWorkspaceMigration` → `workspace.mjs:workspaceAction('start')` | 桌面专属 | 不可用 |
| D09 | `workspace_ready` | 确认新工作区并启动旧副本异步清理，返回 `{}` | `desktop.mjs:confirmWorkspaceStarted` → `app.mjs:confirmWorkspaceStarted` | 桌面专属 | 不可用；先检查 `workspace` 能力 |

前端统一适配器为 `web/features/settings/desktop.mjs`。`capability(name)` / `capabilities()` 提供 `workspace`、`updates`、`openFolder` 三类能力描述：未检测到 `window.pywebview` 时为 `unavailable`，已检测到桌面桥但尚未收到 `pywebviewready` 时为 `pending`，就绪后按所需方法是否均为函数解析为 `available` 或带 `missingMethods` 的 `unavailable`。`workspace` 覆盖工作区信息、选择、启动与启动确认，`openFolder` 单独覆盖打开书库文件夹，`updates` 覆盖状态、检查、下载与安装。工作区调用通过 `workspaceInfo()`、`openWorkspaceFolder()`、`chooseWorkspace()`、`startWorkspaceMigration()`、`confirmWorkspaceStarted()` 语义方法进入适配层，能力失败与原生异常统一返回 `{error}`。更新调用通过 `updateStatus()`、`checkForUpdates()`、`downloadUpdate()`、`installUpdate()` 进入适配层，能力失败与原生异常统一返回 `{error}`；设置模块按能力状态降级，不再拼接 `update_` 方法名。工作区与更新区域在渲染及动作分发前读取能力：pending 显示加载态并禁用操作，浏览器或部分桥显示带说明的禁用控件，桌面就绪后恢复原有流程；`openFolder` 独立决定「打开文件夹」是否可用。`onReady` 与 `onWorkspaceUpdated` 仅用于桌面桥就绪和书库更新通知。

## 4. 核对结果

- `app/api/` 注册路由：35；`app/main.py` 额外健康检查：1；合计 **36**。
- 分类：**核心业务 33、本地文件增强 3、桌面专属 HTTP 路由 0**。
- `require_local_browser` 路由：4；另有 A03 使用独立本机删除门禁。
- `WorkspaceBridge` 公开方法：**9**（更新 4、工作区 5）。
- 当前产品前端无调用方：**5** 个 HTTP 路由。
- 自动化核对：运行 `python -m unittest tests.test_capability_inventory -q`，检查路由与桥方法无遗漏、无重复，并逐项校验分类合法、唯一且计数一致。
