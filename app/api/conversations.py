from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException

from .. import ai as ai_src
from .deps import Db
from .schemas import (
    AIAskOut,
    AISettingsIn,
    AISettingsOut,
    AskIn,
    ConversationOut,
)

router = APIRouter()


@router.get("/api/settings/ai", response_model=AISettingsOut)
def get_ai_settings(conn: Db) -> dict:
    return ai_src.public_settings(conn)


@router.put("/api/settings/ai", response_model=AISettingsOut)
def put_ai_settings(payload: AISettingsIn, conn: Db) -> dict:
    ai_src.save_settings(
        conn,
        base_url=payload.baseUrl,
        model=payload.model,
        api_key=payload.apiKey,
        clear_key=payload.clearKey,
        context_tokens=payload.contextTokens,
        pdf_mode=payload.pdfMode,
    )
    return ai_src.public_settings(conn)


@router.post(
    "/api/ai/ask",
    response_model=AIAskOut,
    response_model_exclude_unset=True,
)
def ai_ask(payload: AskIn, conn: Db) -> dict:
    try:
        return ai_src.ask(
            conn,
            payload.question,
            payload.itemIds,
            payload.conversationId,
            include_citations=payload.includeCitations,
        )
    except ai_src.MissingKey as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ai_src.NoContent as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ai_src.ModelError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get(
    "/api/conversations/{conversation_id}",
    response_model=ConversationOut,
    response_model_exclude_unset=True,
)
def get_conversation(conversation_id: str, conn: Db) -> dict:
    conv = conn.execute(
        "SELECT id, title, scope_json, created_at FROM conversation WHERE id = ?",
        (conversation_id,),
    ).fetchone()
    if conv is None:
        raise HTTPException(status_code=404, detail="conversation not found")
    rows = conn.execute(
        "SELECT role, content, cites_json, model, created_at, coverage_json FROM message "
        "WHERE conversation_id = ? ORDER BY rowid",
        (conversation_id,),
    ).fetchall()
    return {
        "id": conv["id"],
        "title": conv["title"],
        "scope": json.loads(conv["scope_json"]),
        "createdAt": conv["created_at"],
        "messages": [
            {
                "role": row["role"],
                "content": row["content"],
                "citations": json.loads(row["cites_json"] or "[]"),
                "model": row["model"],
                "coverage": json.loads(row["coverage_json"] or "null"),
                "createdAt": row["created_at"],
            }
            for row in rows
        ],
    }
