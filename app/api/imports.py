"""从文件按路径或上传导入 PDF。"""

from __future__ import annotations

import os
import stat
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from .. import repo
from .deps import Db
from .local import local_path, require_local_browser
from .schemas import ImportPathsIn, ImportResultsOut

router = APIRouter()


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


def _import_results(results: list[dict]) -> dict:
    return {
        "total": len(results),
        "imported": sum(1 for r in results if r["status"] == "imported"),
        "attached": sum(1 for r in results if r["status"] == "attached"),
        "duplicates": sum(1 for r in results if r["status"] == "duplicate"),
        "errors": [r for r in results if r["status"] == "error"],
        "results": results,
    }


@router.post(
    "/api/import/paths",
    dependencies=[Depends(require_local_browser)],
    response_model=ImportResultsOut,
)
def import_paths(payload: ImportPathsIn, conn: Db) -> dict:
    """按路径导入选中的 PDF，或整个文件夹（含各级子文件夹）。"""
    if bool(payload.folder) == bool(payload.paths):
        raise HTTPException(status_code=400, detail="请选择 PDF 或一个文件夹")

    results: list[dict] = []
    if payload.folder:
        root = local_path(payload.folder)
        if not root.is_dir():
            raise HTTPException(status_code=404, detail="文件夹不存在或不可读")
        targets = _walk_pdfs(root, results)
    else:
        targets = map(Path, payload.paths)

    for target in targets:
        try:
            if not target.is_absolute() or target.suffix.lower() != ".pdf" or target.is_symlink():
                raise ValueError("不是可导入的本地 PDF 文件")
            source = local_path(str(target))
            if not source.is_file():
                raise ValueError("不是可导入的本地 PDF 文件")
            results.append(repo.import_pdf(conn, target.name, source.read_bytes()))
        except (OSError, ValueError, HTTPException) as exc:
            reason = exc.detail if isinstance(exc, HTTPException) else str(exc)
            results.append({"status": "error", "reason": reason, "filename": target.name})
    return _import_results(results)


@router.post("/api/import", response_model=ImportResultsOut)
async def import_files(conn: Db, files: list[UploadFile] = File(...)) -> dict:
    results = []
    for upload in files:
        data = await upload.read()
        results.append(repo.import_pdf(conn, upload.filename or "paper.pdf", data))
    return _import_results(results)
