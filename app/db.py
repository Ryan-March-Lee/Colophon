from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone

from .paths import LIBRARY, schema_path

DB_PATH = LIBRARY / "library.db"
SCHEMA_PATH = schema_path()


def ensure_library() -> None:
    for sub in ("", "files", ".colophon", ".trash", "backups"):
        (LIBRARY / sub).mkdir(parents=True, exist_ok=True)


def connect() -> sqlite3.Connection:
    ensure_library()
    # FastAPI 会把同步依赖和同步端点分派到线程池，二者不一定落在同一线程；
    # 请求内独占一条连接、访问又是顺序的，所以放开线程检查是安全的。
    conn = sqlite3.connect(DB_PATH, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def _drop_legacy_columns(conn: sqlite3.Connection) -> None:
    existing = {row["name"] for row in conn.execute("PRAGMA table_info(item)")}
    # 删除阅读状态列前，先移除对应索引。
    conn.execute("DROP INDEX IF EXISTS ix_item_status")
    if "status" in existing:
        conn.execute("ALTER TABLE item DROP COLUMN status")
    if "cites" in existing:
        conn.execute("ALTER TABLE item DROP COLUMN cites")

    for name in ("memory", "ai_brief"):
        if name in existing:
            try:
                conn.execute(f"ALTER TABLE item DROP COLUMN {name}")
            except sqlite3.OperationalError:
                # 旧版 SQLite 不支持 DROP COLUMN 时，已停用的摘要列可以保留。
                pass

    messages = {row["name"] for row in conn.execute("PRAGMA table_info(message)")}
    if "cites_json" not in messages:
        conn.execute("ALTER TABLE message ADD COLUMN cites_json TEXT NOT NULL DEFAULT '[]'")
    if "coverage_json" not in messages:
        conn.execute("ALTER TABLE message ADD COLUMN coverage_json TEXT")
    conn.execute("UPDATE saved_view SET sort = 'year' WHERE sort = 'cites'")


def init_db() -> None:
    ensure_library()
    conn = connect()
    try:
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        conn.execute("BEGIN IMMEDIATE")
        _drop_legacy_columns(conn)
        conn.commit()
    finally:
        conn.close()


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"
