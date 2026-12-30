"""应用内导入窗的目录浏览：常用位置、磁盘和文件列表。"""

from __future__ import annotations

import os
import stat
import string
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from .. import sharing
from .local import local_path, require_local_browser
from .schemas import FSListOut

router = APIRouter()

MAX_FS_FILES = 2000
_FS_SKIP_DIRS = {"$RECYCLE.BIN", "System Volume Information", "node_modules"}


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
            resolved = local_path(str(path))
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


@router.get(
    "/api/fs/list",
    dependencies=[Depends(require_local_browser)],
    response_model=FSListOut,
)
def fs_list(path: str | None = None, kind: Literal["pdf", "share"] = "pdf") -> dict:
    """应用内导入窗的目录列表：按导入类型列文件，不列隐藏项。"""
    suffixes = (sharing.SUFFIX, sharing.ARCHIVE_SUFFIX) if kind == "share" else (".pdf",)
    if not path:
        return {
            "path": "",
            "parent": None,
            "roots": _fs_roots(),
            "dirs": [],
            "files": [],
            "truncated": False,
        }

    target = local_path(path)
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
                        entry.name.lower().endswith(suffixes)
                    ):
                        files.append({"name": entry.name, "path": entry.path})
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
