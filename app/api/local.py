from __future__ import annotations

import os
from pathlib import Path

from fastapi import HTTPException, Request

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def is_local_request(request: Request) -> bool:
    # 文件操作要求回环地址，同时校验 Host 防止 DNS 重绑定。
    return (
        request.client is not None
        and request.client.host in LOCAL_HOSTS
        and request.url.hostname in LOCAL_HOSTS
    )


def require_local_browser(request: Request) -> None:
    if not is_local_request(request) or request.headers.get("x-colophon-import") != "1":
        raise HTTPException(status_code=403, detail="只能在本机 Colophon 中浏览文件")


def local_path(raw: str) -> Path:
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
