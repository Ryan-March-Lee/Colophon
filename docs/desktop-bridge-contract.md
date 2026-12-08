# WorkspaceBridge 桌面桥契约

> 对应前后端解耦计划步骤 4.5。实现位于 `app/workspace_ui.py:WorkspaceBridge`；这里记录当前已经存在的契约，不新增或改变桌面能力。

## 1. 边界与装配

- `run.py` 是唯一装配入口：桌面模式启动 FastAPI 后创建 `WorkspaceBridge`，并通过 `webview.create_window(..., js_api=bridge)` 暴露给应用自己的 WebView。浏览器模式不创建或注入该桥。
- `app/api/` 只处理 HTTP 业务，不得导入 `app/workspace_ui.py`，不得调用原生文件对话框、窗口关闭或更新安装方法。窗口生命周期、工作区迁移和更新属于桌面进程职责。
- `WorkspaceBridge` 不承载普通文献业务，不访问 `app.api`，也不注册 FastAPI 路由。文献、标签、元数据、整理和 AI 等业务继续通过 `app/api/` 的 HTTP 接口提供。
- 桥只接受应用自身的桌面页面调用。`WorkspaceBridge._guard()` 会先比较 WebView 当前 URL（忽略 fragment）与启动时记录的主 URL；不匹配时拒绝操作。
- `tests/test_desktop_boundary.py` 用 AST 检查上述导入方向，并固定 `run.py` 的装配位置。桥方法清单仍由 `tests/test_capability_inventory.py` 核对。

## 2. 通用调用约定

9 个公开方法均为 **无参数** 方法。前端由 `web/features/settings/desktop.mjs` 先检查 `workspace`、`updates` 或 `openFolder` 能力，再调用对应语义化方法；不得由业务组件拼接方法名。

所有方法返回可直接 JSON 序列化的对象，不返回 Python `Path`、线程或异常实例：

| 结果 | 结构 | 含义 |
| --- | --- | --- |
| 成功 | 具体方法的对象，或无业务数据时 `{}` | 调用方按返回字段处理；`{}` 不代表可继续迁移或安装 |
| 可预期失败 | `{"error": string}` | `WorkspaceError`、`OSError`、`sqlite3.Error` 或 `UpdateError` 经 `_call()` 转换为用户可读信息；磁盘不足另有专门提示 |
| 桥调用异常 | 前端适配层转换为 `{error: string}` | 例如桥序列化失败、窗口已关闭等；异常文本不直接展示，统一使用对应语义操作的可读提示，前端不得继续执行依赖成功的后续动作 |

错误信息面向用户展示，不承诺稳定字符串，也不应被用于程序分支。调用方应同时根据具体方法的返回字段判断是否成功，例如仅收到更新状态对象时，`state` 仍可能是 `check-error` 或 `available`。

`workspace_choose` 的忙碌返回与用户取消均返回 `{}`，调用方不得把 `{}` 解释为已选择目标。`workspace_start`、`workspace_ready` 和 `update_install` 成功后会关闭或重启窗口，调用方不应等待新的页面响应。

## 3. 方法契约

### 更新能力（`updates`）

| 方法 | 参数 | 成功返回 | 主要失败或特殊状态 |
| --- | --- | --- | --- |
| `update_status()` | 无 | 更新状态对象，字段见下 | 预期失败返回 `{error}`；状态对象内的 `disabled` / `error` 是更新状态，不是桥异常 |
| `update_check()` | 无 | 当前更新状态对象；可启动后台检查 | 状态不允许检查或应用正在退出时返回当前状态，不启动任务 |
| `update_download()` | 无 | 当前更新状态对象；可从 `available` 启动后台下载 | 状态不允许下载时返回当前状态；网络、空间、大小或签名失败体现在状态 `error` 中 |
| `update_install()` | 无 | `{}`，表示安装包已验证并请求关闭窗口 | 未下载、工作区迁移/清理未完成、桥忙碌或窗口关闭失败时返回 `{error}`；安装由入口进程接续 |

更新状态对象字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `version` | string | 当前构建版本 |
| `state` | string | `disabled`、`idle`、`checking`、`check-error`、`current`、`available`、`downloading`、`ready` 或 `installing` |
| `disabled` | string | 禁用原因；可用时为空字符串 |
| `latest` | string \| null | 已发现的正式版本；未发现时 `null` |
| `notes` | string | 更新说明；无更新时为空字符串 |
| `size` | number | 安装包字节数；无更新时为 `0` |
| `received` | number | 已下载字节数；新任务或失败时通常为 `0` |
| `error` | string | 最近一次更新失败的可读信息；无失败时为空字符串 |

桥只从已签名更新清单选择安装包，不接受页面提供的 URL 或可执行文件路径。`update_install()` 返回后，真正的安装、数据库备份和进程替换仍由 `run.py` / `app/updater.py` 完成。

### 工作区与文件夹能力（`workspace` / `openFolder`）

| 方法 | 参数 | 成功返回 | 主要失败或特殊状态 |
| --- | --- | --- | --- |
| `workspace_info()` | 无 | `{path: string, notice: string, disabled: string}` | 预期失败返回 `{error}` |
| `workspace_open()` | 无 | `{}`，已请求系统打开当前书库文件夹 | 非 Windows 或系统调用失败时返回 `{error}` |
| `workspace_choose()` | 无 | 迁移预览对象，见下 | 用户取消或桥忙碌时返回 `{}`；迁移中、路径不可用或空间不足时返回 `{error}` |
| `workspace_start()` | 无 | `{}`，已保存迁移任务并请求关闭窗口 | 无预览、正在退出、迁移/清理未完成或桥忙碌时返回 `{error}` |
| `workspace_ready()` | 无 | `{}`，已确认新工作区；有待清理任务时启动后台清理 | 目标校验失败返回 `{error}`；无任务、正在退出或清理已运行时返回 `{}` |

工作区信息字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `path` | string | 当前书库目录的本地绝对路径 |
| `notice` | string | 清理提示或持久化通知；无通知时为空字符串 |
| `disabled` | string | 禁止迁移的原因；允许迁移时为空字符串 |

迁移预览字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `source` | string | 原书库目录 |
| `target` | string | 实际迁移目标目录；页面只展示，不得改写后传回桥 |
| `bytes` | number | 待复制字节数 |
| `free` | number | 目标父目录可用字节数 |
| `files` | number | 待复制文件数 |

预览保存在桥进程内，`workspace_start()` 不接受页面提供的目标路径。启动确认后，旧副本清理在后台线程执行，完成或失败后通过 `colophon-workspace-updated` 页面事件通知；清理失败不阻塞已启用的新工作区，下一次启动会重试。

## 4. 变更规则

- 新增、删除或改名公开桥方法时，同步更新本文件、`docs/api-desktop-capability-inventory.md`、`web/features/settings/desktop.mjs` 的能力方法清单及测试。
- 改变返回字段、类型、可空性或调用副作用时，应视为桌面契约变化，并同步更新前端适配层和对应回归测试。桥不属于 HTTP `API_REVISION` 的版本空间，不通过修改该 revision 代替桥契约检查。
- 不得为了复用方便把桌面方法复制进 `app/api/`，也不得把文献 CRUD 添加到 `WorkspaceBridge`。新普通业务能力应通过显式 HTTP 契约提供；确需新增原生能力时，先明确能力归类、浏览器降级和桥契约。
