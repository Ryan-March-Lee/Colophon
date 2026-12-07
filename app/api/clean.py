from __future__ import annotations

from fastapi import APIRouter

from .. import clean
from .deps import Db
from .schemas import CleanApplyIn, CleanApplyOut, CleanScanOut

router = APIRouter()


@router.get("/api/clean/scan", response_model=CleanScanOut)
def clean_scan(conn: Db) -> dict:
    return clean.scan(conn)


@router.post("/api/clean/apply", response_model=CleanApplyOut)
def clean_apply(payload: CleanApplyIn, conn: Db) -> dict:
    return clean.apply(
        conn,
        author_ops=[op.model_dump() for op in payload.authors],
        org_ops=[op.model_dump() for op in payload.orgs],
    )
