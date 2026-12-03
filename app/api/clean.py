from __future__ import annotations

from fastapi import APIRouter

from .. import clean
from .deps import Db
from .schemas import CleanApplyIn

router = APIRouter()


@router.get("/api/clean/scan")
def clean_scan(conn: Db) -> dict:
    return clean.scan(conn)


@router.post("/api/clean/apply")
def clean_apply(payload: CleanApplyIn, conn: Db) -> dict:
    return clean.apply(
        conn,
        author_ops=[op.model_dump() for op in payload.authors],
        org_ops=[op.model_dump() for op in payload.orgs],
    )
