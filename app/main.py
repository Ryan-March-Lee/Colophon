from __future__ import annotations

import json
import os
import stat
import string
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import API_REVISION
from . import ai as ai_src
from . import clean
from . import metadata as metadata_src
from . import repo, sharing
from .db import init_db, connect
from .paths import resource_root
from .release import installed_build

RESOURCE = resource_root()
WEB = RESOURCE / "web"
DOCS = RESOURCE / "docs"

app = FastAPI(title="Colophon", version=installed_build().version)
init_db()
_review_conn = connect()
try:
    repo.mark_items_missing_metadata_for_review(_review_conn)
finally:
    _review_conn.close()

if DOCS.is_dir():
    app.mount("/design", StaticFiles(directory=DOCS), name="design")
app.mount("/static", StaticFiles(directory=WEB), name="static")


# ---------------------------------------------------------------- 页面

@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    # 开发时改完页面，重开窗口就能拿到最新 HTML；避免 WebView2 用启发式缓存显示旧界面
    return FileResponse(
        WEB / "index.html",
        headers={"Cache-Control": "no-store, must-revalidate"},
    )


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> FileResponse:
    icon = WEB / "favicon.ico"
    if not icon.is_file():
        raise HTTPException(status_code=404, detail="no favicon")
    return FileResponse(icon, media_type="image/x-icon")


# ---------------------------------------------------------------- 模型

class ItemPatch(BaseModel):
    starred: bool | None = None
    note_md: str | None = None


class TagEditIn(BaseModel):
    definition: str = Field(default="", max_length=120)


class TagRenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class TagRenameConfirmIn(TagRenameIn):
    token: str = Field(pattern=r"^[0-9a-f]{64}$")


class TagIn(BaseModel):
    facet: Literal["topic", "author", "org", "year"]
    name: str = Field(min_length=1, max_length=120)
    # 只在 facet="topic" 时生效；都给或都不给都合法（都不给 = 未分组）
    group_id: str | None = None
    group_name: str | None = Field(default=None, max_length=120)
    # 阅读器使用明确的分组，检查已有同名标签的归属。
    require_group_match: bool = False


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str | None = Field(default=None, max_length=32)


class GroupAssignIn(BaseModel):
    tag_id: str
    # 省略或 null = 移回未分组
    group_id: str | None = None
    group_name: str | None = Field(default=None, max_length=120)
    # 显式 null 校验未分组；省略则不校验来源组。
    expected_group_id: str | None = None


class MergeIn(BaseModel):
    facet: Literal["topic", "author", "org"]
    from_name: str = Field(min_length=1, max_length=120)
    to_name: str = Field(min_length=1, max_length=120)


class FieldsIn(BaseModel):
    title: str | None = None
    abstract: str | None = None
    year: int | None = None
    venue: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    url: str | None = None
    authors: list[str] | None = None
    orgs: list[str] | None = None


class MetadataRefreshIn(BaseModel):
    candidate: FieldsIn
    token: str = Field(pattern=r"^[0-9a-f]{64}$")


class FetchQueueIn(BaseModel):
    limit: int = Field(default=10, ge=1, le=50)
    itemId: str | None = None


class ImportPathsIn(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=5000)
    folder: str | None = None


class ShareExportIn(BaseModel):
    item_ids: list[str] = Field(min_length=1, max_length=sharing.MAX_ITEMS)
    groups: bool = False
    notes: bool = False


class ShareImportIn(BaseModel):
    path: str
    token: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class AISettingsIn(BaseModel):
    baseUrl: str | None = None
    model: str | None = None
    apiKey: str | None = None
    clearKey: bool = False


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    itemIds: list[str] = Field(default_factory=list, max_length=500)
    conversationId: str | None = None
    includeCitations: bool = True


# ---------------------------------------------------------------- 读

@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "app": "Colophon", "version": app.version, "apiRevision": API_REVISION}


@app.get("/api/items")
def list_items() -> dict:
    conn = connect()
    try:
        items = repo.list_items(conn)
    finally:
        conn.close()
    return {"items": items, "total": len(items)}


