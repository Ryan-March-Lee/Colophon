from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends

from ..db import connect


def get_db() -> Iterator[sqlite3.Connection]:
    """每个请求一条连接，路由结束（含抛出异常）后关闭。"""
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


Db = Annotated[sqlite3.Connection, Depends(get_db)]
