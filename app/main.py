"""Colophon 的 HTTP 装配层：入口、静态资源与按资源拆分的路由。

各路由在 app.api 下按资源拆分；这里只负责创建应用、挂载资源并统一注册。
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import API_REVISION
from .api import clean as clean_routes
from .api import conversations, fs, imports, items, metadata, share, tags
from .api.schemas import HealthOut
from .db import connect, init_db
from .paths import resource_root
from .release import installed_build
from . import repo

RESOURCE = resource_root()
# One identity per service process; unlike browser storage this survives WebView restarts.
STARTUP_ID = uuid4().hex


def resolve_web_dir(default: Path | None = None) -> Path:
    """Resolve the local static directory once, before mounting the application.

    Unset or empty COLOPHON_WEB_DIR keeps the bundled/source ``web/`` directory.
    Relative overrides are resolved against the process working directory.
    """
    configured = os.environ.get("COLOPHON_WEB_DIR", "").strip()
    if configured and re.match(r"^[A-Za-z][A-Za-z0-9+.-]*://", configured):
        raise ValueError("COLOPHON_WEB_DIR 只接受本地目录路径，不接受远程 URL")
    directory = Path(configured).expanduser() if configured else (default or RESOURCE / "web")
    directory = directory.resolve()
    if not directory.is_dir():
        source = "COLOPHON_WEB_DIR" if configured else "默认静态目录"
        raise FileNotFoundError(f"{source}不存在或不是目录：{directory}")
    return directory


WEB = resolve_web_dir()
DOCS = RESOURCE / "docs"


class NoCacheStaticFiles(StaticFiles):
    """Local desktop builds must not keep stale modules after a source update."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-store, must-revalidate"
        return response


app = FastAPI(title="Colophon", version=installed_build().version)
init_db()
_review_conn = connect()
try:
    repo.mark_items_missing_metadata_for_review(_review_conn)
finally:
    _review_conn.close()

if DOCS.is_dir():
    app.mount("/design", StaticFiles(directory=DOCS), name="design")
app.mount("/static", NoCacheStaticFiles(directory=WEB), name="static")

for router in (
    items.router,
    tags.router,
    metadata.router,
    conversations.router,
    imports.router,
    fs.router,
    share.router,
    clean_routes.router,
):
    app.include_router(router)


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


@app.get("/api/health", response_model=HealthOut)
def health() -> dict:
    return {"ok": True, "app": "Colophon", "version": app.version, "apiRevision": API_REVISION,
            "startupId": STARTUP_ID}