@app.get("/api/items/{item_id}")
def get_item(item_id: str) -> dict:
    conn = connect()
    try:
        item = repo.get_item(conn, item_id)
    finally:
        conn.close()
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@app.delete("/api/items/{item_id}")
def delete_item(item_id: str, request: Request) -> dict:
    # 旧页面的删除请求可能没有授权移除 PDF，必须重新打开新版确认框。
    if not _is_local_request(request) or request.headers.get("x-colophon-delete") != "permanent":
        raise HTTPException(status_code=403, detail="请在本机重新打开 Colophon 后确认永久删除。")
    conn = connect()
    try:
        result = repo.delete_item(conn, item_id)
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail="无法删除本地 PDF。若文件正在使用，请关闭后重试。") from exc
    except (OSError, RuntimeError) as exc:
        raise HTTPException(status_code=409, detail="无法删除本地 PDF，文献条目已保留。") from exc
    finally:
        conn.close()
    if result is None:
        raise HTTPException(status_code=404, detail="item not found")
    return result


@app.get("/api/items/{item_id}/file")
def item_file(item_id: str) -> FileResponse:
    conn = connect()
    try:
        found = repo.get_item_file(conn, item_id)
    finally:
        conn.close()
    if not found:
        raise HTTPException(status_code=404, detail="no file for this item")
    return FileResponse(
        found["path"],
        media_type=found["mime"],
        filename=found["name"],
        content_disposition_type="inline",
    )


@app.post("/api/items/{item_id}/file")
async def attach_item_file(item_id: str, file: UploadFile = File(...)) -> dict:
    data = await file.read()
    conn = connect()
    try:
        result = repo.attach_pdf(conn, item_id, file.filename or "paper.pdf", data)
    finally:
        conn.close()
    if result["status"] == "missing":
        raise HTTPException(status_code=404, detail="item not found")
    if result["status"] == "error":
        raise HTTPException(status_code=400, detail=result["reason"])
    return result


@app.get("/api/import/queue")
def import_queue() -> dict:
    conn = connect()
    try:
        items = repo.import_queue(conn)
    finally:
        conn.close()
    return {"items": items, "total": len(items)}


@app.get("/api/tags")
def list_tags() -> dict:
    conn = connect()
    try:
        return repo.list_tag_groups(conn)
    finally:
        conn.close()


@app.get("/api/tags/flat")
def list_tags_flat() -> dict:
    conn = connect()
    try:
        tags = repo.list_tags(conn)
    finally:
        conn.close()
    return {"tags": tags, "total": len(tags)}


@app.post("/api/groups")
def create_group(payload: GroupIn) -> dict:
    conn = connect()
    try:
        try:
            conn.execute("BEGIN IMMEDIATE")
            group_id = repo.ensure_tag_group(conn, payload.name, payload.color or "")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        conn.commit()
    finally:
        conn.close()
    return {"id": group_id, "name": payload.name.strip()}


@app.delete("/api/groups/{group_id}")
def delete_group(group_id: str) -> dict:
    conn = connect()
    try:
        affected = repo.delete_tag_group(conn, group_id)
    finally:
        conn.close()
    if affected is None:
        raise HTTPException(status_code=404, detail="group not found")
    return {"ok": True, "movedToUnfiled": affected}


