from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from .. import sharing
from .deps import Db
from .local import local_path, require_local_browser
from .schemas import ShareExportIn, ShareImportIn, ShareImportOut

router = APIRouter()


@router.post("/api/share/export", dependencies=[Depends(require_local_browser)])
def share_export(payload: ShareExportIn, conn: Db) -> Response:
    try:
        with conn:
            conn.execute("BEGIN")
            data = sharing.export_package(conn, payload.item_ids, payload.groups, payload.notes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(data, media_type="application/json", headers={"Cache-Control": "no-store"})


@router.post(
    "/api/share/import",
    dependencies=[Depends(require_local_browser)],
    response_model=ShareImportOut,
)
def share_import(payload: ShareImportIn, conn: Db) -> dict:
    try:
        path = Path(payload.path)
        if not path.name.lower().endswith(sharing.SUFFIX) or path.is_symlink():
            raise ValueError("请选择 .colophon.json 文献分享包")
        path = local_path(payload.path)
        if not path.is_file():
            raise ValueError("请选择一个文献分享包文件")
        with path.open("rb") as source:
            data = source.read(sharing.MAX_BYTES + 1)
        return sharing.import_package(conn, data, payload.token)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
