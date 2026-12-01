"""打包与开发两套路径。

开发时资源在仓库根，书库默认在 `library/`；
PyInstaller 打包后只读资源在 `sys._MEIPASS`（onedir 为 `_internal/`），
书库默认落在本机用户数据目录。绿色包可继续使用已有的同级书库。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

FROZEN = bool(getattr(sys, "frozen", False))


def resource_root() -> Path:
    """只读资源根：web/、docs/、app/schema.sql 都在它下面。"""
    if FROZEN:
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent


def schema_path() -> Path:
    return resource_root() / "app" / "schema.sql"


def default_library(*, portable_program: Path | None = None) -> Path:
    if not FROZEN:
        return resource_root() / "library"
    if portable_program is not None:
        legacy = portable_program / "library"
        if (legacy / "library.db").is_file():
            return legacy
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME")
    return Path(base) / "Colophon" if base else Path.home() / ".colophon"


LIBRARY = Path(os.environ.get("COLOPHON_LIBRARY") or default_library()).expanduser().resolve()
