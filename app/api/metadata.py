from __future__ import annotations

from fastapi import APIRouter, HTTPException

from .. import metadata as metadata_src
from .. import repo
from .deps import Db
from .schemas import (
    FieldsIn,
    FetchMetadataOut,
    FetchQueueIn,
    MetadataQueueFetchOut,
    MetadataRefreshIn,
    MetadataRefreshOut,
    MetadataRefreshPreviewOut,
)

router = APIRouter()


def _resolve_current(conn, item_id: str) -> tuple[dict, dict]:
    """取条目元数据快照和当前附件，供单篇抓取与批量抓取共用。"""
    state = repo.metadata_state(conn, item_id)
    if state is None:
        raise HTTPException(status_code=404, detail="item not found")
    found = repo.get_item_file(conn, item_id)
    return state, found


def _resolve_kwargs(state: dict, found: dict | None) -> dict:
    return {
        "filename": found["name"] if found else "",
        "path": found["path"] if found else None,
        "title_hint": state["title"],
        "known_doi": state["doi"],
        "known_arxiv": state["arxiv_id"],
    }


@router.post(
    "/api/items/{item_id}/metadata",
    response_model=FetchMetadataOut,
    response_model_exclude_unset=True,
)
def fetch_item_metadata(item_id: str, conn: Db) -> dict:
    state, found = _resolve_current(conn, item_id)
    report = metadata_src.resolve(**_resolve_kwargs(state, found), current=state, conn=conn, use_ai=True)
    if report.get("status") != "ok":
        return {"ok": False, "report": report}
    keep_review = bool(report.get("needsCheck")) or (
        state["needs_review"] and not metadata_src.missing_fields(state)
    )
    item = repo.apply_metadata(conn, item_id, report["meta"], keep_review=keep_review)
    if report["meta"].get("conflict"):
        report["message"] = report.get("message", "") + "（DOI / arXiv 已在另一条上，未重复写入）"
    return {"ok": True, "item": item, "report": report}


@router.post(
    "/api/items/{item_id}/metadata/refresh/preview",
    response_model=MetadataRefreshPreviewOut,
    response_model_exclude_unset=True,
)
def preview_metadata_refresh(item_id: str, conn: Db) -> dict:
    state, found = _resolve_current(conn, item_id)
    report = metadata_src.resolve(**_resolve_kwargs(state, found), use_ai=False, refresh=True)
    matched = report.get("status") == "ok"
    raw_candidate = (report.get("meta") or {}) if matched else {}
    candidate = FieldsIn.model_validate(raw_candidate).model_dump(exclude_none=True)
    with conn:
        conn.execute("BEGIN")
        plan = repo.metadata_refresh_plan(conn, item_id, candidate)
    if plan is None:
        raise HTTPException(status_code=404, detail="item not found")
    return {
        **plan,
        "candidate": candidate,
        "source": report.get("source", ""),
        "found": matched,
    }


@router.patch("/api/items/{item_id}/metadata/refresh", response_model=MetadataRefreshOut)
def confirm_metadata_refresh(item_id: str, payload: MetadataRefreshIn, conn: Db) -> dict:
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        plan = repo.metadata_refresh_plan(conn, item_id, payload.candidate.model_dump(exclude_none=True))
        if plan is None:
            raise HTTPException(status_code=404, detail="item not found")
        if plan["token"] != payload.token:
            raise HTTPException(status_code=409, detail=plan)
        changes = {change["field"]: change["after"] for change in plan["changes"]}
        if changes:
            repo.patch_fields(conn, item_id, changes)
    return {"updated": len(changes)}


@router.post("/api/import/queue/fetch", response_model=MetadataQueueFetchOut)
def fetch_queue_metadata(payload: FetchQueueIn, conn: Db) -> dict:
    results: list[dict] = []
    item_filter = " AND id = ?" if payload.itemId is not None else ""
    params = (payload.itemId, payload.limit) if payload.itemId is not None else (payload.limit,)
    rows = conn.execute(
        "SELECT id, title, doi, arxiv_id FROM item "
        "WHERE needs_review = 1 AND deleted_at IS NULL" + item_filter + " ORDER BY rowid LIMIT ?",
        params,
    ).fetchall()
    for row in rows:
        state = repo.metadata_state(conn, row["id"])
        if state is None or not state["needs_review"]:
            continue
        found = repo.get_item_file(conn, row["id"])
        try:
            report = metadata_src.resolve(
                filename=found["name"] if found else "",
                path=found["path"] if found else None,
                title_hint=row["title"],
                known_doi=row["doi"] or "",
                known_arxiv=row["arxiv_id"] or "",
                current=state,
                conn=conn,
                use_ai=False,  # 批量只跑规则，避免一次请求里连续等模型
            )
        except Exception as exc:  # 单条失败不阻塞整批
            report = {"status": "error", "message": str(exc)}
        item = None
        if report.get("status") == "ok":
            keep_review = state["needs_review"] and not metadata_src.missing_fields(state)
            item = repo.apply_metadata(conn, row["id"], report["meta"], keep_review=keep_review)
            if report["meta"].get("conflict"):
                report["message"] = report.get("message", "") + "（已在另一条上，未重复写入）"
        results.append({
            "id": row["id"],
            "title": row["title"],
            "status": report.get("status"),
            "complete": bool(item and not item["needsReview"]),
            "message": report.get("message", ""),
        })
    return {
        "total": len(results),
        "ok": sum(1 for r in results if r["status"] == "ok"),
        "completed": sum(1 for r in results if r["complete"]),
        "results": results,
    }
