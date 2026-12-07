"""AI 设置、问答与会话响应模型：保持可空字段和动态覆盖信息。"""

from __future__ import annotations

import json
import sqlite3
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app import ai as ai_src
from app.api.deps import get_db
from app.main import app


def citation():
    return {"itemId": "itm_1", "title": "A paper", "page": 2, "kind": "page"}


def coverage():
    return {
        "mode": "direct", "readCount": 1, "pdf": 0, "text": 1,
        "partial": 0, "abstract": 0, "unavailable": 0,
    }


class ConversationResponseContractTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        app.dependency_overrides[get_db] = lambda: self.conn
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(get_db, None)
        self.client.close()

    def test_settings_read_and_write_keep_public_shape_without_secret(self):
        settings = {
            "baseUrl": "http://127.0.0.1:1234/v1", "model": "fixture",
            "hasKey": True, "keyHint": "…cret", "contextTokens": None, "pdfMode": "auto",
        }
        with patch("app.api.conversations.ai_src.public_settings", return_value=settings):
            response = self.client.get("/api/settings/ai")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), settings)
            with patch("app.api.conversations.ai_src.save_settings") as save:
                response = self.client.put("/api/settings/ai", json={
                    "model": "fixture", "clearKey": True, "contextTokens": 0, "pdfMode": "text",
                })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), settings)
        save.assert_called_once_with(
            self.conn, base_url=None, model="fixture", api_key=None, clear_key=True,
            context_tokens=0, pdf_mode="text",
        )
        self.assertNotIn("apiKey", response.json())
        self.assertNotIn("fixture", response.json()["keyHint"])

    def test_ask_omits_absent_dynamic_coverage_fields(self):
        result = {
            "conversationId": "conv_1", "answer": "Evidence [2].", "citations": [citation()],
            "scopeCount": 1, "coverage": coverage(), "model": "fixture",
        }
        with patch("app.api.conversations.ai_src.ask", return_value=result):
            response = self.client.post("/api/ai/ask", json={"question": "Where?"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)
        self.assertNotIn("batchCount", response.json()["coverage"])
        self.assertNotIn("pdfFallback", response.json()["coverage"])

    def test_ask_preserves_dynamic_coverage_fields(self):
        result = {
            "conversationId": "conv_1", "answer": "Evidence [2].", "citations": [],
            "scopeCount": 1, "model": "fixture",
            "coverage": {**coverage(), "mode": "batched", "batchCount": 2, "pdfFallback": True},
        }
        with patch("app.api.conversations.ai_src.ask", return_value=result):
            response = self.client.post("/api/ai/ask", json={"question": "Compare"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)

    def test_conversation_restore_keeps_role_nullability_and_stored_coverage(self):
        self.conn.execute.return_value.fetchone.return_value = {
            "id": "conv_1", "title": "A conversation",
            "scope_json": json.dumps({"itemIds": ["itm_1"], "count": 1}),
            "created_at": "2026-12-07T00:00:00+00:00",
        }
        stored_coverage = {**coverage(), "scopeCount": 1, "batchCount": 2}
        self.conn.execute.return_value.fetchall.return_value = [
            {
                "role": "user", "content": "Question", "cites_json": None,
                "model": None, "coverage_json": None, "created_at": "2026-12-07T00:00:01+00:00",
            },
            {
                "role": "assistant", "content": "Answer", "cites_json": json.dumps([citation()]),
                "model": "fixture", "coverage_json": json.dumps(stored_coverage),
                "created_at": "2026-12-07T00:00:02+00:00",
            },
        ]
        response = self.client.get("/api/conversations/conv_1")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["scope"], {"itemIds": ["itm_1"], "count": 1})
        self.assertIsNone(payload["messages"][0]["model"])
        self.assertIsNone(payload["messages"][0]["coverage"])
        self.assertEqual(payload["messages"][1]["coverage"], stored_coverage)
        self.assertEqual(payload["messages"][1]["citations"], [citation()])

    def test_legacy_sqlite_conversation_is_returned_without_normalizing_its_shape(self):
        conn = sqlite3.connect(":memory:", check_same_thread=False)
        self.addCleanup(conn.close)
        conn.row_factory = sqlite3.Row
        conn.executescript((Path(__file__).resolve().parents[1] / "app" / "schema.sql").read_text(encoding="utf-8"))
        conn.execute(
            "INSERT INTO conversation VALUES (?, ?, ?, ?)",
            ("cnv_old", "旧对话", json.dumps({"legacyScope": True}), "2026-01-01"),
        )
        conn.executemany(
            "INSERT INTO message (id, conversation_id, role, content, cites_json, model, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                ("msg_system", "cnv_old", "system", "旧系统消息", "[]", None, "2026-01-01"),
                ("msg_old", "cnv_old", "assistant", "历史回答 [1]",
                 json.dumps([{"title": "旧文献", "legacySnippet": "原文"}]), "old-model", "2026-01-02"),
            ],
        )
        conn.execute(
            "UPDATE message SET coverage_json = ? WHERE id = ?",
            (json.dumps({"legacyMetric": 1}), "msg_old"),
        )
        conn.commit()
        app.dependency_overrides[get_db] = lambda: conn
        response = self.client.get("/api/conversations/cnv_old")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "id": "cnv_old", "title": "旧对话", "scope": {"legacyScope": True},
            "createdAt": "2026-01-01",
            "messages": [
                {
                    "role": "system", "content": "旧系统消息", "citations": [],
                    "model": None, "coverage": None, "createdAt": "2026-01-01",
                },
                {
                    "role": "assistant", "content": "历史回答 [1]",
                    "citations": [{"title": "旧文献", "legacySnippet": "原文"}],
                    "model": "old-model", "coverage": {"legacyMetric": 1}, "createdAt": "2026-01-02",
                },
            ],
        })

    def test_dynamic_ai_errors_keep_existing_http_structure(self):
        with patch("app.api.conversations.ai_src.ask", side_effect=ai_src.MissingKey("missing key")):
            response = self.client.post("/api/ai/ask", json={"question": "Question"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"detail": "missing key"})


if __name__ == "__main__":
    unittest.main()
