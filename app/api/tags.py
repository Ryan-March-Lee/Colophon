from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from .. import repo
from .deps import Db
from .schemas import (
    GroupAssignIn,
    GroupDeleteOut,
    GroupIn,
    GroupOut,
    ItemOut,
    MergeIn,
    OkOut,
    TagDefinitionOut,
    TagDeleteOut,
    TagEditIn,
    TagGroupAssignmentOut,
    TagIn,
    TagListOut,
    TagRenameConfirmIn,
    TagRenameIn,
    TagRenameOut,
    TagTreeOut,
)

router = APIRouter()


@router.get("/api/tags", response_model=TagTreeOut)
def list_tags(conn: Db) -> dict:
    return repo.list_tag_groups(conn)


@router.get("/api/tags/flat", response_model=TagListOut)
def list_tags_flat(conn: Db) -> dict:
    tags = repo.list_tags(conn)
    return {"tags": tags, "total": len(tags)}


@router.post("/api/groups", response_model=GroupOut)
def create_group(payload: GroupIn, conn: Db) -> dict:
    try:
        conn.execute("BEGIN IMMEDIATE")
        group_id = repo.ensure_tag_group(conn, payload.name, payload.color or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    conn.commit()
    return {"id": group_id, "name": payload.name.strip()}


@router.delete("/api/groups/{group_id}", response_model=GroupDeleteOut)
def delete_group(group_id: str, conn: Db) -> dict:
    affected = repo.delete_tag_group(conn, group_id)
    if affected is None:
        raise HTTPException(status_code=404, detail="group not found")
    return {"ok": True, "movedToUnfiled": affected}


@router.post("/api/groups/assign", response_model=TagGroupAssignmentOut)
def assign_group(payload: GroupAssignIn, conn: Db) -> dict:
    group_id = payload.group_id
    try:
        if "expected_group_id" in payload.model_fields_set:
            conn.execute("BEGIN IMMEDIATE")
            current = conn.execute(
                "SELECT t.id, m.group_id FROM tag t "
                "LEFT JOIN tag_group_member m ON m.tag_id = t.id "
                "WHERE t.id = ? AND t.deleted_at IS NULL",
                (payload.tag_id,),
            ).fetchone()
            if not current:
                raise HTTPException(status_code=404, detail="tag not found")
            if current["group_id"] != payload.expected_group_id:
                raise HTTPException(status_code=409, detail="tag group changed")
        if not group_id and payload.group_name and payload.group_name.strip():
            group_id = repo.ensure_tag_group(conn, payload.group_name)
        result = repo.set_tag_group(conn, payload.tag_id, group_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not result:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


@router.patch("/api/tags/{tag_id}/definition", response_model=TagDefinitionOut)
def patch_tag_definition(tag_id: str, payload: TagEditIn, conn: Db) -> dict:
    result = repo.set_tag_definition(conn, tag_id, payload.definition)
    if not result:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


def _tag_rename_result(conn, tag_id: str, name: str, token: str | None = None) -> tuple[dict, bool]:
    try:
        result = repo.rename_tag(conn, tag_id, name, token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if result is None:
        raise HTTPException(status_code=404, detail="tag not found")
    return result


@router.post("/api/tags/{tag_id}/rename/preview", response_model=TagRenameOut)
def preview_tag_rename(tag_id: str, payload: TagRenameIn, conn: Db) -> dict:
    plan, _ = _tag_rename_result(conn, tag_id, payload.name)
    return plan


@router.patch("/api/tags/{tag_id}/rename", response_model=TagRenameOut)
def confirm_tag_rename(tag_id: str, payload: TagRenameConfirmIn, conn: Db) -> dict:
    plan, applied = _tag_rename_result(conn, tag_id, payload.name, payload.token)
    if not applied:
        raise HTTPException(status_code=409, detail=plan)
    return plan


@router.delete("/api/tags/{tag_id}", response_model=TagDeleteOut)
def delete_tag(tag_id: str, conn: Db, expected_count: int = Query(ge=0)) -> dict:
    result = repo.delete_tag(conn, tag_id, expected_count)
    if result is None:
        raise HTTPException(status_code=404, detail="tag not found")
    affected, deleted = result
    if not deleted:
        raise HTTPException(status_code=409, detail={"affectedItems": affected})
    return {"ok": True, "affectedItems": affected}


@router.post("/api/items/{item_id}/tags", response_model=ItemOut)
def add_tag(item_id: str, payload: TagIn, conn: Db) -> dict:
    try:
        item = repo.add_tag(
            conn,
            item_id,
            payload.facet,
            payload.name,
            group_id=payload.group_id,
            group_name=payload.group_name,
            require_group_match=payload.require_group_match,
        )
    except repo.TagGroupMismatch as exc:
        raise HTTPException(status_code=409, detail={
            "tag_name": exc.tag_name,
            "group_id": exc.group_id,
            "group_name": exc.group_name,
        }) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@router.delete("/api/items/{item_id}/tags", response_model=ItemOut)
def remove_tag(item_id: str, facet: str, name: str, conn: Db) -> dict:
    try:
        item = repo.remove_tag(conn, item_id, facet, name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not item:
        raise HTTPException(status_code=404, detail="item not found")
    return item


@router.post("/api/merge", response_model=OkOut)
def merge(payload: MergeIn, conn: Db) -> dict:
    try:
        repo.merge(conn, payload.facet, payload.from_name, payload.to_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}
