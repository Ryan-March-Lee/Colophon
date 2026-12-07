from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from .. import repo
from .deps import Db
from .local import is_local_request
from .schemas import (
    AttachPdfOut,
    DeleteItemOut,
    FieldsIn,
    ItemListOut,
    ItemOut,
    ItemPatchIn,
)

router = APIRouter()


@router.get("/api/items", response_model=ItemListOut)
def list_items(conn: Db) -> dict:
    items = repo.list_items(conn)
    return {"items": items, "total": len(items)}


@router.get("/api/items/{item_id}", response_model=ItemOut)
def get_item(item_id: str, conn: Db) -> dict:
    item = repo.get_item(conn, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@router.delete("/api/items/{item_id}", response_model=DeleteItemOut)
def delete_item(item_id: str, request: Request, conn: Db) -> dict:
    # 旧页面的删除请求可能没有授权移除 PDF，必须重新打开新版确认框。
    if not is_local_request(request) or request.headers.get("x-colophon-delete") != "permanent":
        raise HTTPException(status_code=403, detail="请在本机重新打开 Colophon 后确认永久删除。")
    try:
        result = repo.delete_item(conn, item_id)
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail="无法删除本地 PDF。若文件正在使用，请关闭后重试。") from exc
    except (OSError, RuntimeError) as exc:
        raise HTTPException(status_code=409, detail="无法删除本地 PDF，文献条目已保留。") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="item not found")
    return result


@router.get("/api/items/{item_id}/file")
def item_file(item_id: str, conn: Db) -> FileResponse:
    found = repo.get_item_file(conn, item_id)
    if not found:
        raise HTTPException(status_code=404, detail="no file for this item")
    return FileResponse(
        found["path"],
        media_type=found["mime"],
        filename=found["name"],
        content_disposition_type="inline",
    )


@router.post("/api/items/{item_id}/file", response_model=AttachPdfOut)
async def attach_item_file(item_id: str, conn: Db, file: UploadFile = File(...)) -> dict:
    data = await file.read()
    result = repo.attach_pdf(conn, item_id, file.filename or "paper.pdf", data)
    if result["status"] == "missing":
        raise HTTPException(status_code=404, detail="item not found")
    if result["status"] == "error":
        raise HTTPException(status_code=400, detail=result["reason"])
    return result


@router.get("/api/import/queue", response_model=ItemListOut)
def import_queue(conn: Db) -> dict:
    items = repo.import_queue(conn)
    return {"items": items, "total": len(items)}


@router.patch("/api/items/{item_id}", response_model=ItemOut)
def patch_item(item_id: str, payload: ItemPatchIn, conn: Db) -> dict:
    fields = payload.model_dump(exclude_unset=True)
    item = repo.patch_item(conn, item_id, fields)
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@router.patch("/api/items/{item_id}/fields", response_model=ItemOut)
def patch_fields(item_id: str, payload: FieldsIn, conn: Db) -> dict:
    fields = payload.model_dump(exclude_unset=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        item = repo.patch_fields(conn, item_id, fields)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item