@app.post("/api/groups/assign")
def assign_group(payload: GroupAssignIn) -> dict:
    conn = connect()
    try:
        group_id = payload.group_id
        try:
            if "expected_group_id" in payload.model_fields_set:
                conn.execute("BEGIN IMMEDIATE")
                current = conn.execute(
                    "SELECT t.id, m.group_id FROM tag t "
                    "LEFT JOIN tag_group_member m ON m.tag_id = t.id "
                    "WHERE t.id = ? AND t.deleted_at IS NULL",
                    (payload.tag_id,),
                ).fetchone()
                if not current:
                    raise HTTPException(status_code=404, detail="tag not found")
                if current["group_id"] != payload.expected_group_id:
                    raise HTTPException(status_code=409, detail="tag group changed")
            if not group_id and payload.group_name and payload.group_name.strip():
                group_id = repo.ensure_tag_group(conn, payload.group_name)
            result = repo.set_tag_group(conn, payload.tag_id, group_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    if not result:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


@app.patch("/api/tags/{tag_id}/definition")
def patch_tag_definition(tag_id: str, payload: TagEditIn) -> dict:
    conn = connect()
    try:
        result = repo.set_tag_definition(conn, tag_id, payload.definition)
    finally:
        conn.close()
    if not result:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


def _tag_rename_result(tag_id: str, name: str, token: str | None = None) -> tuple[dict, bool]:
    conn = connect()
    try:
        result = repo.rename_tag(conn, tag_id, name, token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    if result is None:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


@app.post("/api/tags/{tag_id}/rename/preview")
def preview_tag_rename(tag_id: str, payload: TagRenameIn) -> dict:
    plan, _ = _tag_rename_result(tag_id, payload.name)
    return plan


@app.patch("/api/tags/{tag_id}/rename")
def confirm_tag_rename(tag_id: str, payload: TagRenameConfirmIn) -> dict:
    plan, applied = _tag_rename_result(tag_id, payload.name, payload.token)
    if not applied:
        raise HTTPException(status_code=409, detail=plan)
    return plan


@app.delete("/api/tags/{tag_id}")
def delete_tag(tag_id: str, expected_count: int = Query(ge=0)) -> dict:
    conn = connect()
    try:
        result = repo.delete_tag(conn, tag_id, expected_count)
    finally:
        conn.close()
    if result is None:
        raise HTTPException(status_code=404, detail="tag not found")
    affected, deleted = result
    if not deleted:
        raise HTTPException(status_code=409, detail={"affectedItems": affected})
    return {"ok": True, "affectedItems": affected}


# ---------------------------------------------------------------- 写

@app.patch("/api/items/{item_id}")
def patch_item(item_id: str, payload: ItemPatch) -> dict:
    fields = payload.model_dump(exclude_unset=True)
    conn = connect()
    try:
        item = repo.patch_item(conn, item_id, fields)
    finally:
        conn.close()
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@app.post("/api/items/{item_id}/tags")
def add_tag(item_id: str, payload: TagIn) -> dict:
    conn = connect()
    try:
        try:
            item = repo.add_tag(
                conn,
                item_id,
                payload.facet,
                payload.name,
                group_id=payload.group_id,
                group_name=payload.group_name,
                require_group_match=payload.require_group_match,
            )
        except repo.TagGroupMismatch as exc:
            raise HTTPException(status_code=409, detail={
                "tag_name": exc.tag_name,
                "group_id": exc.group_id,
                "group_name": exc.group_name,
            }) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@app.delete("/api/items/{item_id}/tags")
def remove_tag(item_id: str, facet: str, name: str) -> dict:
    conn = connect()
    try:
        try:
            item = repo.remove_tag(conn, item_id, facet, name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@app.post("/api/merge")
def merge(payload: MergeIn) -> dict:
    conn = connect()
    try:
        try:
            repo.merge(conn, payload.facet, payload.from_name, payload.to_name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    return {"ok": True}


# ---------------------------------------------------------------- 元数据

@app.post("/api/items/{item_id}/metadata")
def fetch_item_metadata(item_id: str) -> dict:
    conn = connect()
    try:
        state = repo.metadata_state(conn, item_id)
        if state is None:
            raise HTTPException(status_code=404, detail="item not found")
        found = repo.get_item_file(conn, item_id)
        report = metadata_src.resolve(
            filename=found["name"] if found else "",
            path=found["path"] if found else None,
            title_hint=state["title"],
            known_doi=state["doi"],
            known_arxiv=state["arxiv_id"],
            current=state,
            conn=conn,
            use_ai=True,
        )
        if report.get("status") != "ok":
            return {"ok": False, "report": report}
        keep_review = bool(report.get("needsCheck")) or (
            state["needs_review"] and not metadata_src.missing_fields(state)
        )
        item = repo.apply_metadata(
            conn,
            item_id,
            report["meta"],
            keep_review=keep_review,
        )
        if report["meta"].get("conflict"):
            report["message"] = report.get("message", "") + "（DOI / arXiv 已在另一条上，未重复写入）"
    finally:
        conn.close()
    return {"ok": True, "item": item, "report": report}


@app.post("/api/items/{item_id}/metadata/refresh/preview")
def preview_metadata_refresh(item_id: str) -> dict:
    conn = connect()
    try:
        state = repo.metadata_state(conn, item_id)
        if state is None:
            raise HTTPException(status_code=404, detail="item not found")
        found = repo.get_item_file(conn, item_id)
        report = metadata_src.resolve(
            filename=found["name"] if found else "",
            path=found["path"] if found else None,
            title_hint=state["title"],
            known_doi=state["doi"],
            known_arxiv=state["arxiv_id"],
            use_ai=False,
            refresh=True,
        )
        matched = report.get("status") == "ok"
        raw_candidate = (report.get("meta") or {}) if matched else {}
        candidate = FieldsIn.model_validate(raw_candidate).model_dump(exclude_none=True)
        with conn:
            conn.execute("BEGIN")
            plan = repo.metadata_refresh_plan(conn, item_id, candidate)
        if plan is None:
            raise HTTPException(status_code=404, detail="item not found")
        return {
            **plan,
            "candidate": candidate,
            "source": report.get("source", ""),
            "found": matched,
        }
    finally:
        conn.close()


@app.patch("/api/items/{item_id}/metadata/refresh")
def confirm_metadata_refresh(item_id: str, payload: MetadataRefreshIn) -> dict:
    conn = connect()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            plan = repo.metadata_refresh_plan(conn, item_id, payload.candidate.model_dump(exclude_none=True))
            if plan is None:
                raise HTTPException(status_code=404, detail="item not found")
            if plan["token"] != payload.token:
                raise HTTPException(status_code=409, detail=plan)
            changes = {change["field"]: change["after"] for change in plan["changes"]}
            if changes:
                repo.patch_fields(conn, item_id, changes)
            return {"updated": len(changes)}
    finally:
        conn.close()


@app.post("/api/import/queue/fetch")
def fetch_queue_metadata(payload: FetchQueueIn) -> dict:
    conn = connect()
    results: list[dict] = []
    try:
        item_filter = " AND id = ?" if payload.itemId is not None else ""
        params = (payload.itemId, payload.limit) if payload.itemId is not None else (payload.limit,)
        rows = conn.execute(
            "SELECT id, title, doi, arxiv_id FROM item "
            "WHERE needs_review = 1 AND deleted_at IS NULL" + item_filter + " ORDER BY rowid LIMIT ?",
            params,
        ).fetchall()
        for row in rows:
            state = repo.metadata_state(conn, row["id"])
            if state is None or not state["needs_review"]:
                continue
            found = repo.get_item_file(conn, row["id"])
            try:
                report = metadata_src.resolve(
                    filename=found["name"] if found else "",
                    path=found["path"] if found else None,
                    title_hint=row["title"],
                    known_doi=row["doi"] or "",
                    known_arxiv=row["arxiv_id"] or "",
                    current=state,
                    conn=conn,
                    use_ai=False,  # 批量只跑规则，避免一次请求里连续等模型
                )
            except Exception as exc:  # 单条失败不阻塞整批
                report = {"status": "error", "message": str(exc)}
            item = None
            if report.get("status") == "ok":
                keep_review = state["needs_review"] and not metadata_src.missing_fields(state)
                item = repo.apply_metadata(
                    conn, row["id"], report["meta"], keep_review=keep_review
                )
                if report["meta"].get("conflict"):
                    report["message"] = report.get("message", "") + "（已在另一条上，未重复写入）"
            results.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "status": report.get("status"),
                    "complete": bool(item and not item["needsReview"]),
                    "message": report.get("message", ""),
                }
            )
    finally:
        conn.close()

    return {
        "total": len(results),
        "ok": sum(1 for r in results if r["status"] == "ok"),
        "completed": sum(1 for r in results if r["complete"]),
        "results": results,
    }


@app.patch("/api/items/{item_id}/fields")
def patch_fields(item_id: str, payload: FieldsIn) -> dict:
    fields = payload.model_dump(exclude_unset=True)
    conn = connect()
    try:
        try:
            conn.execute("BEGIN IMMEDIATE")
            item = repo.patch_fields(conn, item_id, fields)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
    finally:
        conn.close()
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


# ---------------------------------------------------------------- AI

@app.get("/api/settings/ai")
def get_ai_settings() -> dict:
    conn = connect()
    try:
        return ai_src.public_settings(conn)
    finally:
        conn.close()


@app.put("/api/settings/ai")
def put_ai_settings(payload: AISettingsIn) -> dict:
    conn = connect()
    try:
        ai_src.save_settings(
            conn,
            base_url=payload.baseUrl,
            model=payload.model,
            api_key=payload.apiKey,
            clear_key=payload.clearKey,
        )
        return ai_src.public_settings(conn)
    finally:
        conn.close()


@app.post("/api/ai/ask")
def ai_ask(payload: AskIn) -> dict:
    conn = connect()
    try:
        return ai_src.ask(
            conn,
            payload.question,
            payload.itemIds,
            payload.conversationId,
            include_citations=payload.includeCitations,
        )
    except ai_src.MissingKey as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ai_src.NoContent as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ai_src.ModelError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    finally:
        conn.close()


@app.get("/api/conversations/{conversation_id}")
def get_conversation(conversation_id: str) -> dict:
    conn = connect()
    try:
        conv = conn.execute(
            "SELECT id, title, scope_json, created_at FROM conversation WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if conv is None:
            raise HTTPException(status_code=404, detail="conversation not found")
        rows = conn.execute(
            "SELECT role, content, cites_json, model, created_at FROM message "
            "WHERE conversation_id = ? ORDER BY rowid",
            (conversation_id,),
        ).fetchall()
    finally:
        conn.close()
    return {
        "id": conv["id"],
        "title": conv["title"],
        "scope": json.loads(conv["scope_json"]),
        "createdAt": conv["created_at"],
        "messages": [
            {
                "role": row["role"],
                "content": row["content"],
                "citations": json.loads(row["cites_json"] or "[]"),
                "model": row["model"],
                "createdAt": row["created_at"],
            }
            for row in rows
        ],
    }


# ---------------------------------------------------------------- 导入

MAX_FS_FILES = 2000
_FS_SKIP_DIRS = {"$RECYCLE.BIN", "System Volume Information", "node_modules"}


def _is_local_request(request: Request) -> bool:
    # 文件操作要求回环地址，同时校验 Host 防止 DNS 重绑定。
    local_hosts = {"127.0.0.1", "localhost", "::1"}
    return (
        request.client is not None
        and request.client.host in local_hosts
        and request.url.hostname in local_hosts
    )


def _require_local_browser(request: Request) -> None:
    if not _is_local_request(request) or request.headers.get("x-colophon-import") != "1":
        raise HTTPException(status_code=403, detail="只能在本机 Colophon 中浏览文件")


def _local_path(raw: str) -> Path:
    try:
        path = Path(raw)
        if not path.is_absolute() or (os.name == "nt" and path.drive.startswith("\\")):
            raise ValueError
        resolved = path.resolve(strict=True)
        if os.name == "nt" and resolved.drive.startswith("\\"):
            raise ValueError
        return resolved
    except (OSError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=404, detail="本地路径不存在或不可读") from exc


def _fs_hidden(entry: os.DirEntry) -> bool:
    """隐藏项不列：点开头的、以及 Windows 标记为隐藏/系统的。"""
    if entry.name.startswith(".") or entry.name in _FS_SKIP_DIRS:
        return True
    if os.name != "nt":
        return False
    try:
        attrs = entry.stat(follow_symlinks=False).st_file_attributes
    except (OSError, AttributeError):
        return True
    flags = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 0) | getattr(
        stat, "FILE_ATTRIBUTE_SYSTEM", 0
    )
    return bool(attrs & flags)


def _windows_known_folder(folder_id: str) -> Path | None:
    if os.name != "nt":
        return None

    import ctypes
    from ctypes import wintypes

    guid = (ctypes.c_ubyte * 16).from_buffer_copy(UUID(folder_id).bytes_le)
    path = ctypes.c_void_p()
    get_path = ctypes.windll.shell32.SHGetKnownFolderPath
    get_path.argtypes = (
        ctypes.c_void_p, wintypes.DWORD, wintypes.HANDLE, ctypes.POINTER(ctypes.c_void_p)
    )
    get_path.restype = ctypes.c_long
    free = ctypes.windll.ole32.CoTaskMemFree
    free.argtypes = (ctypes.c_void_p,)
    free.restype = None
    try:
        if get_path(guid, 0, None, ctypes.byref(path)) == 0 and path.value:
            return Path(ctypes.wstring_at(path.value))
        return None
    finally:
        if path.value:
            free(path)


def _fs_roots() -> list[dict]:
    roots: list[dict] = []
    seen: set[Path] = set()

    def add(name: str, path: Path, kind: str) -> None:
        try:
            resolved = _local_path(str(path))
            if resolved in seen or not resolved.is_dir():
                return
        except HTTPException:
            return
        seen.add(resolved)
        roots.append({"name": name, "path": str(resolved), "kind": kind})

    home = Path.home()
    for name, fallback, kind, folder_id in (
        ("桌面", "Desktop", "desktop", "B4BFCC3A-DB2C-424C-B029-7FE99A87C641"),
        ("下载", "Downloads", "downloads", "374DE290-123F-4565-9164-39C4925E467B"),
        ("文档", "Documents", "documents", "FDD39AD0-238F-46AF-ADB4-6C85480369C7"),
    ):
        add(name, _windows_known_folder(folder_id) or home / fallback, kind)
    add("主目录", home, "home")
    if os.name == "nt":
        for letter in string.ascii_uppercase:
            add(f"{letter}:\\", Path(f"{letter}:\\"), "drive")
    else:
        add("/", Path("/"), "drive")
    return roots


@app.get("/api/fs/list", dependencies=[Depends(_require_local_browser)])
def fs_list(path: str | None = None, kind: Literal["pdf", "share"] = "pdf") -> dict:
    """应用内导入窗的目录列表：按导入类型列文件，不列隐藏项。"""
    suffix = sharing.SUFFIX if kind == "share" else ".pdf"
    if not path:
        return {
            "path": "",
            "parent": None,
            "roots": _fs_roots(),
            "dirs": [],
            "files": [],
            "truncated": False,
        }

    target = _local_path(path)
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="文件夹不存在或不可读")

    dirs: list[dict] = []
    files: list[dict] = []
    truncated = False
    try:
        with os.scandir(target) as entries:
            for entry in entries:
                try:
                    if _fs_hidden(entry):
                        continue
                    if entry.is_dir(follow_symlinks=False):
                        dirs.append({"name": entry.name, "path": entry.path})
                    elif entry.is_file(follow_symlinks=False) and (
                        entry.name.lower().endswith(suffix)
                    ):
                        files.append(
                            {
                                "name": entry.name,
                                "path": entry.path,
                            }
                        )
                except OSError:
                    continue
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法读取这个文件夹：{exc}") from exc

    dirs.sort(key=lambda d: d["name"].casefold())
    files.sort(key=lambda f: f["name"].casefold())
    if len(files) > MAX_FS_FILES:
        files = files[:MAX_FS_FILES]
        truncated = True

    parent = target.parent
    return {
        "path": str(target),
        "parent": None if parent == target else str(parent),
        "roots": [],
        "dirs": dirs,
        "files": files,
        "truncated": truncated,
    }


def _walk_pdfs(root: Path, errors: list[dict]):
    def record_error(exc: OSError) -> None:
        errors.append({"status": "error", "reason": str(exc), "filename": exc.filename or ""})

    for dirpath, dirnames, filenames in os.walk(root, onerror=record_error):
        # Windows 上 junction 不一定被 os.walk 当成符号链接。
        for name in dirnames[:]:
            try:
                info = (Path(dirpath) / name).lstat()
                if stat.S_ISLNK(info.st_mode) or (
                    getattr(info, "st_reparse_tag", None)
                    == getattr(stat, "IO_REPARSE_TAG_MOUNT_POINT", 0xA0000003)
                ):
                    dirnames.remove(name)
            except OSError as exc:
                dirnames.remove(name)
                record_error(exc)
        dirnames.sort(key=str.casefold)
        for name in sorted(filenames, key=str.casefold):
            if name.lower().endswith(".pdf"):
                yield Path(dirpath) / name


@app.post("/api/import/paths", dependencies=[Depends(_require_local_browser)])
def import_paths(payload: ImportPathsIn) -> dict:
    """按路径导入选中的 PDF，或整个文件夹（含各级子文件夹）。"""
    if bool(payload.folder) == bool(payload.paths):
        raise HTTPException(status_code=400, detail="请选择 PDF 或一个文件夹")

    results: list[dict] = []
    if payload.folder:
        root = _local_path(payload.folder)
        if not root.is_dir():
            raise HTTPException(status_code=404, detail="文件夹不存在或不可读")
        targets = _walk_pdfs(root, results)
    else:
        targets = map(Path, payload.paths)

    conn = connect()
    try:
        for target in targets:
            try:
                if not target.is_absolute() or target.suffix.lower() != ".pdf" or target.is_symlink():
                    raise ValueError("不是可导入的本地 PDF 文件")
                source = _local_path(str(target))
                if not source.is_file():
                    raise ValueError("不是可导入的本地 PDF 文件")
                results.append(
                    repo.import_pdf(conn, target.name, source.read_bytes())
                )
            except (OSError, ValueError, HTTPException) as exc:
                reason = exc.detail if isinstance(exc, HTTPException) else str(exc)
                results.append({"status": "error", "reason": reason, "filename": target.name})
    finally:
        conn.close()

    return {
        "total": len(results),
        "imported": sum(1 for r in results if r["status"] == "imported"),
        "attached": sum(1 for r in results if r["status"] == "attached"),
        "duplicates": sum(1 for r in results if r["status"] == "duplicate"),
        "errors": [r for r in results if r["status"] == "error"],
        "results": results,
    }


@app.post("/api/import")
async def import_files(files: list[UploadFile] = File(...)) -> dict:
    results = []
    conn = connect()
    try:
        for upload in files:
            data = await upload.read()
            results.append(
                repo.import_pdf(conn, upload.filename or "paper.pdf", data)
            )
    finally:
        conn.close()

    return {
        "imported": sum(1 for r in results if r["status"] == "imported"),
        "attached": sum(1 for r in results if r["status"] == "attached"),
        "duplicates": sum(1 for r in results if r["status"] == "duplicate"),
        "errors": [r for r in results if r["status"] == "error"],
        "results": results,
    }


@app.post("/api/share/export", dependencies=[Depends(_require_local_browser)])
def share_export(payload: ShareExportIn) -> Response:
    conn = connect()
    try:
        with conn:
            conn.execute("BEGIN")
            data = sharing.export_package(conn, payload.item_ids, payload.groups, payload.notes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()
    return Response(data, media_type="application/json", headers={"Cache-Control": "no-store"})


@app.post("/api/share/import", dependencies=[Depends(_require_local_browser)])
def share_import(payload: ShareImportIn) -> dict:
    conn = connect()
    try:
        path = Path(payload.path)
        if not path.name.lower().endswith(sharing.SUFFIX) or path.is_symlink():
            raise ValueError("请选择 .colophon.json 文献分享包")
        path = _local_path(payload.path)
        if not path.is_file():
            raise ValueError("请选择一个文献分享包文件")
        with path.open("rb") as source:
            data = source.read(sharing.MAX_BYTES + 1)
        return sharing.import_package(conn, data, payload.token)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()


# ---------------------------------------------------------------- 数据清洗

class CleanOp(BaseModel):
    id: str
    action: Literal["rename", "drop"]
    value: str | None = None


class CleanApplyIn(BaseModel):
    authors: list[CleanOp] = Field(default_factory=list, max_length=2000)
    orgs: list[CleanOp] = Field(default_factory=list, max_length=2000)


@app.get("/api/clean/scan")
def clean_scan() -> dict:
    conn = connect()
    try:
        return clean.scan(conn)
    finally:
        conn.close()


@app.post("/api/clean/apply")
def clean_apply(payload: CleanApplyIn) -> dict:
    conn = connect()
    try:
        result = clean.apply(
            conn,
            author_ops=[op.model_dump() for op in payload.authors],
            org_ops=[op.model_dump() for op in payload.orgs],
        )
    finally:
        conn.close()
    return result
