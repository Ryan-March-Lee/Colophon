"""Build identity and the update format shared by the client and release scripts."""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

from .paths import FROZEN, resource_root

PRODUCT = "Colophon"
REPOSITORY = "Ryan-March-Lee/Colophon"
APP_MUTEX = r"Local\Colophon.96A3374B-A3CB-4CDC-87BD-70A5625DE087"
MANIFEST_NAME = "update-windows-x64.json"
MAX_INSTALLER_SIZE = 512 * 1024 * 1024


def version_key(value: str) -> tuple[int, ...]:
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", value):
        raise ValueError("Expected a stable version: MAJOR.MINOR.PATCH")
    parts = tuple(map(int, value.split(".")))
    if any(part > 65535 for part in parts):
        raise ValueError("Each version component must fit in Windows version metadata")
    return parts


def installer_name(version: str) -> str:
    return f"Colophon-Setup-{version}-windows-x64.exe"


@dataclass(frozen=True)
class Build:
    version: str
    public_key: str = ""


def installed_build() -> Build:
    if not FROZEN:
        return Build("开发版")
    path = resource_root() / "colophon-build.json"
    if not path.is_file():
        return Build("本地构建")
    data = json.loads(path.read_text(encoding="utf-8"))
    version_key(data["version"])
    return Build(data["version"], data["publicKey"])


def is_installed() -> bool:
    if not FROZEN or sys.platform != "win32":
        return False
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Colophon", 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
            directory, _ = winreg.QueryValueEx(key, "InstallDir")
        return Path(directory).resolve() == Path(sys.executable).resolve().parent
    except (OSError, TypeError, ValueError):
        return False


def guard_installation() -> None:
    if not FROZEN or sys.platform != "win32":
        return
    import ctypes

    from ctypes import wintypes

    create = ctypes.WinDLL("kernel32", use_last_error=True).CreateMutexW
    create.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    create.restype = wintypes.HANDLE
    # Keep the handle until process exit so Setup cannot replace live program files.
    if not create(None, False, APP_MUTEX):
        raise ctypes.WinError(ctypes.get_last_error())
